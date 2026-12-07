import crypto from 'node:crypto';
import { createRequestHandler } from '@react-router/express';
import { ip as ipAddress } from 'address';
import chalk from 'chalk';
import closeWithGrace from 'close-with-grace';
import compression from 'compression';
import express from 'express';
import rateLimit from 'express-rate-limit';
import getPort, { portNumbers } from 'get-port';
import helmet from 'helmet';
import morgan from 'morgan';
import { RouterContextProvider, type ServerBuild } from 'react-router';
import {
  cspNonceContext,
  feedbackRateLimitedContext,
  serverBuildContext,
} from './react-router-context.js';
import { getCanonicalRedirectTarget } from './redirects.js';

const MODE = process.env.NODE_ENV ?? 'development';
const IS_PROD = MODE === 'production';
const IS_DEV = MODE === 'development';
const ALLOW_INDEXING = process.env.ALLOW_INDEXING !== 'false';

if (IS_PROD && process.env.SENTRY_DSN) {
  void import('./utils/monitoring.js').then(({ init }) => init());
}

const viteDevServer = IS_PROD
  ? undefined
  : await import('vite').then((vite) =>
      vite.createServer({
        server: { middlewareMode: true },
        // Force dependency optimization during Playwright runs to avoid
        // stale node_modules/.vite metadata pointing to outdated paths.
        // This prevents errors like missing "@conform-to/react/index.mjs".
        optimizeDeps: { force: process.env.NODE_ENV === 'test' },
      }),
    );

const app = express();

// fly is our proxy
app.set('trust proxy', true);

// no ending slashes for SEO reasons
// https://github.com/epicweb-dev/epic-stack/discussions/108
app.get('*', (req, res, next) => {
  const redirectTarget = getCanonicalRedirectTarget(req.originalUrl);

  if (redirectTarget) {
    res.redirect(302, redirectTarget);
    return;
  }

  next();
});

app.use(compression());

// http://expressjs.com/en/advanced/best-practice-security.html#at-a-minimum-disable-x-powered-by-header
app.disable('x-powered-by');

app.use((req, res, next) => {
  const requestId = req.get('X-Request-ID') ?? crypto.randomUUID();
  res.set('X-Request-ID', requestId);
  (req.headers as Record<string, string>)['x-request-id'] = requestId;
  next();
});

const VISITOR_UUID_RE =
  /(?:^|;\s*)gp_visitor=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:;|$)/i;
app.use((req, _res, next) => {
  // Anonymous visitor id for drop-off analytics. Resolved here (like the
  // request id above) because React Router clones the Request per loader:
  // on a first visit the cookie doesn't exist yet, and without one shared
  // id the root loader would set one UUID while a child loader logs the
  // landing event with another. The header is injected server-side only —
  // any inbound value is discarded so clients can't spoof it.
  const fromCookie = VISITOR_UUID_RE.exec(req.headers.cookie ?? '')?.[1];
  (req.headers as Record<string, string>)['x-visitor-id'] =
    fromCookie ?? crypto.randomUUID();
  next();
});

