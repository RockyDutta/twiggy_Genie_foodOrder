import { getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getPostgresClientOptions } from './client.js';
import {
  apiTokens,
  cartItems,
  carts,
  chatMessages,
  chatSessions,
  confirmations,
  dishes,
  orderEvents,
  orderItems,
  orders,
  restaurants,
  users,
} from './schema.js';

describe('database schema', () => {
  it('defines all expected tables', () => {
    const tableNames = [
      users,
      apiTokens,
      restaurants,
      dishes,
      carts,
      cartItems,
      confirmations,
      orders,
      orderItems,
      orderEvents,
      chatSessions,
      chatMessages,
    ].map((t) => getTableName(t));

    expect(tableNames).toEqual([
      'users',
      'api_tokens',
      'restaurants',
      'dishes',
      'carts',
      'cart_items',
      'confirmations',
      'orders',
      'order_items',
      'order_events',
      'chat_sessions',
      'chat_messages',
    ]);
  });
});

describe('getPostgresClientOptions', () => {
  it('disables prepared statements and requires SSL for remote Supabase pooler URLs', () => {
    const opts = getPostgresClientOptions(
      'postgresql://postgres.abc:secret@aws-0-ap-south-1.pooler.supabase.com:5432/postgres',
    );
    expect(opts.prepare).toBe(false);
    expect(opts.ssl).toBe('require');
  });

  it('disables SSL for localhost URLs', () => {
    const opts = getPostgresClientOptions('postgresql://postgres:postgres@localhost:5432/twiggy');
    expect(opts.prepare).toBe(false);
    expect(opts.ssl).toBe(false);
  });
});
