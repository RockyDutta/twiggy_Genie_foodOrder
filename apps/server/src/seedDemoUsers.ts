import { config as loadDotenv } from 'dotenv';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, users } from '@twiggy/db';
import { eq } from 'drizzle-orm';
import { hashPassword } from './auth/crypto.js';

const currentDir = resolve(fileURLToPath(import.meta.url), '..');
loadDotenv({ path: resolve(currentDir, '../../../.env') });

interface DemoUserSeed {
  email: string;
  password: string;
  diet: 'jain' | 'veg' | 'eggetarian' | 'nonveg';
  allergens: string[];
  defaultBudget: number;
  city: string;
  address: string;
  lat: number;
  lng: number;
}

const DEMO_USERS: DemoUserSeed[] = [
  {
    email: 'demo.veg@twiggy.local',
    password: 'DemoPassword123!',
    diet: 'veg',
    allergens: ['peanut'],
    defaultBudget: 400,
    city: 'Bengaluru',
    address: '100 Feet Road, Indiranagar, Bengaluru',
    lat: 12.9716,
    lng: 77.5946,
  },
  {
    email: 'demo.jain@twiggy.local',
    password: 'DemoPassword123!',
    diet: 'jain',
    allergens: ['dairy'],
    defaultBudget: 500,
    city: 'Mumbai',
    address: 'Linking Road, Bandra West, Mumbai',
    lat: 19.076,
    lng: 72.8777,
  },
];

async function seedDemoUsers(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to seed demo users.');
  }

  const { db, client } = createDb(databaseUrl);
  try {
    for (const demo of DEMO_USERS) {
      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, demo.email))
        .limit(1);

      const passwordHash = await hashPassword(demo.password);
      if (existing.length > 0) {
        await db
          .update(users)
          .set({
            passwordHash,
            diet: demo.diet,
            allergens: demo.allergens,
            defaultBudget: demo.defaultBudget,
            city: demo.city,
            address: demo.address,
            lat: demo.lat,
            lng: demo.lng,
          })
          .where(eq(users.email, demo.email));
        console.log(`Updated demo user: ${demo.email} (${demo.city}, ${demo.diet})`);
      } else {
        await db.insert(users).values({
          email: demo.email,
          passwordHash,
          diet: demo.diet,
          allergens: demo.allergens,
          defaultBudget: demo.defaultBudget,
          city: demo.city,
          address: demo.address,
          lat: demo.lat,
          lng: demo.lng,
        });
        console.log(`Created demo user: ${demo.email} (${demo.city}, ${demo.diet})`);
      }
    }
    console.log('Done seeding fake demo users.');
  } finally {
    await client.end();
  }
}

seedDemoUsers().catch((err) => {
  console.error('Demo user seed failed:', err);
  process.exit(1);
});
