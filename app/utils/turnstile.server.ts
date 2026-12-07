import { captureException } from '@sentry/react-router';

// The hidden input the widget writes its token into.
export const TURNSTILE_RESPONSE_FIELD = 'cf-turnstile-response';

const SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type TurnstileVerdict =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'missing-token'
        | 'misconfigured'
        | 'siteverify-unavailable'
        | 'rejected'
        | 'wrong-action'
        | 'wrong-hostname';
    };

/**
 * Turnstile is on only when both keys are set. Unset (dev, CI, e2e) means no
 * widget and no check, so code can ship before the Fly secrets exist.
 */
export function isTurnstileEnabled() {
  return Boolean(
    process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET,
  );
}

function expectedHostnames() {
  return new Set(
    (process.env.TURNSTILE_HOSTNAMES ?? '')
      .split(',')
      .map((hostname) => hostname.trim())
      .filter(Boolean),
  );
}

/**
 * Server-side Siteverify for one protected surface. Fails closed: anything
 * other than a successful verdict for this action on an allowed hostname is a
 * rejection. Always `{ ok: true }` while Turnstile is disabled.
 */
export async function verifyTurnstile({
  formData,
  action,
  remoteIp,
}: {
  formData: FormData;
  action: string;
  remoteIp: string | null;
}): Promise<TurnstileVerdict> {
  if (!isTurnstileEnabled()) return { ok: true };

  const hostnames = expectedHostnames();
  if (hostnames.size === 0) {
    captureException(
      new Error('Turnstile is enabled but TURNSTILE_HOSTNAMES is empty'),
    );
    return { ok: false, reason: 'misconfigured' };
  }

  const token = formData.get(TURNSTILE_RESPONSE_FIELD);
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    return { ok: false, reason: 'missing-token' };
  }

  const body = new URLSearchParams({
    secret: process.env.TURNSTILE_SECRET ?? '',
    response: token,
  });
  if (remoteIp) body.set('remoteip', remoteIp);

  let result: { success?: unknown; action?: unknown; hostname?: unknown };
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`siteverify ${response.status}`);
    const parsed: unknown = await response.json();
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new Error('siteverify returned a non-object body');
    }
    // Each field is type-checked below before it is trusted.
    result = parsed as typeof result;
  } catch (error) {
    captureException(error, { extra: { action } });
    return { ok: false, reason: 'siteverify-unavailable' };
  }

  if (result.success !== true) return { ok: false, reason: 'rejected' };
  if (result.action !== action) return { ok: false, reason: 'wrong-action' };
  if (typeof result.hostname !== 'string' || !hostnames.has(result.hostname)) {
    return { ok: false, reason: 'wrong-hostname' };
  }
  return { ok: true };
}
