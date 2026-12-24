import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AuthStore } from './auth/store.js';
import type { ChatStore } from './chat/store.js';
import type { CommerceStore } from './commerce/store.js';
import { jsonError } from './middleware/error.js';
import { type AppVariables, createRequireAuth } from './middleware/requireAuth.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter, type ChatRouterOptions } from './routes/chat.js';
import { createCommerceRouter } from './routes/commerce.js';
import { createEvalRouter } from './routes/eval.js';
import { createMcpRouter } from './routes/mcp.js';

export interface CreateAppOptions {
  corsOrigin?: string;
  authStore?: AuthStore;
  commerceStore?: CommerceStore;
  chatStore?: ChatStore;
  mcpUrl?: string;
  geminiModel?: string;
  chatOverrides?: Partial<Pick<ChatRouterOptions, 'createMcpClientFn' | 'streamTextFn' | 'maxSteps'>>;
  orderStepSeconds?: number;
  streamPollMs?: number;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  now?: () => Date;
}

/**
 * Creates the Twiggy Hono application.
 */
export function createApp(options: CreateAppOptions = {}): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  if (options.corsOrigin) {
    app.use(
      '*',
      cors({
        origin: options.corsOrigin,
        allowHeaders: ['Content-Type', 'Authorization'],
        allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      }),
    );
  }

  app.onError((err, c) => {
    console.error('Unhandled server error:', err);
    return jsonError(c, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred.');
  });

  app.get('/health', (c) => {
    return c.json({
      ok: true,
      service: 'twiggy-server',
    });
  });

  if (options.authStore) {
    const requireAuth = createRequireAuth(options.authStore, options.now);
    app.route(
      '/',
      createAuthRouter({
        authStore: options.authStore,
        requireAuth,
        rateLimitMax: options.rateLimitMax,
        rateLimitWindowMs: options.rateLimitWindowMs,
        now: options.now,
      }),
    );

    if (options.commerceStore) {
      app.route(
        '/',
        createCommerceRouter({
          commerceStore: options.commerceStore,
          requireAuth,
          orderStepSeconds: options.orderStepSeconds,
          streamPollMs: options.streamPollMs,
          now: options.now,
        }),
      );

      app.route(
        '/',
        createEvalRouter({
          authStore: options.authStore,
          commerceStore: options.commerceStore,
          now: options.now,
        }),
      );

      app.route(
        '/',
        createMcpRouter({
          commerceStore: options.commerceStore,
          requireAuth,
          orderStepSeconds: options.orderStepSeconds,
          now: options.now,
        }),
      );
    }

    if (options.chatStore) {
      app.route(
        '/',
        createChatRouter({
          chatStore: options.chatStore,
          commerceStore: options.commerceStore,
          requireAuth,
          mcpUrl: options.mcpUrl ?? 'http://127.0.0.1:3001/mcp',
          geminiModel: options.geminiModel,
          ...options.chatOverrides,
        }),
      );
    }
  }

  return app;
}
