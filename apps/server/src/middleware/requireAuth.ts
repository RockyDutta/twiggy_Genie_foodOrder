import type { MiddlewareHandler } from 'hono';
import { hashToken } from '../auth/crypto.js';
import type { AuthStore, AuthUser } from '../auth/store.js';
import { jsonError } from './error.js';

export interface AppVariables {
  userId: string;
  user: AuthUser;
}

/**
 * Authenticates requests using `Authorization: Bearer <token>`,
 * verifying the SHA-256 token hash and expiry, and sets `userId` and `user`.
 */
export function createRequireAuth(
  authStore: AuthStore,
  nowFn: () => Date = () => new Date(),
): MiddlewareHandler<{ Variables: AppVariables }> {
  return async (c, next) => {
    const header = c.req.header('authorization');
    if (!header || !header.startsWith('Bearer ')) {
      return jsonError(
        c,
        401,
        'UNAUTHORIZED',
        'Missing or malformed Authorization Bearer token.',
        'Provide Authorization: Bearer <token>.',
      );
    }

    const rawToken = header.slice('Bearer '.length).trim();
    if (!rawToken) {
      return jsonError(
        c,
        401,
        'UNAUTHORIZED',
        'Bearer token is empty.',
        'Provide a valid bearer token.',
      );
    }

    const tokenHash = hashToken(rawToken);
    const found = await authStore.findTokenWithUser(tokenHash);
    if (!found) {
      return jsonError(
        c,
        401,
        'UNAUTHORIZED',
        'Invalid bearer token.',
        'Log in again to obtain a valid token.',
      );
    }

    if (found.token.expiresAt.getTime() <= nowFn().getTime()) {
      return jsonError(
        c,
        401,
        'TOKEN_EXPIRED',
        'Bearer token has expired.',
        'Log in again to obtain a fresh token.',
      );
    }

    c.set('userId', found.user.id);
    c.set('user', found.user);
    await next();
  };
}
