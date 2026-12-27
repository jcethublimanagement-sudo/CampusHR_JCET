// Changes to calendar entries, restricted holidays and the working week.
import { randomUUID } from 'node:crypto';
import { parse } from '../../common/validate.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Access } from '../auth/auth.service.js';
import {
  bulkHolidaysSchema,
  createCalendarDaySchema,
  createCalendarRangeSchema,
  createRestrictedHolidaySchema,
  holidayRowSchema,
  updateCalendarDaySchema,
  updateRestrictedHolidaySchema,
  updateWeeklyPatternSchema,
  type BulkHolidaysInput,
  type CalendarDayType,
  type CreateCalendarDayInput,
  type CreateCalendarRangeInput,
  type CreateRestrictedHolidayInput,
  type UpdateCalendarDayInput,
  type UpdateRestrictedHolidayInput,
  type UpdateWeeklyPatternInput,
} from './academic-calendar.schema.js';
import type {
  AcademicCalendarRepository,
  AcademicYearRecord,
  CalendarDayRecord,
  RestrictedHolidayRecord,
  WeeklyWorkingPatternRecord,
} from './academic-calendar.repository.js';
import {
  addDays,
  clashes,
  eachDay,
  groupPeriods,
  isoDay,
  toDay,
  workingFlag,
} from './calendar-rules.js';
import { actor, change, conflict, invalid, missing } from './change.js';

export interface CalendarPeriod {
  startDate: string;
  endDate: string;
  days: number;
}

export interface HolidayImportResult {
  dryRun: boolean;
  /** 0 when any row has an error: nothing is saved then. */
  savedCount: number;
  results: { date: string; name: string; error: string | null }[];
}

interface NewEntry {
  date: string;
  dayType: CalendarDayType;
  title: string | null;
  description: string | null;
  isWorkingDay: boolean;
  semesterId: string | null;
  departmentId: number | null;
  appliesToEmployeeType: string;
  source: string;
}

const MAX_LISTED_DATES = 10;

const noYear = (date: string) =>
  `No academic year covers ${date}. Add the academic year first.`;
const describe = (day: CalendarDayRecord) => {
  const type = day.dayType.toLowerCase().replaceAll('_', ' ');
  return day.title ? `"${day.title}" (${type})` : `A ${type}`;
};

/** Vacations are for teaching staff unless HR says otherwise. */
const audienceFor = (dayType: CalendarDayType, chosen?: string | null) =>
  chosen ?? (dayType === 'VACATION' ? 'TEACHING' : 'ALL');

/** All dates of the period around one entry. */
export async function periodAround(
  repository: AcademicCalendarRepository,
  day: CalendarDayRecord,
) {
  const nearby = await repository.findCalendarDaysByDateRange(
    addDays(day.date, -366),
    addDays(day.date, 366),
  );
  const { entries, startDate, endDate } = groupPeriods(nearby).find((period) =>
    period.entries.some(({ id }) => id === day.id),
  )!;
  return {
    ids: entries.map(({ id }) => id),
    period: { startDate, endDate, days: entries.length },
  };
}

const yearFor = (years: AcademicYearRecord[], date: Date) =>
  years.find((year) => year.startDate <= date && date <= year.endDate);

const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** Why each entry cannot be saved, or null when it can. */
async function entryProblems(
  repository: AcademicCalendarRepository,
  entries: NewEntry[],
  exceptId?: string,
) {
  const dates = entries.map(({ date }) => date).sort();
  const from = toDay(dates[0]!);
  const to = toDay(dates.at(-1)!);
  const years = await repository.findAcademicYears();
  const saved = (await repository.findCalendarDaysByDateRange(from, to)).filter(
    ({ id }) => id !== exceptId,
  );
  const restricted = entries.some(
    ({ dayType }) => dayType === 'RESTRICTED_HOLIDAY',
  )
    ? (
        await repository.findRestrictedHolidays({
          startDate: from,
          endDate: to,
        })
      ).filter(({ calendarDayId }) => !exceptId || calendarDayId !== exceptId)
    : [];
  return entries.map((entry) => {
    const year = yearFor(years, toDay(entry.date));
    const clash = saved.find(
      (day) => isoDay(day.date) === entry.date && clashes(day, entry),
    );
    const listed =
      entry.dayType === 'RESTRICTED_HOLIDAY' &&
      restricted.find(
        (holiday) =>
          isoDay(holiday.date) === entry.date &&
          sameName(holiday.name, entry.title ?? ''),
      );
    return {
      year,
      message: !year
        ? noYear(entry.date)
        : clash
          ? `${describe(clash)} already exists for ${entry.date}. Edit or remove it first.`
          : listed
            ? `${listed.name} is already a restricted holiday on ${entry.date}.`
            : null,
      clash,
    };
  });
}

