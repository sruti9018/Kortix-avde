import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { createCorsMiddleware } from './cors';

describe('createCorsMiddleware', () => {
  test('an allowed origin receives a cacheable authenticated preflight response', async () => {
    const app = new Hono();
    app.use(
      '*',
      createCorsMiddleware({
        internalEnvironment: 'prod',
        extraOrigins: [],
      }),
    );
    app.get('/v1/read', (context) => context.json({ ok: true }));

    const response = await app.request('/v1/read', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://kortix.com',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization,content-type,last-event-id',
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('https://kortix.com');
    expect(response.headers.get('access-control-allow-credentials')).toBe('true');
    expect(response.headers.get('access-control-allow-headers')?.toLowerCase()).toContain(
      'last-event-id',
    );
    expect(response.headers.get('access-control-max-age')).toBe('600');
  });

  test('a dev loopback origin on ANY port is authorized (WEB_PORT / port-collision web app)', async () => {
    const app = new Hono();
    app.use(
      '*',
      createCorsMiddleware({
        internalEnvironment: 'dev',
        extraOrigins: [],
      }),
    );
    app.get('/v1/read', (context) => context.json({ ok: true }));

    // The regression this guards: the web dev server ran on :3002 (3000 was
    // taken) and its cross-origin SDK fetch was CORS-blocked →
    // "TypeError: Failed to fetch" in makeRequest (packages/sdk).
    const localhost = await app.request('/v1/read', {
      headers: { Origin: 'http://localhost:3002' },
    });
    const loopback = await app.request('/v1/read', {
      headers: { Origin: 'http://127.0.0.1:9000' },
    });
    const defaultPort = await app.request('/v1/read', {
      headers: { Origin: 'http://localhost:3000' },
    });

    expect(localhost.headers.get('access-control-allow-origin')).toBe('http://localhost:3002');
    expect(loopback.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:9000');
    expect(defaultPort.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');

    // The browser failure actually fires on the OPTIONS preflight — the SDK's
    // fetch carries Authorization + Content-Type + X-Kortix-Client, which are
    // not CORS-safelisted, so the preflight must succeed for the loopback
    // origin too. Same origin callback in hono/cors, but pin it explicitly.
    const preflight = await app.request('/v1/read', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3002',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization,content-type,x-kortix-client',
      },
    });

    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:3002');
    expect(preflight.headers.get('access-control-allow-headers')?.toLowerCase()).toContain(
      'x-kortix-client',
    );
  });

  test('dev mode still rejects non-loopback origins', async () => {
    const app = new Hono();
    app.use(
      '*',
      createCorsMiddleware({
        internalEnvironment: 'dev',
        extraOrigins: [],
      }),
    );
    app.get('/v1/read', (context) => context.json({ ok: true }));

    const response = await app.request('/v1/read', {
      headers: { Origin: 'https://evil.example' },
    });

    expect(response.headers.has('access-control-allow-origin')).toBe(false);
  });

  test('prod does NOT inherit the dev loopback broadening', async () => {
    const app = new Hono();
    app.use(
      '*',
      createCorsMiddleware({
        internalEnvironment: 'prod',
        extraOrigins: [],
      }),
    );
    app.get('/v1/read', (context) => context.json({ ok: true }));

    const response = await app.request('/v1/read', {
      headers: { Origin: 'http://localhost:3002' },
    });
    const preflight = await app.request('/v1/read', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3002',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    });

    expect(response.headers.has('access-control-allow-origin')).toBe(false);
    expect(preflight.headers.has('access-control-allow-origin')).toBe(false);
  });

  test('an unknown production origin receives no CORS authorization', async () => {
    const app = new Hono();
    app.use(
      '*',
      createCorsMiddleware({
        internalEnvironment: 'prod',
        extraOrigins: [],
      }),
    );
    app.get('/v1/read', (context) => context.json({ ok: true }));

    const response = await app.request('/v1/read', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://unknown.example',
        'Access-Control-Request-Method': 'GET',
      },
    });

    expect(response.headers.has('access-control-allow-origin')).toBe(false);
  });

  test('a configured origin and a preview origin follow their environment gates', async () => {
    const app = new Hono();
    app.use(
      '*',
      createCorsMiddleware({
        internalEnvironment: 'preview',
        extraOrigins: ['https://customer.example'],
      }),
    );
    app.get('/v1/read', (context) => context.json({ ok: true }));

    const configured = await app.request('/v1/read', {
      headers: { Origin: 'https://customer.example' },
    });
    const preview = await app.request('/v1/read', {
      headers: { Origin: 'https://change-123.preview.kortix.com' },
    });

    expect(configured.headers.get('access-control-allow-origin')).toBe('https://customer.example');
    expect(preview.headers.get('access-control-allow-origin')).toBe(
      'https://change-123.preview.kortix.com',
    );
  });
});
