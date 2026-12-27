import { campusDay } from '../../common/campus-time.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { entrySelect } from '../timetable/timetable.repository.js';
import { inHalf } from './substitution.rules.js';

type Db = PrismaClient | Prisma.TransactionClient;

interface Cover {
  id: string;
  date: Date;
  substituteId: string | null;
  timetableEntry: { startPeriod: number; endPeriod: number };
}

const periodStarts = async (db: Db) =>
  new Map(
    (await db.period.findMany()).map((row) => [row.number, row.startTime]),
  );

/**
 * The ids of cover that no longer stands: its substitute has since been
 * approved for leave or On-Duty at the time of the class.
 */
export async function lostCover(db: Db, covers: Cover[]): Promise<Set<string>> {
  const given = covers.filter((cover) => cover.substituteId);
  if (given.length === 0) return new Set();
  const times = given.map(({ date }) => date.getTime());
  const where = {
    employeeId: { in: [...new Set(given.map((row) => row.substituteId!))] },
    status: 'APPROVED' as const,
    startDate: { lte: new Date(Math.max(...times)) },
    endDate: { gte: new Date(Math.min(...times)) },
  };
  const dates = { employeeId: true, startDate: true, endDate: true } as const;
  const leaves = await db.leaveRequest.findMany({
    where,
    select: { ...dates, halfDay: true },
  });
  const duties = await db.onDutyRequest.findMany({ where, select: dates });
  const away = [
    ...leaves,
    ...duties.map((duty) => ({ ...duty, halfDay: null })),
  ];
  if (away.length === 0) return new Set();
  const starts = await periodStarts(db);
  return new Set(
    given
      .filter(({ substituteId, date, timetableEntry }) =>
        away.some(
          (row) =>
            row.employeeId === substituteId &&
            row.startDate <= date &&
            row.endDate >= date &&
            inHalf(row.halfDay, timetableEntry, starts),
        ),
      )
      .map(({ id }) => id),
  );
}

/** Classes from today on that this person covers for others during a leave. */
export async function coverDuring(
  db: Db,
  leave: {
    employeeId: string;
    startDate: Date;
    endDate: Date;
    halfDay: 'FIRST' | 'SECOND' | null;
  },
) {
  const rows = await db.substitution.findMany({
    where: {
      substituteId: leave.employeeId,
      AND: [
        { date: { gte: leave.startDate, lte: leave.endDate } },
        { date: { gte: campusDay() } },
      ],
    },
    select: { date: true, timetableEntry: { select: entrySelect } },
    orderBy: { date: 'asc' },
  });
  if (rows.length === 0) return [];
  const starts = await periodStarts(db);
  return rows
    .filter((row) => inHalf(leave.halfDay, row.timetableEntry, starts))
    .map(({ date, timetableEntry }) => ({ date, entry: timetableEntry }));
}
export type LostClass = Awaited<ReturnType<typeof coverDuring>>[number];
