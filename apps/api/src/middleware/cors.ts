import { cors } from 'hono/cors';

const CLOUD_ORIGINS = [
  'https://www.kortix.com',
  'https://kortix.com',
  'https://dev.kortix.com',
  'https://new-dev.kortix.com',
  'https://dev-new.kortix.com',
  'https://staging.kortix.com',
  'https://kortix.cloud',
  'https://www.kortix.cloud',
  'https://new.kortix.com',
];

const LOCAL_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3010',
  'http://127.0.0.1:3010',
];

const PREVIEW_ORIGIN = /^https:\/\/[a-z0-9-]+\.(vercel\.app|preview\.kortix\.com)$/i;

/**
 * Any http(s) origin served from THIS machine's loopback — localhost or
 * 127.0.0.1 on ANY port. Local dev (`INTERNAL_KORTIX_ENV=dev`) serves the web
 * app from an arbitrary port: 3000 by default, but a port collision (e.g. an
 * unrelated process squatting on 3000) or an explicit WEB_PORT / worktree port
 * moves it (the app in question ran on :3002), and every move used to produce
 * a silent CORS `TypeError: Failed to fetch` because the page origin wasn't in
 * the hardcoded port list below. A page served from any loopback origin is the
 * same trust domain as the explicit `LOCAL_ORIGINS` entries, so in dev only we
 * accept the whole loopback class instead of enumerating ports. Staging/prod
 * never match here — they stay on the strict allowlist (see cors.test.ts).
 */
const DEV_LOOPBACK_ORIGIN = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

interface CorsMiddlewareOptions {
  internalEnvironment: string;
  extraOrigins: string[];
}

export function createCorsMiddleware(options: CorsMiddlewareOptions) {
  const allowedOrigins = new Set([
    ...CLOUD_ORIGINS,
    ...LOCAL_ORIGINS,
    ...options.extraOrigins.map((origin) => origin.trim()).filter(Boolean),
  ]);
  const allowPreviewOrigins = options.internalEnvironment === 'preview';
  const isDevEnvironment = options.internalEnvironment === 'dev';

  return cors({
    origin: (origin) => {
      if (!origin) return origin;
      if (allowedOrigins.has(origin)) return origin;
      // Dev-only loopback broadening (see DEV_LOOPBACK_ORIGIN above).
      if (isDevEnvironment && DEV_LOOPBACK_ORIGIN.test(origin)) return origin;
      if (allowPreviewOrigins && PREVIEW_ORIGIN.test(origin)) return origin;
      return null;
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: [
      'Content-Type',
      'Authorization',
      // The SDK (@kortix/sdk packages/sdk/src/core/http/api-client.ts) attaches
      // X-Kortix-Client whenever a host configures clientSource — a browser
      // host doing so cross-origin would otherwise have its CORS preflight
      // rejected for a header the API already reads (audit events).
      'X-Kortix-Client',
      'X-Kortix-Token',
      'X-Api-Key',
      'Accept',
      'X-Kortix-Signature',
      'X-Hub-Signature-256',
      'traceparent',
      'tracestate',
      'X-Request-Id',
      'Last-Event-ID',
    ],
    exposeHeaders: ['X-Next-Cursor', 'X-Request-Id'],
    credentials: true,
    maxAge: 600,
  });
}
