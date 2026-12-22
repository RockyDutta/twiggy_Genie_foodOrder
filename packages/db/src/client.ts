import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Options } from 'postgres';
import * as schema from './schema.js';

export type Database = PostgresJsDatabase<typeof schema>;

/**
 * Builds postgres-js options compatible with Supabase Session pooler and local Postgres.
 */
export function getPostgresClientOptions(connectionString: string): Options<Record<string, never>> {
  const isLocal =
    connectionString.includes('localhost') || connectionString.includes('127.0.0.1');

  return {
    // Required for PgBouncer / Supabase pooler compatibility
    prepare: false,
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: isLocal ? false : 'require',
  };
}

/**
 * Creates a Drizzle database instance and underlying postgres-js client.
 */
export function createDb(connectionString: string): {
  db: Database;
  client: ReturnType<typeof postgres>;
} {
  const client = postgres(connectionString, getPostgresClientOptions(connectionString));
  const db = drizzle(client, { schema });
  return { db, client };
}
