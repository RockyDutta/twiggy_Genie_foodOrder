import type { DietProfile } from '@twiggy/core';
import { apiTokens, type Database, users } from '@twiggy/db';
import { eq } from 'drizzle-orm';

export interface AuthUser {
  id: string;
  email: string;
  passwordHash: string;
  diet: DietProfile;
  allergens: string[];
  defaultBudget: number | null;
  city: string;
  address: string | null;
  lat: number;
  lng: number;
  createdAt: Date;
}

export type SafeUserProfile = Omit<AuthUser, 'passwordHash'>;

export function toSafeProfile(user: AuthUser): SafeUserProfile {
  const { passwordHash: _, ...safe } = user;
  return safe;
}

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  diet: DietProfile;
  allergens: string[];
  defaultBudget: number | null;
  city: string;
  address: string | null;
  lat: number;
  lng: number;
}

export interface UpdateProfileInput {
  diet?: DietProfile;
  allergens?: string[];
  defaultBudget?: number | null;
  city?: string;
  address?: string | null;
  lat?: number;
  lng?: number;
}

export interface ApiTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface AuthStore {
  createUser(input: CreateUserInput): Promise<AuthUser>;
  findUserByEmail(email: string): Promise<AuthUser | null>;
  findUserById(userId: string): Promise<AuthUser | null>;
  updateUserProfile(userId: string, patch: UpdateProfileInput): Promise<AuthUser | null>;
  createToken(input: { userId: string; tokenHash: string; expiresAt: Date }): Promise<ApiTokenRecord>;
  findTokenWithUser(tokenHash: string): Promise<{ token: ApiTokenRecord; user: AuthUser } | null>;
}

/**
 * Drizzle-backed AuthStore for Postgres/Supabase.
 */
export function createDrizzleAuthStore(db: Database): AuthStore {
  return {
    async createUser(input) {
      const [row] = await db
        .insert(users)
        .values({
          email: input.email,
          passwordHash: input.passwordHash,
          diet: input.diet,
          allergens: input.allergens,
          defaultBudget: input.defaultBudget,
          city: input.city,
          address: input.address,
          lat: input.lat,
          lng: input.lng,
        })
        .returning();

      if (!row) {
        throw new Error('Failed to create user');
      }
      return row;
    },

    async findUserByEmail(email) {
      const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      return row ?? null;
    },

    async findUserById(userId) {
      const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      return row ?? null;
    },

    async updateUserProfile(userId, patch) {
      const [row] = await db
        .update(users)
        .set(patch)
        .where(eq(users.id, userId))
        .returning();
      return row ?? null;
    },

    async createToken(input) {
      const [row] = await db
        .insert(apiTokens)
        .values({
          userId: input.userId,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
        })
        .returning();

      if (!row) {
        throw new Error('Failed to create API token');
      }
      return row;
    },

    async findTokenWithUser(tokenHash) {
      const [row] = await db
        .select({
          token: apiTokens,
          user: users,
        })
        .from(apiTokens)
        .innerJoin(users, eq(apiTokens.userId, users.id))
        .where(eq(apiTokens.tokenHash, tokenHash))
        .limit(1);

      return row ?? null;
    },
  };
}
