/**
 * @vitest-environment node
 */
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '#tests/mocks/index.ts';
import {
  TURNSTILE_RESPONSE_FIELD,
  verifyTurnstile,
} from './turnstile.server.ts';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn() }));

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

function formWithToken(token?: string) {
  const formData = new FormData();
  if (token !== undefined) formData.set(TURNSTILE_RESPONSE_FIELD, token);
  return formData;
}

function siteverifyReturns(body: Record<string, unknown>, status = 200) {
  const received: URLSearchParams[] = [];
  server.use(
    http.post(SITEVERIFY, async ({ request }) => {
      received.push(new URLSearchParams(await request.text()));
      return HttpResponse.json(body, { status });
    }),
  );
  return received;
}

const verify = (formData: FormData) =>
  verifyTurnstile({ formData, action: 'feedback', remoteIp: '203.0.113.7' });

describe('verifyTurnstile', () => {
  beforeEach(() => {
    vi.stubEnv('TURNSTILE_SITE_KEY', 'site-key');
    vi.stubEnv('TURNSTILE_SECRET', 'secret-key');
    vi.stubEnv('TURNSTILE_HOSTNAMES', 'giftpool.app, www.giftpool.app');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('passes without calling Siteverify when Turnstile is disabled', async () => {
    vi.stubEnv('TURNSTILE_SECRET', '');
    const received = siteverifyReturns({ success: false });

    await expect(verify(formWithToken())).resolves.toEqual({ ok: true });
    expect(received).toHaveLength(0);
  });

  it('accepts a successful verdict for this action and an allowed host', async () => {
    const received = siteverifyReturns({
      success: true,
      action: 'feedback',
      hostname: 'www.giftpool.app',
    });

    await expect(verify(formWithToken('tok'))).resolves.toEqual({ ok: true });
    expect(received).toHaveLength(1);
    expect(Object.fromEntries(received[0]!)).toEqual({
      secret: 'secret-key',
      response: 'tok',
      remoteip: '203.0.113.7',
    });
  });

  it('rejects a missing token without calling Siteverify', async () => {
    const received = siteverifyReturns({ success: true });

    await expect(verify(formWithToken())).resolves.toEqual({
      ok: false,
      reason: 'missing-token',
    });
    expect(received).toHaveLength(0);
  });

  it.each([
    [{ success: false }, 'rejected'],
    [
      { success: true, action: 'signup', hostname: 'giftpool.app' },
      'wrong-action',
    ],
    [
      { success: true, action: 'feedback', hostname: 'evil.example' },
      'wrong-hostname',
    ],
    [{ success: true, action: 'feedback' }, 'wrong-hostname'],
  ])('rejects verdict %j as %s', async (verdict, reason) => {
    siteverifyReturns(verdict);
    await expect(verify(formWithToken('tok'))).resolves.toEqual({
      ok: false,
      reason,
    });
  });

  it('fails closed when Siteverify errors', async () => {
    siteverifyReturns({}, 500);
    await expect(verify(formWithToken('tok'))).resolves.toEqual({
      ok: false,
      reason: 'siteverify-unavailable',
    });
  });

  it.each([[null], ['ok'], [[true]]])(
    'fails closed when Siteverify returns a non-object body (%j)',
    async (body) => {
      server.use(http.post(SITEVERIFY, () => HttpResponse.json(body)));
      await expect(verify(formWithToken('tok'))).resolves.toEqual({
        ok: false,
        reason: 'siteverify-unavailable',
      });
    },
  );

  it('fails closed when enabled without a hostname allowlist', async () => {
    vi.stubEnv('TURNSTILE_HOSTNAMES', '');
    const received = siteverifyReturns({ success: true });

    await expect(verify(formWithToken('tok'))).resolves.toEqual({
      ok: false,
      reason: 'misconfigured',
    });
    expect(received).toHaveLength(0);
  });
});
