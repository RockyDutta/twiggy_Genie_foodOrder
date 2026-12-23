import { config as loadDotenv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { getPostgresClientOptions } from './client.js';

const currentDir = dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: resolve(currentDir, '../../../.env') });
loadDotenv();

async function runMigrations(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required to run migrations.');
  }

  const migrationsFolder = resolve(currentDir, '../drizzle');

  const client = postgres(connectionString, {
    ...getPostgresClientOptions(connectionString),
    max: 1,
  });

  try {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder });
    console.log('Database migrations applied successfully.');
  } finally {
    await client.end();
  }
}

runMigrations().catch((err) => {
  console.error('Migration failed:', err);
  process.exitCode = 1;
});
