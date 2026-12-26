// Calendar rules that need no database (features/ACADEMIC_CALENDAR.md).
import type { CalendarDayType } from './academic-calendar.schema.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const isoDay = (date: Date) => date.toISOString().slice(0, 10);
export const toDay = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
export const addDays = (date: Date, days: number) =>
  new Date(date.getTime() + days * DAY_MS);

/** Every date from `start` to `end`, both included. */
export const eachDay = (start: Date, end: Date) =>
  Array.from(
    { length: Math.floor((end.getTime() - start.getTime()) / DAY_MS) + 1 },
    (_, index) => addDays(start, index),
  );

export interface Audience {
  departmentId: number | null;
  appliesToEmployeeType: string | null;
}
interface Entry extends Audience {
  dayType: CalendarDayType;
  isWorkingDay: boolean;
}
interface Context {
  departmentId?: number | null;
  employeeType?: string | null;
}

const ALWAYS_OFF = new Set<CalendarDayType>(['PUBLIC_HOLIDAY', 'WEEKLY_OFF']);
/** Types that last many days, so holidays can fall inside them. */
const PERIODS = new Set<CalendarDayType>([
  'VACATION',
  'EXAMINATION',
  'ACADEMIC_EVENT',
]);
const FIXED_DAYS = new Set<CalendarDayType>([
  'PUBLIC_HOLIDAY',
  'WEEKLY_OFF',
  'SPECIAL_WORKING_DAY',
  'RESTRICTED_HOLIDAY',
]);

/** The working flag to save: some types decide it, others only default it. */
export function workingFlag(dayType: CalendarDayType, requested?: boolean) {
  if (ALWAYS_OFF.has(dayType)) return false;
  // Only people who take a restricted holiday are away.
  if (dayType === 'SPECIAL_WORKING_DAY' || dayType === 'RESTRICTED_HOLIDAY')
    return true;
  return requested ?? dayType !== 'VACATION';
}

const audienceOf = (entry: Audience) =>
  (entry.appliesToEmployeeType ?? 'ALL').toUpperCase();

const appliesTo = (entry: Audience, { departmentId, employeeType }: Context) =>
  (!employeeType ||
    audienceOf(entry) === 'ALL' ||
    audienceOf(entry) === employeeType.toUpperCase()) &&
  (!departmentId ||
    entry.departmentId === null ||
    entry.departmentId === departmentId);

/** Whether two entries on one date contradict each other. */
export function clashes(
  a: Audience & { dayType: CalendarDayType },
  b: Audience & { dayType: CalendarDayType },
) {
  const samePeople =
    a.departmentId === b.departmentId &&
    (audienceOf(a) === 'ALL' ||
      audienceOf(b) === 'ALL' ||
      audienceOf(a) === audienceOf(b));
  const holidayInsidePeriod =
    (PERIODS.has(a.dayType) && FIXED_DAYS.has(b.dayType)) ||
    (PERIODS.has(b.dayType) && FIXED_DAYS.has(a.dayType));
  return samePeople && !holidayInsidePeriod;
}

/** What one date is for the people in `context`. */
export function resolveDay<T extends Entry>(
  entries: T[],
  weekdayWorks: boolean,
  context: Context = {},
) {
  const applicable = entries.filter((entry) => appliesTo(entry, context));
  // A holiday decides over the period around it, then the department's own
  // entry over the college-wide one.
  const typeRank = ({ dayType }: T) =>
    dayType === 'RESTRICTED_HOLIDAY' ? 2 : PERIODS.has(dayType) ? 1 : 0;
  const departmentRank = ({ departmentId }: T) =>
    departmentId === null ? 1 : departmentId === context.departmentId ? 0 : 2;
  const entry =
    [...applicable].sort(
      (a, b) =>
        typeRank(a) - typeRank(b) || departmentRank(a) - departmentRank(b),
    )[0] ?? null;
  const isWorkingDay = entry ? worksOn(entry, weekdayWorks) : weekdayWorks;
  return {
    entry,
    isWorkingDay,
    /** Inside a vacation, on a day that would otherwise be worked. */
    isVacationDay:
      applicable.some(({ dayType }) => dayType === 'VACATION') &&
      (entry?.dayType === 'SPECIAL_WORKING_DAY' ||
        (weekdayWorks && !(entry && ALWAYS_OFF.has(entry.dayType)))),
  };
}

/** Whether an entry's date is worked; a weekly off stays off inside a period. */
export function worksOn(
  { dayType, isWorkingDay }: Pick<Entry, 'dayType' | 'isWorkingDay'>,
  weekdayWorks: boolean,
) {
  if (dayType === 'SPECIAL_WORKING_DAY') return true;
  return weekdayWorks && workingFlag(dayType, isWorkingDay);
}

type PeriodEntry = Audience & {
  id: string;
  date: Date;
  dayType: CalendarDayType;
  title: string | null;
};
const periodKey = (entry: PeriodEntry) =>
  JSON.stringify([
    entry.dayType,
    entry.title,
    entry.departmentId,
    audienceOf(entry),
  ]);

/**
 * Joins entries on consecutive dates with the same type, title and audience.
 * `splitYears` starts a new period on 1 January, as leave requests must.
 */
export function groupPeriods<T extends PeriodEntry>(
  entries: T[],
  { splitYears = false } = {},
) {
  const periods: { key: string; entries: T[] }[] = [];
  const latest = new Map<string, { key: string; entries: T[] }>();
  for (const entry of [...entries].sort(
    (a, b) => a.date.getTime() - b.date.getTime(),
  )) {
    const key = periodKey(entry);
    const open = latest.get(key);
    const last = open?.entries.at(-1);
    const continues =
      last &&
      entry.date.getTime() - last.date.getTime() <= DAY_MS &&
      !(
        splitYears && entry.date.getUTCFullYear() !== last.date.getUTCFullYear()
      );
    if (continues) {
      open!.entries.push(entry);
    } else {
      const period = { key, entries: [entry] };
      periods.push(period);
      latest.set(key, period);
    }
  }
  return periods.map(({ entries }) => ({
    entries,
    title: entries[0]!.title,
    startDate: isoDay(entries[0]!.date),
    endDate: isoDay(entries.at(-1)!.date),
  }));
}
