import { campusDay } from '../../common/campus-time.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { AttendanceStatus } from '../../generated/prisma/enums.js';
import { createAcademicCalendarRepository } from '../academic-calendar/academic-calendar.repository.js';
import { createAcademicCalendarService } from '../academic-calendar/academic-calendar.service.js';

/** A day's status: a stored one, or "not punched yet" for today. */
export type DayStatus = AttendanceStatus | 'NOT_PUNCHED';

/** What decides which days a person is expected to work. */
export interface CalendarPerson {
  departmentId: number;
  designation: { category: string };
}

export interface ExpectedPerson extends CalendarPerson {
  id: string;
  joiningDate: Date;
}

export interface MissingDay {
  employeeId: string;
  date: Date;
  status: DayStatus;
}

// Leave types that are official work, so the day counts as attended.
const DUTY_LEAVE_CODES = new Set(['OOD', 'ODE']);

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const dayKey = (employeeId: string, date: Date) =>
  `${employeeId}:${isoDay(date)}`;
const calendarKey = (person: CalendarPerson) =>
  `${person.departmentId}:${person.designation.category}`;

/**
 * Makes other changes to these people's attendance wait for this transaction.
 * Take it before reading a day that decides what is written. Locks are per
 * person, not per day, so a large upload needs few; the fixed order prevents
 * two uploads from waiting for each other.
 */
export async function lockAttendance(
  tx: Prisma.TransactionClient,
  employeeIds: string[],
) {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended('attendance:' || id, 0))
    FROM (
      SELECT DISTINCT unnest(${employeeIds}::text[]) AS id ORDER BY id
    ) AS people`;
}

/**
 * The academic calendar for dates between `from` and `to`. It is read once,
 * however many departments and ranges are asked for.
 */
export async function loadCalendar(prisma: PrismaClient, from: Date, to: Date) {
  const repository = createAcademicCalendarRepository(prisma);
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

/** The working dates between two dates for each person, by the calendar. */
export async function loadWorkingDates(
  prisma: PrismaClient,
  from: Date,
  to: Date,
  people: CalendarPerson[],
): Promise<(person: CalendarPerson) => Date[]> {
  const calendar = await loadCalendar(prisma, from, to);
  const byGroup = new Map<string, Date[]>();
  for (const person of people) {
    const key = calendarKey(person);
    if (byGroup.has(key)) continue;
    byGroup.set(
      key,
      await calendar.getWorkingDatesBetween(from, to, {
        departmentId: person.departmentId,
        employeeType: person.designation.category,
      }),
    );
  }
  return (person) => byGroup.get(calendarKey(person)) ?? [];
}

/**
 * What a working day with no punch is, from the approved leave on it. Half-day
 * leave leaves the other half to be worked: once the day is over, leave with
 * nothing worked is absent, as it earns no attendance, and duty is a half day.
 */
function missingStatus(
  leaves: { halfDay: string | null; leaveType: { code: string } }[],
  isToday: boolean,
): DayStatus {
  const isDuty = (leave: (typeof leaves)[number]) =>
    DUTY_LEAVE_CODES.has(leave.leaveType.code);
  const full = leaves.find((leave) => !leave.halfDay);
  if (full) return isDuty(full) ? 'ON_DUTY' : 'ON_LEAVE';
  const duties = leaves.filter(isDuty).length;
  if (new Set(leaves.map((leave) => leave.halfDay)).size === 2)
    return duties === 2 ? 'ON_DUTY' : duties ? 'HALF_DAY' : 'ON_LEAVE';
  if (isToday) return 'NOT_PUNCHED';
  return duties ? 'HALF_DAY' : 'ABSENT';
}

/**
 * Working days with no attendance row, up to today: approved leave, else
 * absent, or "not punched yet" today. Worked out on reading, never stored.
 * Nothing before a person joined or before the attendance start date, and
 * nothing at all until HR sets that date.
 */
export async function findMissingDays(
  prisma: PrismaClient,
  params: {
    from: Date;
    to: Date;
    people: ExpectedPerson[];
    recorded: { employeeId: string; date: Date }[];
    today?: Date;
  },
): Promise<MissingDay[]> {
  const today = params.today ?? campusDay();
  const to = params.to < today ? params.to : today;
  if (params.from > to || params.people.length === 0) return [];

  const settings = await prisma.attendanceSettings.findFirst({
    select: { attendanceStartDate: true },
  });
  const start = settings?.attendanceStartDate;
  if (!start) return [];
  const from = start > params.from ? start : params.from;
  if (from > to) return [];

  const [workingDates, leaves] = await Promise.all([
    loadWorkingDates(prisma, from, to, params.people),
    prisma.leaveRequest.findMany({
      where: {
        status: 'APPROVED',
        startDate: { lte: to },
        endDate: { gte: from },
        employeeId: { in: params.people.map((person) => person.id) },
      },
      select: {
        employeeId: true,
        startDate: true,
        endDate: true,
        halfDay: true,
        leaveType: { select: { code: true } },
      },
    }),
  ]);
  const recorded = new Set(
    params.recorded.map((row) => dayKey(row.employeeId, row.date)),
  );
  const leavesOf = new Map<string, typeof leaves>();
  for (const leave of leaves)
    leavesOf.set(leave.employeeId, [
      ...(leavesOf.get(leave.employeeId) ?? []),
      leave,
    ]);

  return params.people.flatMap((person) =>
    workingDates(person)
      .filter(
        (date) =>
          date >= person.joiningDate && !recorded.has(dayKey(person.id, date)),
      )
      .map((date) => {
        const status = missingStatus(
          (leavesOf.get(person.id) ?? []).filter(
            (leave) => leave.startDate <= date && leave.endDate >= date,
          ),
          date.getTime() === today.getTime(),
        );
        return { employeeId: person.id, date, status };
      }),
  );
}

/**
 * Days per status, and the attendance rate. A half day counts as half, on
 * duty counts as attended, and "not punched yet" is left out until it is known.
 */
export function countDays(days: { status: DayStatus }[]) {
  const counts = {
    present: 0,
    late: 0,
    halfDay: 0,
    onDuty: 0,
    absent: 0,
    onLeave: 0,
    notPunched: 0,
  };
  const field = {
    PRESENT: 'present',
    LATE: 'late',
    HALF_DAY: 'halfDay',
    ON_DUTY: 'onDuty',
    ABSENT: 'absent',
    ON_LEAVE: 'onLeave',
    NOT_PUNCHED: 'notPunched',
  } as const satisfies Record<DayStatus, keyof typeof counts>;
  for (const { status } of days) counts[field[status]]++;
  const total = days.length - counts.notPunched;
  const attended =
    counts.present + counts.late + counts.onDuty + counts.halfDay * 0.5;
  return {
    ...counts,
    total,
    rate: total ? Math.round((attended / total) * 1000) / 10 : 0,
  };
}
