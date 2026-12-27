// What every change to the academic calendar shares.
import { HttpError } from '../../common/http-error.js';
import { isWriteConflict } from '../../common/write-conflict.js';
import type { Access } from '../auth/auth.service.js';
import type { AcademicCalendarRepository } from './academic-calendar.repository.js';

export const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);
export const conflict = (message: string) =>
  new HttpError(409, 'CONFLICT', message);
export const missing = (what: string) =>
  new HttpError(404, 'NOT_FOUND', `${what} not found.`);

export const actor = (access: Access, ip?: string) => ({
  actorUserId: access.userId,
  ip,
});

/** Checks, saves and audits in one transaction. */
export async function change<T>(
  repository: AcademicCalendarRepository,
  work: (repo: AcademicCalendarRepository) => Promise<T>,
) {
  try {
    return await repository.atomically(work);
  } catch (error) {
    if (isWriteConflict(error)) {
      throw new HttpError(
        409,
        'CALENDAR_CHANGED',
        'Someone else changed the calendar at the same time. Try again.',
      );
    }
    throw error;
  }
}