if (viteDevServer) {
  app.use(viteDevServer.middlewares);
} else {
  // Remix fingerprints its assets so we can cache forever.
  app.use(
    '/assets',
    express.static('build/client/assets', { immutable: true, maxAge: '1y' }),
  );

  // Everything else (like favicon.ico) is cached for an hour. You may want to be
  // more aggressive with this caching. The service worker is an exception: keep
  // it uncached so SW updates propagate promptly on the next visit.
  app.use(
    express.static('build/client', {
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
}

app.get(['/img/*', '/favicons/*'], (_req, res) => {
  // if we made it past the express.static for these, then we're missing something.
  // So we'll just send a 404 and won't bother calling other middleware.
  return res.status(404).send('Not found');
});

morgan.token('url', (req) => decodeURIComponent(req.url ?? ''));
app.use(
  morgan('tiny', {
    skip: (req, res) =>
      res.statusCode === 200 &&
      (req.url?.startsWith('/resources/note-images') ||
        req.url?.startsWith('/resources/user-images') ||
        req.url?.startsWith('/resources/healthcheck')),
  }),
);

app.use((_, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(16).toString('hex');
  next();
});

app.use(
  helmet({
    xPoweredBy: false,
    referrerPolicy: { policy: 'same-origin' },
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      // Kept in report-only mode: React Router v7 emits inline <script> tags
      // after </html> to drive the deferred ReadableStream (streamController).
      // Those scripts carry no nonce, so strict-dynamic blocks them when
      // enforced — React never hydrates. Switch to enforcement once upstream
      // adds nonce propagation for streaming continuation scripts.
      reportOnly: true,
      directives: {
        'connect-src': [
          MODE === 'development' ? 'ws:' : null,
          process.env.SENTRY_DSN ? '*.sentry.io' : null,
          "'self'",
        ].filter(Boolean),
        'font-src': ["'self'"],
        // Turnstile renders its challenge in an iframe from this origin.
        'frame-src': ["'self'", 'https://challenges.cloudflare.com'],
        'img-src': ["'self'", 'data:'],
        'manifest-src': ["'self'"],
        'worker-src': ["'self'"],
        'script-src': [
          "'strict-dynamic'",
          "'self'",
          'https://challenges.cloudflare.com',
          // @ts-expect-error
          (_, res) => `'nonce-${res.locals.cspNonce}'`,
        ],
        'script-src-attr': [
          // @ts-expect-error
          (_, res) => `'nonce-${res.locals.cspNonce}'`,
        ],
        'upgrade-insecure-requests': null,
      },
    },
  }),
);

// When running tests or running in development, we want to effectively disable
// rate limiting because playwright tests are very fast and we don't want to
// have to wait for the rate limit to reset between tests.
const maxMultiple =
  !IS_PROD || process.env.PLAYWRIGHT_TEST_BASE_URL ? 10_000 : 1;
const rateLimitDefault = {
  windowMs: 60 * 1000,
  max: 1000 * maxMultiple,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { trustProxy: false },
  // Malicious users can spoof their IP address which means we should not deault
  // to trusting req.ip when hosted on Fly.io. However, users cannot spoof Fly-Client-Ip.
  // When sitting behind a CDN such as cloudflare, replace fly-client-ip with the CDN
  // specific header such as cf-connecting-ip
  keyGenerator: (req: express.Request) => {
    return req.get('fly-client-ip') ?? `${req.ip}`;
  },
};

const strongestRateLimit = rateLimit({
  ...rateLimitDefault,
  windowMs: 60 * 1000,
  max: 10 * maxMultiple,
});

const strongRateLimit = rateLimit({
  ...rateLimitDefault,
  windowMs: 60 * 1000,
  max: 100 * maxMultiple,
});

// A person sends feedback a handful of times at most; a bot ran one every two
// minutes, each emailing the operator inbox (Dec 2026). Per hour, not minute.
// Over the limit, the request is flagged rather than answered: the form posts
// through a fetcher, and a bare 429 would land on the route error boundary of
// whatever page the widget sits on. The action turns the flag into a form error.
const feedbackRateLimit = rateLimit({
  ...rateLimitDefault,
  windowMs: 60 * 60 * 1000,
  max: 5 * maxMultiple,
  handler: (_req, res, next) => {
    res.locals.feedbackRateLimited = true;
    next();
  },
});

const generalRateLimit = rateLimit(rateLimitDefault);
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path.startsWith('/api/feedback')) {
    return feedbackRateLimit(req, res, next);
  }

  const strongPaths = [
    '/login',
    '/signup',
    '/verify',
    '/admin',
    '/onboarding',
    '/reset-password',
    '/settings/profile',
    '/resources/login',
    '/resources/verify',
    // Each unfurl triggers an outbound page fetch (and possibly an LLM call),
    // so it gets the strictest tier.
    '/api/wishlist/unfurl',
    // Joining by invite code: an unauthenticated POST that mutates a roster.
    '/exchanges/join/',
  ];
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (strongPaths.some((p) => req.path.includes(p))) {
      return strongestRateLimit(req, res, next);
    }
    return strongRateLimit(req, res, next);
  }

  // the verify route is a special case because it's a GET route that
  // can have a token in the query string
  if (req.path.includes('/verify')) {
    return strongestRateLimit(req, res, next);
  }

  // An exchange invite code sits in the URL of a GET, like verify does, and
  // an anonymous visitor can hit it — so the guessing budget has to be the
  // strict one rather than the general page tier.
  if (req.path.includes('/exchanges/join/')) {
    return strongestRateLimit(req, res, next);
  }

  return generalRateLimit(req, res, next);
});

