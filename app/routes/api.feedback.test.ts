/**
 * @vitest-environment node
 */
import { http, HttpResponse } from 'msw';
import { RouterContextProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '#app/utils/db.server.ts';
import { createUser } from '#tests/db-utils.ts';
import { server } from '#tests/mocks/index.ts';
import {
  getRouteResultData,
  getRouteResultStatus,
  toActionArgs,
} from '#tests/route-module-test-utils.ts';
import { getSessionCookieHeader } from '#tests/utils.ts';
import { feedbackRateLimitedContext } from '../../server/react-router-context.ts';

// Side effects fire off the action response; stub them so they don't perform
// real network calls or race the test teardown. `vi.hoisted` ensures the mock
// fns exist before any transitive import pulls in the mocked modules.
const { sendEmail, queueLogEvent, captureException } = vi.hoisted(() => ({
  sendEmail: vi.fn(async () => ({ status: 'success' as const })),
  queueLogEvent: vi.fn(() => ({ eventId: 'test-event' })),
  captureException: vi.fn(),
}));

vi.mock('#app/utils/email.server.ts', () => ({ sendEmail }));
vi.mock('#app/utils/analytics.server.ts', () => ({ queueLogEvent }));
vi.mock('@sentry/react-router', () => ({ captureException, setUser: vi.fn() }));

import { action } from './api.feedback.tsx';

const DAY_MS = 1000 * 60 * 60 * 24;

function createRequest(
  body: Record<string, string>,
  { cookie }: { cookie?: string } = {},
) {
  return new Request('https://giftpool.app/api/feedback', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent': 'vitest',
      ...(cookie ? { cookie } : {}),
    },
    body: new URLSearchParams(body).toString(),
  });
}

const baseBody = {
  type: 'BUG',
  message: 'The vote button does nothing when I tap it on mobile.',
};

