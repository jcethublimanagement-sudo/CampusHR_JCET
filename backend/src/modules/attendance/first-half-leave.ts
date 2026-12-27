import type { PrismaClient } from '../../generated/prisma/client.js';
import { dayKey, type StoredDay } from './attendance.repository.js';

/** Which of these days (by `dayKey`) have approved leave in the first half. */
export type FirstHalfLeaveLookup = (
  days: Pick<StoredDay, 'employeeId' | 'date'>[],
) => Promise<ReadonlySet<string>>;

/** One query, however many days are asked for. */
export const createFirstHalfLeaveLookup =
  (prisma: PrismaClient): FirstHalfLeaveLookup =>
  async (days) => {
    if (days.length === 0) return new Set();
    const leaves = await prisma.leaveRequest.findMany({
      where: {
        status: 'APPROVED',
        halfDay: 'FIRST',
        employeeId: { in: [...new Set(days.map((day) => day.employeeId))] },
        // A half day is always on one date.
        startDate: {
          in: [...new Set(days.map((day) => day.date.getTime()))].map(
            (time) => new Date(time),
          ),
        },
      },
      select: { employeeId: true, startDate: true },
    });
    return new Set(
      leaves.map(({ employeeId, startDate }) =>
        dayKey({ employeeId, date: startDate }),
      ),
    );
  };