app.use(
  '/fonts',
  // Can aggressively cache fonts as they don't change often
  express.static('public/fonts', { immutable: true, maxAge: '1y' }),
);

async function getBuild() {
  try {
    const build = viteDevServer
      ? await viteDevServer.ssrLoadModule('virtual:react-router/server-build')
      : // @ts-expect-error - the file might not exist yet but it will
        await import('../build/server/index.js');

    return { build: build as unknown as ServerBuild, error: null };
  } catch (error) {
    // Catch error and return null to make express happy and avoid an unrecoverable crash
    console.error('Error creating build:', error);
    return { error: error, build: null as unknown as ServerBuild };
  }
}

if (!ALLOW_INDEXING) {
  app.use((_, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    next();
  });
}

// Handle CORS preflight before React Router — React Router only accepts
// GET/POST/PUT/PATCH/DELETE and throws on OPTIONS, causing Sentry noise.
app.options('*', (_req, res) => {
  res.sendStatus(204);
});

app.all(
  '*',
  createRequestHandler({
    getLoadContext: (_: any, res: any) => {
      const context = new RouterContextProvider();
      context.set(cspNonceContext, res.locals.cspNonce);
      context.set(serverBuildContext, getBuild());
      context.set(
        feedbackRateLimitedContext,
        res.locals.feedbackRateLimited === true,
      );
      return context;
    },
    mode: MODE,
    build: async () => {
      const { error, build } = await getBuild();
      // gracefully "catch" the error
      if (error) {
        throw error;
      }
      return build;
    },
  }),
);

const desiredPort = Number(process.env.PORT || 3000);
const portToUse = await getPort({
  port: portNumbers(desiredPort, desiredPort + 100),
});
const portAvailable = desiredPort === portToUse;
if (!portAvailable && !IS_DEV) {
  console.log(`⚠️ Port ${desiredPort} is not available.`);
  process.exit(1);
}

const server = app.listen(portToUse, () => {
  if (!portAvailable) {
    console.warn(
      chalk.yellow(
        `⚠️  Port ${desiredPort} is not available, using ${portToUse} instead.`,
      ),
    );
  }
  console.log(`🚀  We have liftoff!`);
  const localUrl = `http://localhost:${portToUse}`;
  let lanUrl: string | null = null;
  const localIp = ipAddress() ?? 'Unknown';
  // Check if the address is a private ip
  // https://en.wikipedia.org/wiki/Private_network#Private_IPv4_address_spaces
  // https://github.com/facebook/create-react-app/blob/d960b9e38c062584ff6cfb1a70e1512509a966e7/packages/react-dev-utils/WebpackDevServerUtils.js#LL48C9-L54C10
  if (/^10[.]|^172[.](1[6-9]|2[0-9]|3[0-1])[.]|^192[.]168[.]/.test(localIp)) {
    lanUrl = `http://${localIp}:${portToUse}`;
  }

  console.log(
    `
${chalk.bold('Local:')}            ${chalk.cyan(localUrl)}
${lanUrl ? `${chalk.bold('On Your Network:')}  ${chalk.cyan(lanUrl)}` : ''}
${chalk.bold('Press Ctrl+C to stop')}
		`.trim(),
  );
});

closeWithGrace(async () => {
  await new Promise((resolve, reject) => {
    server.close((e) => (e ? reject(e) : resolve('ok')));
  });
});
