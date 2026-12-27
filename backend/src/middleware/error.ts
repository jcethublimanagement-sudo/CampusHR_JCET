import type { ErrorRequestHandler } from 'express';
import { HttpError } from '../common/http-error.js';

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  req,
  res,
  _next,
) => {
  if (res.headersSent) {
    _next(error);
    return;
  }
  if (error instanceof HttpError) {
    res
      .status(error.status)
      .json({ error: { code: error.code, message: error.message } });
    return;
  }
  const status =
    error && typeof error === 'object' && 'status' in error
      ? error.status
      : 500;
  const statusCode =
    typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 400 &&
    status <= 599
      ? status
      : 500;
  if (statusCode >= 500)
    // Never the query string or body: they can hold personal details.
    console.error(
      `API request failed: ${req.method} ${req.originalUrl.split('?')[0]}`,
      error,
    );
  res.status(statusCode).json({
    error: {
      code: statusCode >= 500 ? 'INTERNAL_ERROR' : 'INVALID_REQUEST',
      message:
        statusCode >= 500
          ? 'An unexpected error occurred.'
          : 'The request could not be processed.',
    },
  });
};
