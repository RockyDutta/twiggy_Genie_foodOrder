import { config as loadDotenv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';

const serverCurrentDir = dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: resolve(serverCurrentDir, '../../../.env') });
loadDotenv();
import { createDb } from '@twiggy/db';
import { createApp } from './app.js';
import { createDrizzleAuthStore } from './auth/store.js';
import { createDrizzleChatStore } from './chat/store.js';
import { createDrizzleCommerceStore } from './commerce/store.js';
import { loadEnv } from './env.js';
import { startOrderSimulator } from './simulator.js';

const env = loadEnv();
const dbBundle = env.DATABASE_URL ? createDb(env.DATABASE_URL) : null;
const authStore = dbBundle ? createDrizzleAuthStore(dbBundle.db) : undefined;
const commerceStore = dbBundle ? createDrizzleCommerceStore(dbBundle.db) : undefined;
const chatStore = dbBundle ? createDrizzleChatStore(dbBundle.db) : undefined;

const app = createApp({
  corsOrigin: env.WEB_ORIGIN ?? env.CORS_ORIGIN,
  ...(authStore ? { authStore } : {}),
  ...(commerceStore ? { commerceStore } : {}),
  ...(chatStore ? { chatStore } : {}),
  mcpUrl: env.MCP_URL ?? `http://127.0.0.1:${env.PORT}/mcp`,
  geminiModel: env.GEMINI_MODEL,
  orderStepSeconds: env.ORDER_STEP_SECONDS,
});

if (commerceStore) {
  startOrderSimulator({
    store: commerceStore,
    stepSeconds: env.ORDER_STEP_SECONDS,
    onError: (err) => console.error('Order simulator error:', err),
  });
}

serve(
  {
    fetch: app.fetch,
    port: env.PORT,
  },
  (info) => {
    console.log(`Twiggy server listening on http://localhost:${info.port} (${env.NODE_ENV})`);
  },
);
