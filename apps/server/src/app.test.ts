import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { loadEnv } from './env.js';

describe('GET /health', () => {
  it('returns 200 ok with service name', async () => {
    const app = createApp();
    const res = await app.request('/health');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      service: 'twiggy-server',
    });
  });
});

describe('loadEnv', () => {
  it('applies defaults when optional vars are omitted', () => {
    const env = loadEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3001);
    expect(env.CORS_ORIGIN).toBe('http://localhost:3000');
    expect(env.GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
  });

  it('throws on invalid PORT', () => {
    expect(() => loadEnv({ PORT: 'not-a-number' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('supports WEB_ORIGIN env override', () => {
    const env = loadEnv({ WEB_ORIGIN: 'https://twiggy-web.onrender.com' });
    expect(env.WEB_ORIGIN).toBe('https://twiggy-web.onrender.com');
  });
});

describe('CORS for WEB_ORIGIN', () => {
  it('allows the configured WEB_ORIGIN and Authorization header', async () => {
    const app = createApp({ corsOrigin: 'https://twiggy-web.onrender.com' });
    const preflight = await app.request('/health', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://twiggy-web.onrender.com',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'Authorization, Content-Type',
      },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBe(
      'https://twiggy-web.onrender.com',
    );
    expect(preflight.headers.get('access-control-allow-headers')).toContain('Authorization');
  });
});