/** Saves entries that have no problems. */
async function saveEntries(
  repository: AcademicCalendarRepository,
  entries: { entry: NewEntry; year: AcademicYearRecord }[],
  access: Access,
) {
  const rows = entries.map(({ entry, year }) => ({
    id: randomUUID(),
    entry,
    year,
  }));
  await repository.createCalendarDays(
    rows.map(({ id, entry, year }) => ({
      ...entry,
      id,
      date: toDay(entry.date),
      academicYearId: year.id,
      createdById: access.userId,
    })),
  );
  const restricted = rows.filter(
    ({ entry }) => entry.dayType === 'RESTRICTED_HOLIDAY',
  );
  if (restricted.length > 0) {
    await repository.createRestrictedHolidays(
      restricted.map(({ id, entry, year }) => ({
        calendarDayId: id,
        ...restrictedFields(entry, year),
      })),
    );
  }
  return rows.map(({ id }) => id);
}

/** A restricted holiday's columns, copied from its calendar entry. */
const restrictedFields = (
  entry: Pick<
    NewEntry,
    'date' | 'title' | 'description' | 'appliesToEmployeeType'
  >,
  year: AcademicYearRecord,
) => ({
  name: entry.title || 'Restricted Holiday',
  date: toDay(entry.date),
  annualYear: year.name,
  eligibleEmployeeTypes: entry.appliesToEmployeeType,
  description: entry.description,
});

