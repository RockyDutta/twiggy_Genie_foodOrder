import { config as loadDotenv } from 'dotenv';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { createDb } from './client.js';
import { mapDishes, mapRestaurants, type RejectedRow } from './map.js';
import { dishes, restaurants } from './schema.js';

const seedCurrentDir = dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: resolve(seedCurrentDir, '../../../.env') });
loadDotenv();

/**
 * Lightweight RFC-4180 CSV parser supporting quoted fields and escaped quotes.
 */
export function parseCsv(content: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i]!;
    const next = content[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0]!.map((h) => h.trim());
  const records: Record<string, string>[] = [];

  for (let r = 1; r < rows.length; r++) {
    const values = rows[r]!;
    if (values.length === 1 && values[0] === '') continue;
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = values[idx] ?? '';
    });
    records.push(rec);
  }

  return records;
}

function loadRecordsFromFile(filePath: string): unknown[] {
  const ext = extname(filePath).toLowerCase();
  const raw = readFileSync(filePath, 'utf8');

  if (ext === '.json') {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.restaurants)) return obj.restaurants;
      if (Array.isArray(obj.dishes)) return obj.dishes;
      if (Array.isArray(obj.items)) return obj.items;
      if (Array.isArray(obj.data)) return obj.data;
    }
    return [];
  }

  if (ext === '.csv') {
    return parseCsv(raw);
  }

  return [];
}

function findDataFile(dataDir: string, prefix: string): string | undefined {
  const files = readdirSync(dataDir);
  const preferred = [`${prefix}.json`, `${prefix}.csv`];
  for (const name of preferred) {
    if (files.includes(name)) return resolve(dataDir, name);
  }
  const fallback = files.find(
    (f) => f.toLowerCase().includes(prefix) && (f.endsWith('.json') || f.endsWith('.csv')),
  );
  return fallback ? resolve(dataDir, fallback) : undefined;
}

function printRejections(label: string, rejected: RejectedRow[]): void {
  for (const item of rejected) {
    console.warn(`[REJECTED ${label}] row=${item.index} id=${item.id ?? 'N/A'} reason="${item.reason}"`);
  }
}

async function seed(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required to run db:seed.');
  }

  const currentDir = dirname(fileURLToPath(import.meta.url));
  const dataDir = resolve(currentDir, '../../../data');
  if (!existsSync(dataDir)) {
    throw new Error(`Data directory not found at ${dataDir}. Add dataset files before seeding.`);
  }

  const restaurantFile = findDataFile(dataDir, 'restaurant');
  const dishFile = findDataFile(dataDir, 'dish');
  if (!restaurantFile || !dishFile) {
    throw new Error(
      `Expected restaurant and dish JSON/CSV files in ${dataDir}. Found: ${readdirSync(dataDir).join(', ') || 'none'}`,
    );
  }

  const rawRestaurants = loadRecordsFromFile(restaurantFile);
  const rawDishes = loadRecordsFromFile(dishFile);

  const mappedRestaurants = mapRestaurants(rawRestaurants);
  const mappedDishes = mapDishes(rawDishes);

  console.log(
    `Restaurants: total=${rawRestaurants.length}, valid=${mappedRestaurants.valid.length}, rejected=${mappedRestaurants.rejected.length}`,
  );
  printRejections('restaurant', mappedRestaurants.rejected);

  console.log(
    `Dishes: total=${rawDishes.length}, valid=${mappedDishes.valid.length}, rejected=${mappedDishes.rejected.length}`,
  );
  printRejections('dish', mappedDishes.rejected);

  const { db, client } = createDb(connectionString);

  try {
    await db.transaction(async (tx) => {
      const chunkSize = 200;

      for (let i = 0; i < mappedRestaurants.valid.length; i += chunkSize) {
        const chunk = mappedRestaurants.valid.slice(i, i + chunkSize);
        await tx
          .insert(restaurants)
          .values(chunk)
          .onConflictDoUpdate({
            target: restaurants.id,
            set: {
              name: sql`excluded.name`,
              city: sql`excluded.city`,
              cuisine: sql`excluded.cuisine`,
              rating: sql`excluded.rating`,
              lat: sql`excluded.lat`,
              lng: sql`excluded.lng`,
              openingHours: sql`excluded.opening_hours`,
              description: sql`excluded.description`,
            },
          });
      }

      for (let i = 0; i < mappedDishes.valid.length; i += chunkSize) {
        const chunk = mappedDishes.valid.slice(i, i + chunkSize);
        await tx
          .insert(dishes)
          .values(chunk)
          .onConflictDoUpdate({
            target: dishes.id,
            set: {
              restaurantId: sql`excluded.restaurant_id`,
              name: sql`excluded.name`,
              description: sql`excluded.description`,
              price: sql`excluded.price`,
              veg: sql`excluded.veg`,
              containsEgg: sql`excluded.contains_egg`,
              jain: sql`excluded.jain`,
              spice: sql`excluded.spice`,
              allergens: sql`excluded.allergens`,
              prepMin: sql`excluded.prep_min`,
              rating: sql`excluded.rating`,
            },
          });
      }
    });

    const [restaurantCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(restaurants);
    const [dishCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(dishes);

    console.log(
      `Seed complete. DB totals -> restaurants=${restaurantCountRow?.count ?? 0}, dishes=${dishCountRow?.count ?? 0}`,
    );
  } finally {
    await client.end();
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  seed().catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  });
}
