/**
 * Error handling for the whole API. Route handlers just throw (or call next(err)); the one
 * `errorHandler` at the bottom of the middleware chain turns every failure into the same
 * `{ error: { code, message, details? } }` JSON shape that the client's ApiError expects.
 */
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import type { ApiErrorBody } from '@patchwork/shared';

/**
 * An error we chose to send to the client, with its HTTP status and a stable machine-readable
 * `code` (e.g. 'unauthenticated'). The message is shown to users, so never put secrets in it.
 */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: string[],
  ) {
    super(message);
  }
}

/** Catch-all for unmatched routes. Mounted after every real route, so it only sees misses. */
export const notFound: RequestHandler = (req, _res, next) => {
  next(new HttpError(404, 'not_found', `No route for ${req.method} ${req.originalUrl.split("?")[0]}`));
};

/**
 * Maps any thrown value to a JSON response. Only errors we recognise reveal their message:
 * anything unexpected is logged on the server and answered with a generic 500, so internals
 * (SQL text, stack traces, file paths) never leak to clients.
 */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  let status = 500;
  let body: ApiErrorBody = { error: { code: 'internal_error', message: 'Internal server error' } };

  if (err instanceof HttpError) {
    status = err.status;
    body = { error: { code: err.code, message: err.message, details: err.details } };
  } else if (err instanceof ZodError) {
    status = 400;
    body = {
      error: {
        code: 'invalid_request',
        message: 'Request validation failed',
        details: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
      },
    };
  } else if (err && typeof err === 'object' && 'type' in err && err.type === 'entity.parse.failed') {
    // These two `type` values come from express.json(): malformed JSON, and a body over the size limit.
    status = 400;
    body = { error: { code: 'invalid_json', message: 'Request body is not valid JSON' } };
  } else if (err && typeof err === 'object' && 'type' in err && err.type === 'entity.too.large') {
    status = 413;
    body = { error: { code: 'too_large', message: 'Request body is too large' } };
  } else {
    console.error('[api] unhandled error', err);
  }

  res.status(status).json(body);
};
