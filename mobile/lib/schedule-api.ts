import { z } from 'zod';
import { apiFetch, type AuthUser } from './session';
import { campusClock, getHomeSchedule, homeUnavailable } from './home-api';
import {
  entrySchema,
  type PeriodDto,
  type TimetableEntryDto,
  type DayOfWeek,
} from './timetable-api';

const dateSchema = z.iso.date();
const personSchema = z.object({
  id: z.uuid(),
  employeeCode: z.string(),
  name: z.string(),
});
const dutySchema = z.object({
  id: z.uuid(),
  kind: z.literal('SUBSTITUTE'),
  date: dateSchema,
  substitute: personSchema,
  coveringFor: personSchema,
  note: z.string().nullable(),
  assignedAt: z.iso.datetime({ offset: true }),
  entry: entrySchema,
  /** Taken in an approved class swap, not assigned as cover. */
  swap: z.boolean().optional(),
});
export type DatedDuty = z.infer<typeof dutySchema>;
const givenSchema = z.object({ entryId: z.string(), date: dateSchema });
/** An own class that a colleague takes on one date in an approved swap. */
export type GivenClass = z.infer<typeof givenSchema>;
export function dayForDate(date: string): DayOfWeek | null {
  dateSchema.parse(date);
  const index = new Date(`${date}T12:00:00Z`).getUTCDay();
  return ([null, 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const)[index];
}
export function weekDates(date: string, offset = 0) {
  dateSchema.parse(date);
  const start = new Date(`${date}T12:00:00Z`);
  start.setUTCDate(
    start.getUTCDate() - ((start.getUTCDay() + 6) % 7) + offset * 7,
  );
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start);
    day.setUTCDate(day.getUTCDate() + index);
    return day.toISOString().slice(0, 10);
  });
}
export async function getOwnSchedule(
  user: AuthUser | null,
  token: string | null,
  date: string,
) {
  return getHomeSchedule(user, token, dayForDate(date));
}
export async function getDatedDuties(
  user: AuthUser | null,
  token: string | null,
) {
  const reason = homeUnavailable(user, token, 'substitution.read');
  if (reason) throw new Error(reason);
  const response = await apiFetch('/substitution/mine');
  const { data } = z
    .object({ data: z.array(dutySchema) })
    .parse(await response.json());
  if (data.some((duty) => duty.substitute.id !== user!.employeeId))
    throw new Error('Duties do not belong to your employee record.');
  return data;
}
export async function getGivenClasses(
  user: AuthUser | null,
  token: string | null,
) {
  const reason = homeUnavailable(user, token, 'substitution.read');
  if (reason) throw new Error(reason);
  const response = await apiFetch('/substitution/mine/given');
  return z.object({ data: z.array(givenSchema) }).parse(await response.json())
    .data;
}
export function mergeDatedDuties(
  entries: TimetableEntryDto[],
  duties: DatedDuty[],
  date: string,
  periods: PeriodDto[],
  given: GivenClass[] = [],
): TimetableEntryDto[] {
  const day = dayForDate(date);
  const dated = [
    ...new Map(
      duties
        .filter((duty) => duty.date === date)
        .map((duty) => [duty.id, duty]),
    ).values(),
  ];
  if (
    dated.some(
      (duty) =>
        !periods.some((p) => p.number === duty.entry.startPeriod) ||
        !periods.some((p) => p.number === duty.entry.endPeriod),
    )
  )
    throw new Error(
      'Duty period timings are missing. Refresh or contact your HOD.',
    );
  return [
    ...entries.filter(
      (entry) =>
        entry.day === day &&
        !given.some((row) => row.entryId === entry.id && row.date === date),
    ),
    ...dated.map((duty) => ({
      ...duty.entry,
      id: `duty-${duty.id}`,
      dutyDate: duty.date,
      isSubstitute: true,
      isSwap: duty.swap,
      substituteNote: `${
        // The class was moved to another day after this duty was given.
        duty.entry.day === day
          ? ''
          : 'The timetable for this class has changed. Check the day and time with your HOD. '
      }${
        duty.swap
          ? `Swapped with ${duty.coveringFor.name}`
          : `Covering ${duty.coveringFor.name}${duty.note ? ` · ${duty.note}` : ''}`
      }`,
    })),
  ].sort((a, b) => a.startPeriod - b.startPeriod || a.id.localeCompare(b.id));
}
export function classStatus(
  date: string,
  start: number,
  end: number,
  now = campusClock(),
): string | null {
  if (date !== now.date) return null;
  return now.minutes >= end
    ? 'Completed'
    : now.minutes >= start
      ? 'In progress'
      : 'Upcoming';
}
