import 'dotenv/config';
import { serve } from '@hono/node-server';
import { createDb } from '@twiggy/db';
import { createApp } from './app.js';
import { createDrizzleAuthStore } from './auth/store.js';
import { loadEnv } from './env.js';

const env = loadEnv();
const dbBundle = env.DATABASE_URL ? createDb(env.DATABASE_URL) : null;
const authStore = dbBundle ? createDrizzleAuthStore(dbBundle.db) : undefined;

const app = createApp({
  corsOrigin: env.CORS_ORIGIN,
  ...(authStore ? { authStore } : {}),
});

serve(
  {
    fetch: app.fetch,
    port: env.PORT,
  },
  (info) => {
    console.log(`Twiggy server listening on http://localhost:${info.port} (${env.NODE_ENV})`);
  },
);
