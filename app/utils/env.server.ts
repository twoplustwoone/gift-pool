import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['production', 'development', 'test'] as const),
  DATABASE_PATH: z.string(),
  DATABASE_URL: z.string(),
  SESSION_SECRET: z.string(),
  INTERNAL_COMMAND_TOKEN: z.string(),
  HONEYPOT_SECRET: z.string(),
  CACHE_DATABASE_PATH: z.string(),
  // If you plan on using Sentry, uncomment this line
  SENTRY_DSN: z.string(),
  NOTIFICATION_TOKEN_SECRET: z.string().optional(),
  // If you plan to use Resend, uncomment this line
  // RESEND_API_KEY: z.string(),
  // Optional: CC every feedback operator-notification to a monitored inbox.
  // Set as a Fly secret in prod; left unset in dev/test/CI (no CC, no-op).
  FEEDBACK_CC_EMAIL: z.string().email().optional(),
  // Optional: Amazon Associates tracking ID (e.g. "giftpool-20"). When unset,
  // /out redirects pass product links through untagged.
  AMAZON_AFFILIATE_TAG: z.string().optional(),
  // Optional: Awin publisher ID for Etsy's affiliate programme. When unset,
  // /out redirects pass Etsy links through untagged. The network is in the
  // name on purpose, because Etsy has been reported to be moving to Rakuten
  // and a future ETSY_RAKUTEN_* credential must not collide with this one.
  ETSY_AWIN_AFFILIATE_ID: z.string().optional(),
  // Optional: enables the Claude Haiku fallback for product-page metadata
  // extraction. When unset, enrichment is structured-data only.
  ANTHROPIC_API_KEY: z.string().optional(),
  // Optional: Web Push (VAPID) keys. Generate with `npx web-push
  // generate-vapid-keys`. When unset (dev/CI), push send is a no-op and the
  // subscribe UI hides itself. Only VAPID_PUBLIC_KEY is exposed to the client.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  // Contact URI for the push service (e.g. "mailto:you@example.com").
  VAPID_SUBJECT: z.string().optional(),
  // Optional: Cloudflare Turnstile on the feedback form. Active only when both
  // keys are set; unset (dev/CI/e2e) means no widget and no check. Only the
  // site key reaches the client. TURNSTILE_HOSTNAMES is the comma-separated
  // allowlist Siteverify's hostname must match — never localhost in prod.
  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET: z.string().optional(),
  TURNSTILE_HOSTNAMES: z.string().optional(),
  // If you plan to use GitHub auth, remove the default:
  GITHUB_CLIENT_ID: z.string().default('MOCK_GITHUB_CLIENT_ID'),
  GITHUB_CLIENT_SECRET: z.string().default('MOCK_GITHUB_CLIENT_SECRET'),
  GITHUB_TOKEN: z.string().default('MOCK_GITHUB_TOKEN'),
  ALLOW_INDEXING: z.enum(['true', 'false']).optional(),
  // Set only by the e2e Playwright webServer (never in a real deployment),
  // which runs with NODE_ENV=production over plain HTTP for unrelated
  // reasons. Without this, every `Secure` cookie is silently dropped by
  // WebKit (unlike Chromium, it refuses to store one on a non-HTTPS
  // origin), breaking any test that logs in and then navigates again.
  INSECURE_COOKIES: z.enum(['true', 'false']).optional(),
});

declare global {
  namespace NodeJS {
    interface ProcessEnv extends z.infer<typeof schema> {}
  }
}

export function init() {
  const parsed = schema.safeParse(process.env);

  if (parsed.success === false) {
    console.error(
      '❌ Invalid environment variables:',
      parsed.error.flatten().fieldErrors,
    );

    throw new Error('Invalid environment variables');
  }
}

/**
 * This is used in both `entry.server.ts` and `root.tsx` to ensure that
 * the environment variables are set and globally available before the app is
 * started.
 *
 * NOTE: Do *not* add any environment variables in here that you do not wish to
 * be included in the client.
 * @returns all public ENV variables
 */
export function getPublicEnv() {
  return {
    MODE: process.env.NODE_ENV,
    SENTRY_DSN: process.env.SENTRY_DSN,
    ALLOW_INDEXING: process.env.ALLOW_INDEXING,
    // Public VAPID key — the client needs it to subscribe to push. Safe to
    // expose; the private key stays server-side.
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
    // Turnstile site key — public by design. Rendered only when the secret is
    // also set, so the widget never appears without a server-side check.
    TURNSTILE_SITE_KEY: process.env.TURNSTILE_SECRET
      ? process.env.TURNSTILE_SITE_KEY
      : undefined,
  };
}

export { getPublicEnv as getEnv };

// A cookie should carry `Secure` in every real deployment (Fly terminates
// TLS at the edge, so a request that reaches the app in production is
// always HTTPS from the client's perspective) but not when the e2e
// webServer's NODE_ENV=production-over-HTTP setup would otherwise make
// WebKit silently discard the cookie. See `INSECURE_COOKIES` above.
export const secureCookies =
  process.env.NODE_ENV === 'production' &&
  process.env.INSECURE_COOKIES !== 'true';

type ENV = ReturnType<typeof getPublicEnv>;

declare global {
  var ENV: ENV;
  interface Window {
    ENV: ENV;
  }
}
