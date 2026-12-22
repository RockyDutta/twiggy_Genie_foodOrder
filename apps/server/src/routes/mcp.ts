import { Hono, type MiddlewareHandler } from 'hono';
import type { CommerceStore } from '../commerce/store.js';
import { createTwiggyMcpHandler } from '../mcp/server.js';
import type { AppVariables } from '../middleware/requireAuth.js';

export interface McpRouterOptions {
  commerceStore: CommerceStore;
  requireAuth: MiddlewareHandler<{ Variables: AppVariables }>;
  orderStepSeconds?: number;
  now?: () => Date;
}

/**
 * Mounts /mcp over Streamable HTTP behind per-user bearer authentication.
 */
export function createMcpRouter(options: McpRouterOptions): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();
  const mcpHandler = createTwiggyMcpHandler({
    commerceStore: options.commerceStore,
    orderStepSeconds: options.orderStepSeconds,
    now: options.now,
  });

  router.all('/mcp', options.requireAuth, (c) => {
    const user = c.get('user');
    const authHeader = c.req.header('authorization') ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    return mcpHandler.fetch(c.req.raw, {
      authInfo: {
        token,
        clientId: user.id,
        scopes: [],
        extra: { user },
      },
    });
  });

  return router;
}
