import type { AcademicCalendarRepository } from './academic-calendar.repository.js';
import { createAcademicCalendarService } from './academic-calendar.service.js';

/**
 * The calendar for dates between `from` and `to`. It is read once, however
 * many departments and ranges are asked for.
 */
export async function cachedCalendar(
  repository: AcademicCalendarRepository,
  from: Date,
  to: Date,
) {
  const entries = await repository.findCalendarDaysByDateRange(from, to);
  let patterns: ReturnType<typeof repository.getWeeklyWorkingPatterns>;
  return createAcademicCalendarService({
    ...repository,
    findCalendarDaysByDateRange: async (_from, _to, options) =>
      entries.filter(
        (entry) =>
          entry.departmentId === null ||
          entry.departmentId === options?.departmentId,
      ),
    getWeeklyWorkingPatterns: () =>
      (patterns ??= repository.getWeeklyWorkingPatterns()),
  });
}
