import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    nextStep?: string;
  };
}

/**
 * Returns a consistent JSON error payload across all REST endpoints.
 */
export function jsonError(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  message: string,
  nextStep?: string,
): Response {
  const body: ApiErrorBody = {
    error: {
      code,
      message,
      ...(nextStep ? { nextStep } : {}),
    },
  };
  return c.json(body, status);
}
