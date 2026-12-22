import { DIET_PROFILES, normaliseAllergen } from '@twiggy/core';
import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { generateToken, hashPassword, hashToken, verifyPassword } from '../auth/crypto.js';
import { type AuthStore, toSafeProfile } from '../auth/store.js';
import { jsonError } from '../middleware/error.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import type { AppVariables } from '../middleware/requireAuth.js';

export const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const DEFAULT_CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  pune: { lat: 18.5204, lng: 73.8567 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  delhi: { lat: 28.6139, lng: 77.209 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  chennai: { lat: 13.0827, lng: 80.2707 },
};

function resolveCityCoords(city: string, lat?: number, lng?: number): { lat: number; lng: number } {
  if (lat !== undefined && lng !== undefined) {
    return { lat, lng };
  }
  const match = DEFAULT_CITY_COORDS[city.trim().toLowerCase()];
  return match ?? { lat: 18.5204, lng: 73.8567 };
}

function normaliseAllergenList(list: string[]): string[] {
  return Array.from(new Set(list.map(normaliseAllergen).filter(Boolean)));
}

const signupSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  diet: z.enum(DIET_PROFILES).default('nonveg'),
  allergens: z.array(z.string()).default([]),
  defaultBudget: z.number().int().min(0).nullable().optional(),
  city: z.string().trim().min(1),
  address: z.string().trim().nullable().optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const updateProfileSchema = z.object({
  diet: z.enum(DIET_PROFILES).optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().int().min(0).nullable().optional(),
  city: z.string().trim().min(1).optional(),
  address: z.string().trim().nullable().optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

export interface AuthRouterOptions {
  authStore: AuthStore;
  requireAuth: MiddlewareHandler<{ Variables: AppVariables }>;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  now?: () => Date;
}

/**
 * Creates auth (/api/auth/signup, /api/auth/login) and profile (/api/profile) routes.
 */
export function createAuthRouter(options: AuthRouterOptions): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();
  const nowFn = options.now ?? (() => new Date());
  const authRateLimit = createRateLimiter({
    maxRequests: options.rateLimitMax ?? 20,
    windowMs: options.rateLimitWindowMs ?? 60_000,
    now: () => nowFn().getTime(),
  });

  router.post('/api/auth/signup', authRateLimit, async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = signupSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      );
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await options.authStore.findUserByEmail(email);
    if (existing) {
      return jsonError(c, 409, 'EMAIL_EXISTS', 'An account with this email already exists.');
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const coords = resolveCityCoords(parsed.data.city, parsed.data.lat, parsed.data.lng);
    const user = await options.authStore.createUser({
      email,
      passwordHash,
      diet: parsed.data.diet,
      allergens: normaliseAllergenList(parsed.data.allergens),
      defaultBudget: parsed.data.defaultBudget ?? null,
      city: parsed.data.city,
      address: parsed.data.address ?? null,
      lat: coords.lat,
      lng: coords.lng,
    });

    const rawToken = generateToken();
    const expiresAt = new Date(nowFn().getTime() + TOKEN_TTL_MS);
    await options.authStore.createToken({
      userId: user.id,
      tokenHash: hashToken(rawToken),
      expiresAt,
    });

    return c.json(
      {
        token: rawToken,
        expiresAt: expiresAt.toISOString(),
        user: toSafeProfile(user),
      },
      201,
    );
  });

  router.post('/api/auth/login', authRateLimit, async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = loginSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Valid email and password are required.');
    }

    const email = parsed.data.email.toLowerCase();
    const user = await options.authStore.findUserByEmail(email);
    if (!user) {
      return jsonError(c, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const valid = await verifyPassword(user.passwordHash, parsed.data.password);
    if (!valid) {
      return jsonError(c, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const rawToken = generateToken();
    const expiresAt = new Date(nowFn().getTime() + TOKEN_TTL_MS);
    await options.authStore.createToken({
      userId: user.id,
      tokenHash: hashToken(rawToken),
      expiresAt,
    });

    return c.json({
      token: rawToken,
      expiresAt: expiresAt.toISOString(),
      user: toSafeProfile(user),
    });
  });

  router.get('/api/profile', options.requireAuth, (c) => {
    return c.json({ user: toSafeProfile(c.get('user')) });
  });

  router.patch('/api/profile', options.requireAuth, async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = updateProfileSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      );
    }

    const patch = {
      ...(parsed.data.diet !== undefined ? { diet: parsed.data.diet } : {}),
      ...(parsed.data.allergens !== undefined
        ? { allergens: normaliseAllergenList(parsed.data.allergens) }
        : {}),
      ...(parsed.data.defaultBudget !== undefined
        ? { defaultBudget: parsed.data.defaultBudget }
        : {}),
      ...(parsed.data.city !== undefined ? { city: parsed.data.city } : {}),
      ...(parsed.data.address !== undefined ? { address: parsed.data.address } : {}),
      ...(parsed.data.lat !== undefined ? { lat: parsed.data.lat } : {}),
      ...(parsed.data.lng !== undefined ? { lng: parsed.data.lng } : {}),
    };

    const updated = await options.authStore.updateUserProfile(c.get('userId'), patch);
    if (!updated) {
      return jsonError(c, 404, 'USER_NOT_FOUND', 'User not found.');
    }

    return c.json({ user: toSafeProfile(updated) });
  });

  return router;
}
