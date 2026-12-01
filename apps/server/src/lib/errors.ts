import type { z } from 'zod';
import { issueError, type ErrorCode, type ErrorParams } from '@notes/shared';

interface ErrorExtra {
  /** Values in the translated text of `code`. */
  params?: ErrorParams;
  details?: unknown;
}

/** `message` is in English; the web app shows its own text for `code` instead. */
export class HttpError extends Error {
  readonly params?: ErrorParams;
  readonly details?: unknown;

  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    message: string,
    { params, details }: ErrorExtra = {},
  ) {
    super(message);
    this.params = params;
    this.details = details;
  }
}

export const badRequest = (message: string, code: ErrorCode = 'bad_request', extra?: ErrorExtra) =>
  new HttpError(400, code, message, extra);
export const unauthorized = (message = 'Not logged in', code: ErrorCode = 'unauthorized') => new HttpError(401, code, message);
export const forbidden = (message = 'Not allowed', code: ErrorCode = 'forbidden') => new HttpError(403, code, message);
export const notFound = (message = 'Not found', code: ErrorCode = 'not_found') => new HttpError(404, code, message);
export const conflict = (message: string, code: ErrorCode = 'conflict', extra?: ErrorExtra) =>
  new HttpError(409, code, message, extra);

/** Validate untrusted input; throws a 400 with zod's issues on failure. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const [first] = result.error.issues;
    const info = issueError(first);
    throw badRequest(first?.message ?? 'Invalid input', info?.code, {
      params: info?.params,
      details: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return result.data;
}
