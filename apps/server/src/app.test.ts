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
    expect(env.GEMINI_MODEL).toBe('gemini-2.5-flash');
  });

  it('throws on invalid PORT', () => {
    expect(() => loadEnv({ PORT: 'not-a-number' })).toThrow(
      /Invalid environment configuration/,
    );
  });
});