export function createCalendarChanges(repository: AcademicCalendarRepository) {
  return {
    createCalendarDay(
      access: Access,
      rawInput: CreateCalendarDayInput,
      ip?: string,
    ): Promise<CalendarDayRecord> {
      const input = parse(createCalendarDaySchema, rawInput);
      const entry: NewEntry = {
        date: input.date,
        dayType: input.dayType,
        title: input.title || null,
        description: input.description || null,
        isWorkingDay: workingFlag(input.dayType, input.isWorkingDay),
        semesterId: input.semesterId ?? null,
        departmentId: input.departmentId ?? null,
        appliesToEmployeeType: audienceFor(
          input.dayType,
          input.appliesToEmployeeType,
        ),
        source: input.source,
      };
      return change(repository, async (repo) => {
        const [problem] = await entryProblems(repo, [entry]);
        if (!problem!.year) throw invalid(problem!.message!);
        if (problem!.message) throw conflict(problem!.message);
        const [id] = await saveEntries(
          repo,
          [{ entry, year: problem!.year }],
          access,
        );
        const saved = (await repo.findCalendarDayById(id!))!;
        await repo.audit({
          ...actor(access, ip),
          action: 'calendar_day.create',
          resource: 'calendar_day',
          resourceId: saved.id,
          after: entry,
        });
        await repo.recountLeave([toDay(entry.date)], actor(access, ip));
        return saved;
      });
    },

    createCalendarRange(
      access: Access,
      rawInput: CreateCalendarRangeInput,
      ip?: string,
    ): Promise<{ count: number }> {
      const { startDate, endDate, ...input } = parse(
        createCalendarRangeSchema,
        rawInput,
      );
      const details = {
        dayType: input.dayType,
        title: input.title,
        description: input.description || null,
        isWorkingDay: workingFlag(input.dayType, input.isWorkingDay),
        semesterId: input.semesterId ?? null,
        departmentId: input.departmentId ?? null,
        appliesToEmployeeType: audienceFor(
          input.dayType,
          input.appliesToEmployeeType,
        ),
        source: input.source,
      };
      const entries = eachDay(toDay(startDate), toDay(endDate)).map((date) => ({
        ...details,
        date: isoDay(date),
      }));
      return change(repository, async (repo) => {
        const problems = await entryProblems(repo, entries);
        const uncovered = problems.find(({ year }) => !year);
        if (uncovered) throw invalid(uncovered.message!);
        const taken = problems.flatMap(({ clash }) =>
          clash ? [`${isoDay(clash.date)} ${describe(clash)}`] : [],
        );
        if (taken.length > 0) {
          const more = taken.length - MAX_LISTED_DATES;
          throw conflict(
            `Nothing was saved. These dates already have an entry: ${taken.slice(0, MAX_LISTED_DATES).join('; ')}${more > 0 ? `; and ${more} more` : ''}. Edit or remove them first.`,
          );
        }
        const ids = await saveEntries(
          repo,
          entries.map((entry, index) => ({
            entry,
            year: problems[index]!.year!,
          })),
          access,
        );
        await repo.audit({
          ...actor(access, ip),
          action: 'calendar_period.create',
          resource: 'calendar_day',
          resourceId: ids[0]!,
          after: { startDate, endDate, ...details },
        });
        await repo.recountLeave(
          entries.map(({ date }) => toDay(date)),
          actor(access, ip),
        );
        return { count: ids.length };
      });
    },

    importHolidays(
      access: Access,
      rawInput: BulkHolidaysInput,
      ip?: string,
    ): Promise<HolidayImportResult> {
      const { dryRun, dayType, rows } = parse(bulkHolidaysSchema, rawInput);
      return change(repository, async (repo) => {
        const checked = rows.map((row, index) => {
          const parsed = holidayRowSchema.safeParse(row);
          const repeated = rows.findIndex(({ date }) => date === row.date);
          return {
            ...row,
            error: !parsed.success
              ? parsed.error.issues[0]!.message
              : repeated < index
                ? `This date is already on line ${repeated + 1}.`
                : null,
          };
        });
        const entries = checked
          .filter(({ error }) => !error)
          .map(({ date, name }) => ({
            date,
            dayType,
            title: name,
            description: null,
            isWorkingDay: workingFlag(dayType),
            semesterId: null,
            departmentId: null,
            appliesToEmployeeType: 'ALL',
            source: 'MANUAL',
          }));
        const problems = entries.length
          ? await entryProblems(repo, entries)
          : [];
        const found = new Map(
          entries.map(({ date }, index) => [date, problems[index]!.message]),
        );
        const results = checked.map(({ date, name, error }) => ({
          date,
          name,
          error: error ?? found.get(date) ?? null,
        }));
        if (dryRun || results.some(({ error }) => error)) {
          return { dryRun, savedCount: 0, results };
        }
        const ids = await saveEntries(
          repo,
          entries.map((entry, index) => ({
            entry,
            year: problems[index]!.year!,
          })),
          access,
        );
        await repo.audit({
          ...actor(access, ip),
          action: 'calendar_day.import',
          resource: 'calendar_day',
          resourceId: 'bulk',
          after: { dayType, rows },
        });
        await repo.recountLeave(
          entries.map(({ date }) => toDay(date)),
          actor(access, ip),
        );
        return { dryRun, savedCount: ids.length, results };
      });
    },

    updateCalendarDay(
      access: Access,
      id: string,
      rawInput: UpdateCalendarDayInput,
      ip?: string,
    ): Promise<CalendarDayRecord> {
      const input = parse(updateCalendarDaySchema, rawInput);
      return change(repository, async (repo) => {
        const before = await repo.findCalendarDayById(id);
        if (!before) throw missing('Calendar entry');
        const dayType = input.dayType ?? before.dayType;
        const pick = <T>(value: T | undefined, current: T) =>
          value === undefined ? current : value;
        const entry: NewEntry = {
          date: input.date ?? isoDay(before.date),
          dayType,
          title: pick(input.title, before.title) || null,
          description: pick(input.description, before.description) || null,
          isWorkingDay: workingFlag(
            dayType,
            input.isWorkingDay ??
              (dayType === before.dayType ? before.isWorkingDay : undefined),
          ),
          semesterId: pick(input.semesterId, before.semesterId),
          departmentId: pick(input.departmentId, before.departmentId),
          appliesToEmployeeType: audienceFor(
            dayType,
            pick(input.appliesToEmployeeType, before.appliesToEmployeeType) ??
              'ALL',
          ),
          source: before.source ?? 'MANUAL',
        };
        const [problem] = await entryProblems(repo, [entry], id);
        if (!problem!.year) throw invalid(problem!.message!);
        if (problem!.message) throw conflict(problem!.message);
        const year = problem!.year;

        const holiday = before.restrictedHoliday;
        if (dayType !== 'RESTRICTED_HOLIDAY') {
          if (holiday) await repo.deleteRestrictedHoliday(holiday.id);
        } else if (holiday) {
          await repo.updateRestrictedHoliday(
            holiday.id,
            restrictedFields(entry, year),
          );
        } else {
          await repo.createRestrictedHolidays([
            { calendarDayId: id, ...restrictedFields(entry, year) },
          ]);
        }
        const link = <T>(value: T | null) =>
          value === null ? { disconnect: true } : { connect: { id: value } };
        const saved = await repo.updateCalendarDay(id, {
          date: toDay(entry.date),
          academicYear: { connect: { id: year.id } },
          dayType,
          title: entry.title,
          description: entry.description,
          isWorkingDay: entry.isWorkingDay,
          appliesToEmployeeType: entry.appliesToEmployeeType,
          ...(entry.semesterId !== before.semesterId
            ? { semester: link(entry.semesterId) }
            : {}),
          ...(entry.departmentId !== before.departmentId
            ? { department: link(entry.departmentId) }
            : {}),
        });
        await repo.audit({
          ...actor(access, ip),
          action: 'calendar_day.update',
          resource: 'calendar_day',
          resourceId: id,
          before,
          after: saved,
        });
        // A new title or description changes nobody's leave.
        const isMoved =
          entry.date !== isoDay(before.date) ||
          entry.dayType !== before.dayType ||
          entry.isWorkingDay !== before.isWorkingDay ||
          entry.departmentId !== before.departmentId ||
          entry.appliesToEmployeeType !== before.appliesToEmployeeType;
        if (isMoved) {
          await repo.recountLeave(
            [before.date, toDay(entry.date)],
            actor(access, ip),
          );
        }
        return saved;
      });
    },

    deleteCalendarDay(
      access: Access,
      id: string,
      ip?: string,
    ): Promise<CalendarDayRecord> {
      return change(repository, async (repo) => {
        const before = await repo.findCalendarDayById(id);
        if (!before) throw missing('Calendar entry');
        await repo.deleteCalendarDays([id]);
        await repo.audit({
          ...actor(access, ip),
          action: 'calendar_day.delete',
          resource: 'calendar_day',
          resourceId: id,
          before,
        });
        await repo.recountLeave([before.date], actor(access, ip));
        return before;
      });
    },

    deleteCalendarPeriod(
      access: Access,
      id: string,
      ip?: string,
    ): Promise<CalendarPeriod> {
      return change(repository, async (repo) => {
        const before = await repo.findCalendarDayById(id);
        if (!before) throw missing('Calendar entry');
        const { ids, period } = await periodAround(repo, before);
        await repo.deleteCalendarDays(ids);
        await repo.audit({
          ...actor(access, ip),
          action: 'calendar_period.delete',
          resource: 'calendar_day',
          resourceId: id,
          before: { ...before, ...period },
        });
        await repo.recountLeave(
          eachDay(toDay(period.startDate), toDay(period.endDate)),
          actor(access, ip),
        );
        return period;
      });
    },

    createRestrictedHoliday(
      access: Access,
      rawInput: CreateRestrictedHolidayInput,
      ip?: string,
    ): Promise<RestrictedHolidayRecord> {
      const input = parse(createRestrictedHolidaySchema, rawInput);
      const id = randomUUID();
      return change(repository, async (repo) => {
        const year = await restrictedHolidayYear(repo, input.date, input.name);
        await repo.createRestrictedHolidays([
          {
            id,
            name: input.name,
            date: toDay(input.date),
            annualYear: year.name,
            eligibleEmployeeTypes: input.eligibleEmployeeTypes,
            description: input.description || null,
            active: input.active,
          },
        ]);
        const saved = (await repo.findRestrictedHolidayById(id))!;
        await repo.audit({
          ...actor(access, ip),
          action: 'restricted_holiday.create',
          resource: 'restricted_holiday',
          resourceId: id,
          after: saved,
        });
        return saved;
      });
    },

    updateRestrictedHoliday(
      access: Access,
      id: string,
      rawInput: UpdateRestrictedHolidayInput,
      ip?: string,
    ): Promise<RestrictedHolidayRecord> {
      const input = parse(updateRestrictedHolidaySchema, rawInput);
      return change(repository, async (repo) => {
        const before = await repo.findRestrictedHolidayById(id);
        if (!before) throw missing('Restricted holiday');
        const name = input.name ?? before.name;
        const date = input.date ?? isoDay(before.date);
        const year = await restrictedHolidayYear(repo, date, name, id);

        const day =
          before.calendarDayId &&
          (await repo.findCalendarDayById(before.calendarDayId));
        if (day) {
          const entry = {
            ...day,
            date,
            title: name,
            source: day.source ?? 'MANUAL',
            appliesToEmployeeType:
              input.eligibleEmployeeTypes ??
              before.eligibleEmployeeTypes ??
              'ALL',
          };
          const [problem] = await entryProblems(repo, [entry], day.id);
          if (problem!.message) throw conflict(problem!.message);
          await repo.updateCalendarDay(day.id, {
            title: name,
            date: toDay(date),
            academicYear: { connect: { id: year.id } },
            appliesToEmployeeType: entry.appliesToEmployeeType,
            description:
              input.description === undefined
                ? undefined
                : input.description || null,
          });
        }
        const data: Prisma.RestrictedHolidayUpdateInput = {
          name,
          date: toDay(date),
          annualYear: year.name,
          eligibleEmployeeTypes: input.eligibleEmployeeTypes,
          description:
            input.description === undefined
              ? undefined
              : input.description || null,
          active: input.active,
        };
        const saved = await repo.updateRestrictedHoliday(id, data);
        await repo.audit({
          ...actor(access, ip),
          action: 'restricted_holiday.update',
          resource: 'restricted_holiday',
          resourceId: id,
          before,
          after: saved,
        });
        return saved;
      });
    },

    updateWeeklyWorkingPatterns(
      access: Access,
      rawInput: UpdateWeeklyPatternInput,
      ip?: string,
    ): Promise<WeeklyWorkingPatternRecord[]> {
      const { patterns } = parse(updateWeeklyPatternSchema, rawInput);
      return change(repository, async (repo) => {
        const before = await repo.getWeeklyWorkingPatterns();
        const saved: WeeklyWorkingPatternRecord[] = [];
        for (const { dayOfWeek, ...pattern } of patterns) {
          saved.push(await repo.upsertWeeklyWorkingPattern(dayOfWeek, pattern));
        }
        await repo.audit({
          ...actor(access, ip),
          action: 'weekly_pattern.update',
          resource: 'weekly_pattern',
          resourceId: 'week',
          before,
          after: saved,
        });
        return saved;
      });
    },
  };
}

/** The academic year a restricted holiday belongs to; refuses a repeat. */
async function restrictedHolidayYear(
  repository: AcademicCalendarRepository,
  date: string,
  name: string,
  exceptId?: string,
) {
  const day = toDay(date);
  const year = yearFor(await repository.findAcademicYears(), day);
  if (!year) throw invalid(noYear(date));
  const same = (
    await repository.findRestrictedHolidays({ startDate: day, endDate: day })
  ).some((holiday) => holiday.id !== exceptId && sameName(holiday.name, name));
  if (same)
    throw conflict(`${name} is already a restricted holiday on ${date}.`);
  return year;
}