describe('/api/feedback action', () => {
  it('requires an email for anonymous submissions', async () => {
    const result = await action(
      toActionArgs({
        request: createRequest(baseBody),
        params: {},
        context: new RouterContextProvider(),
      }),
    );
    expect(getRouteResultStatus(result)).toBe(400);
    await expect(getRouteResultData(result)).resolves.toMatchObject({
      result: { error: { email: expect.any(Array) } },
    });
    expect(await prisma.feedback.count()).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('persists an anonymous submission that includes an email', async () => {
    const result = await action(
      toActionArgs({
        request: createRequest({ ...baseBody, email: 'Guest@Example.com' }),
        params: {},
        context: new RouterContextProvider(),
      }),
    );
    await expect(getRouteResultData(result)).resolves.toMatchObject({
      ok: true,
    });

    const rows = await prisma.feedback.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'BUG',
      email: 'guest@example.com',
      userId: null,
      status: 'NEW',
      userAgent: 'vitest',
    });
    expect(queueLogEvent).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'feedback_submitted' }),
    );
    // Only the operator inbox is emailed. An acknowledgment to a typed,
    // unverified address would echo attacker text from our domain to anyone —
    // the form was used as a phishing relay this way.
    const recipients = (
      sendEmail.mock.calls as unknown as Array<[{ to: string }]>
    ).map((call) => call[0].to);
    expect(recipients).toEqual(['support@giftpool.app']);

    // No FEEDBACK_CC_EMAIL set in tests → the operator email omits cc.
    const operatorCall = (
      sendEmail.mock.calls as unknown as Array<[{ to: string; cc?: string }]>
    ).find((call) => call[0].to === 'support@giftpool.app');
    expect(operatorCall?.[0].cc).toBeUndefined();
  });

  it('CCs the operator email to FEEDBACK_CC_EMAIL when configured', async () => {
    vi.stubEnv('FEEDBACK_CC_EMAIL', 'owner@example.com');

    const result = await action(
      toActionArgs({
        request: createRequest({ ...baseBody, email: 'guest@example.com' }),
        params: {},
        context: new RouterContextProvider(),
      }),
    );
    await expect(getRouteResultData(result)).resolves.toMatchObject({
      ok: true,
    });

    const operatorCall = (
      sendEmail.mock.calls as unknown as Array<[{ to: string; cc?: string }]>
    ).find((call) => call[0].to === 'support@giftpool.app');
    expect(operatorCall?.[0].cc).toBe('owner@example.com');

    vi.unstubAllEnvs();
  });

  it('uses the stored email for a logged-in submitter', async () => {
    const user = await prisma.user.create({
      data: { ...createUser(), email: 'real-user@example.com' },
      select: { id: true },
    });
    const session = await prisma.session.create({
      data: { userId: user.id, expirationDate: new Date(Date.now() + DAY_MS) },
    });
    const cookie = await getSessionCookieHeader(session);

    const result = await action(
      toActionArgs({
        request: createRequest({ ...baseBody, type: 'FEATURE' }, { cookie }),
        params: {},
        context: new RouterContextProvider(),
      }),
    );
    await expect(getRouteResultData(result)).resolves.toMatchObject({
      ok: true,
    });

    const row = await prisma.feedback.findFirstOrThrow();
    expect(row.userId).toBe(user.id);
    expect(row.email).toBe('real-user@example.com');
    expect(row.type).toBe('FEATURE');

    const recipients = (
      sendEmail.mock.calls as unknown as Array<[{ to: string }]>
    ).map((call) => call[0].to);
    expect(recipients).toEqual([
      'support@giftpool.app',
      'real-user@example.com',
    ]);
  });

  it('never acknowledges to a typed email, even from a logged-in submitter', async () => {
    const user = await prisma.user.create({
      data: { ...createUser(), email: 'real-user@example.com' },
      select: { id: true },
    });
    const session = await prisma.session.create({
      data: { userId: user.id, expirationDate: new Date(Date.now() + DAY_MS) },
    });
    const cookie = await getSessionCookieHeader(session);

    await action(
      toActionArgs({
        request: createRequest(
          { ...baseBody, email: 'victim@example.com' },
          { cookie },
        ),
        params: {},
        context: new RouterContextProvider(),
      }),
    );

    const recipients = (
      sendEmail.mock.calls as unknown as Array<[{ to: string }]>
    ).map((call) => call[0].to);
    expect(recipients).not.toContain('victim@example.com');
  });

  it('reports to Sentry when sendEmail resolves with an error status', async () => {
    // Resend returns a non-2xx → sendEmail RESOLVES { status: 'error' } rather
    // than rejecting. The submission must still succeed, but the silent email
    // failure must reach Sentry.
    sendEmail.mockResolvedValue({
      status: 'error',
      error: {
        name: 'rate_limit',
        message: 'Too many requests',
        statusCode: 429,
      },
    } as never);

    // Logged in, so both the operator email and the acknowledgment are sent.
    const user = await prisma.user.create({
      data: { ...createUser(), email: 'real-user@example.com' },
      select: { id: true },
    });
    const session = await prisma.session.create({
      data: { userId: user.id, expirationDate: new Date(Date.now() + DAY_MS) },
    });
    const cookie = await getSessionCookieHeader(session);

    const result = await action(
      toActionArgs({
        request: createRequest(baseBody, { cookie }),
        params: {},
        context: new RouterContextProvider(),
      }),
    );
    // Action still succeeds — the side-effect failure never 500s the request.
    await expect(getRouteResultData(result)).resolves.toMatchObject({
      ok: true,
    });

    // Flush the fire-and-forget `.then` microtasks before asserting.
    await new Promise((resolve) => setTimeout(resolve));

    expect(captureException).toHaveBeenCalled();
    const reported = (
      captureException.mock.calls as Array<[Error, unknown]>
    ).map((call) => (call[0] as Error).message);
    expect(reported.some((m) => /operator email failed/.test(m))).toBe(true);
    expect(reported.some((m) => /acknowledgment email failed/.test(m))).toBe(
      true,
    );
  });

  it('answers a rate-limited request with a form error and sends nothing', async () => {
    const context = new RouterContextProvider();
    context.set(feedbackRateLimitedContext, true);

    const result = await action(
      toActionArgs({
        request: createRequest({ ...baseBody, email: 'guest@example.com' }),
        params: {},
        context,
      }),
    );

    expect(getRouteResultStatus(result)).toBe(429);
    await expect(getRouteResultData(result)).resolves.toMatchObject({
      result: { error: { '': [expect.stringMatching(/try again later/)] } },
    });
    expect(await prisma.feedback.count()).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  describe('with Turnstile enabled', () => {
    beforeEach(() => {
      vi.stubEnv('TURNSTILE_SITE_KEY', 'site-key');
      vi.stubEnv('TURNSTILE_SECRET', 'secret-key');
      vi.stubEnv('TURNSTILE_HOSTNAMES', 'giftpool.app');
    });
    afterEach(() => vi.unstubAllEnvs());

    const submit = (extra: Record<string, string> = {}) =>
      action(
        toActionArgs({
          request: createRequest({
            ...baseBody,
            email: 'guest@example.com',
            ...extra,
          }),
          params: {},
          context: new RouterContextProvider(),
        }),
      );

    it('rejects a submission without a token and sends nothing', async () => {
      const result = await submit();

      expect(getRouteResultStatus(result)).toBe(400);
      await expect(getRouteResultData(result)).resolves.toMatchObject({
        result: { error: { '': [expect.stringMatching(/couldn't verify/)] } },
      });
      expect(await prisma.feedback.count()).toBe(0);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('rejects a token Siteverify refuses', async () => {
      server.use(
        http.post(
          'https://challenges.cloudflare.com/turnstile/v0/siteverify',
          () => HttpResponse.json({ success: false }),
        ),
      );

      const result = await submit({ 'cf-turnstile-response': 'bad' });

      expect(getRouteResultStatus(result)).toBe(400);
      expect(await prisma.feedback.count()).toBe(0);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('accepts a verified submission', async () => {
      server.use(
        http.post(
          'https://challenges.cloudflare.com/turnstile/v0/siteverify',
          () =>
            HttpResponse.json({
              success: true,
              action: 'feedback',
              hostname: 'giftpool.app',
            }),
        ),
      );

      const result = await submit({ 'cf-turnstile-response': 'good' });

      await expect(getRouteResultData(result)).resolves.toMatchObject({
        ok: true,
      });
      expect(await prisma.feedback.count()).toBe(1);
    });
  });
});
