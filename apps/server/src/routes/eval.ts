import { randomUUID } from 'node:crypto';
import { DIET_PROFILES, normaliseAllergen } from '@twiggy/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { generateToken, hashPassword, hashToken } from '../auth/crypto.js';
import type { AuthStore } from '../auth/store.js';
import type { CommerceStore } from '../commerce/store.js';
import { jsonError } from '../middleware/error.js';
import type { AppVariables } from '../middleware/requireAuth.js';
import { TOKEN_TTL_MS } from './auth.js';

const evalTokenSchema = z.object({
  diet: z.enum(DIET_PROFILES),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().trim().min(1, 'city is required'),
  budget: z.number().int().min(1).nullable().optional(),
});

export interface EvalRouterOptions {
  authStore: AuthStore;
  commerceStore: CommerceStore;
  now?: () => Date;
}

/**
 * Creates the POST /api/eval/token endpoint for automated evaluation.
 * Creates a fresh user each call and returns only { token }.
 */
export function createEvalRouter(options: EvalRouterOptions): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();
  const nowFn = options.now ?? (() => new Date());

  router.post('/api/eval/token', async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = evalTokenSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      );
    }

    const cityRestaurants = await options.commerceStore.listRestaurantsByCity(parsed.data.city);
    if (cityRestaurants.length === 0) {
      return jsonError(
        c,
        400,
        'UNKNOWN_CITY',
        `Unknown city "${parsed.data.city}". Use a city present in the dataset.`,
      );
    }

    const canonicalCity = cityRestaurants[0]!.city;
    const avgLat =
      cityRestaurants.reduce((sum, r) => sum + r.lat, 0) / cityRestaurants.length;
    const avgLng =
      cityRestaurants.reduce((sum, r) => sum + r.lng, 0) / cityRestaurants.length;

    const normalisedAllergens = Array.from(
      new Set(parsed.data.allergens.map(normaliseAllergen).filter(Boolean)),
    );

    const passwordHash = await hashPassword(randomUUID());
    const user = await options.authStore.createUser({
      email: `eval-${randomUUID()}@twiggy.local`,
      passwordHash,
      diet: parsed.data.diet,
      allergens: normalisedAllergens,
      defaultBudget: parsed.data.budget ?? null,
      city: canonicalCity,
      address: null,
      lat: avgLat,
      lng: avgLng,
    });

    const rawToken = generateToken();
    const expiresAt = new Date(nowFn().getTime() + TOKEN_TTL_MS);
    await options.authStore.createToken({
      userId: user.id,
      tokenHash: hashToken(rawToken),
      expiresAt,
    });

    return c.json({ token: rawToken });
  });

  return router;
}
