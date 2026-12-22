import { Hono } from 'hono';

/**
 * Creates the Twiggy Hono application.
 */
export function createApp(): Hono {
  const app = new Hono();

  app.get('/health', (c) => {
    return c.json({
      ok: true,
      service: 'twiggy-server',
    });
  });

  return app;
}
