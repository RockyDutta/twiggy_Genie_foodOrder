import type { MiddlewareHandler } from 'hono';
import { jsonError } from './error.js';

export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  now?: () => number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Simple fixed-window in-memory rate limiter keyed by client IP.
 */
export function createRateLimiter(options: RateLimiterOptions): MiddlewareHandler {
  const buckets = new Map<string, Bucket>();
  const getNow = options.now ?? (() => Date.now());

  return async (c, next) => {
    const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    const realIp = c.req.header('x-real-ip')?.trim();
    const key = forwarded || realIp || 'local';
    const current = getNow();

    let bucket = buckets.get(key);
    if (!bucket || current >= bucket.resetAt) {
      bucket = { count: 0, resetAt: current + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;

    if (bucket.count > options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - current) / 1000));
      c.header('Retry-After', String(retryAfterSec));
      return jsonError(
        c,
        429,
        'RATE_LIMITED',
        'Too many authentication attempts. Please try again later.',
        `Wait ${retryAfterSec}s before retrying.`,
      );
    }

    await next();
  };
}
