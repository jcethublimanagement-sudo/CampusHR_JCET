import { HttpError } from '../common/http-error.js';

const ATTEMPTS = 3;

/** Whether the database refused a value that must be unique. */
export const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === 'P2002';

/**
 * Saves a record that takes the next number, and tries again with a fresh one
 * when someone saving at the same moment took it. `otherwise` may throw first,
 * when a different unique value was the real reason.
 */
export async function saveWithNextNumber<T>(
  save: () => Promise<T>,
  otherwise?: () => Promise<void>,
): Promise<T> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      return await save();
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      await otherwise?.();
    }
  }
  throw new HttpError(
    409,
    'CONFLICT',
    'Others were saving at the same moment. Try again.',
  );
}
