import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { AcademicCalendarService } from '../academic-calendar/academic-calendar.service.js';
import { entrySelect } from '../timetable/timetable.repository.js';
import { inHalf, isoDate, overlaps, weekdayOf } from './substitution.rules.js';

type Db = PrismaClient | Prisma.TransactionClient;

const person = {
  select: { id: true, employeeCode: true, firstName: true, lastName: true },
} as const;

export const swapPartiesSelect = {
  id: true,
  requesterDate: true,
  peerDate: true,
  updatedAt: true,
  hodReviewedAt: true,
  requesterEmployee: person,
  peerEmployee: person,
  requesterEntry: { select: entrySelect },
  peerEntry: { select: entrySelect },
} satisfies Prisma.ClassSwapRequestSelect;
export type SwapParties = Prisma.ClassSwapRequestGetPayload<{
  select: typeof swapPartiesSelect;
}>;

/** The two classes of a swap: who gives each one, and who takes it. */
const movesOf = (swap: SwapParties) => [
  {
    swapId: swap.id,
    date: swap.requesterDate,
    entry: swap.requesterEntry,
    from: swap.requesterEmployee,
    to: swap.peerEmployee,
    approvedAt: swap.hodReviewedAt ?? swap.updatedAt,
  },
  {
    swapId: swap.id,
    date: swap.peerDate,
    entry: swap.peerEntry,
    from: swap.peerEmployee,
    to: swap.requesterEmployee,
    approvedAt: swap.hodReviewedAt ?? swap.updatedAt,
  },
];
export type SwappedClass = ReturnType<typeof movesOf>[number];

/** Classes that change hands between two dates through an approved swap. */
export async function swappedClasses(
  db: Db,
  from: Date,
  to: Date,
): Promise<SwappedClass[]> {
  const between = { gte: from, lte: to };
  const swaps = await db.classSwapRequest.findMany({
    where: {
      status: 'APPROVED',
      OR: [{ requesterDate: between }, { peerDate: between }],
    },
    select: swapPartiesSelect,
  });
  return swaps
    .flatMap(movesOf)
    .filter(({ date }) => date >= from && date <= to);
}

const refuse = (message: string) =>
  new HttpError(409, 'SWAP_NOT_POSSIBLE', message);

/** Refuses days that have passed or are not working days. Reads the calendar. */
export async function assertSwapDates(
  dates: Date[],
  departmentId: number,
  calendar: AcademicCalendarService,
) {
  for (const date of dates) {
    if (date < campusDay()) {
      throw refuse(`${isoDate(date)} has already passed.`);
    }
    // Only teachers have classes.
    if (
      !(await calendar.isWorkingDay(date, {
        departmentId,
        employeeType: 'TEACHING',
      }))
    ) {
      throw refuse(`${isoDate(date)} is not a working day.`);
    }
  }
}

/**
 * Refuses a swap that cannot be carried out: a class that already changes
 * hands or has cover that day, or a teacher who is away or teaching in the
 * periods they would take. Being away on the day given away is the usual
 * reason to swap, so it is allowed. Run in the transaction that saves the swap.
 */
export async function assertSwapFree(
  tx: Prisma.TransactionClient,
  swap: Omit<SwapParties, 'updatedAt' | 'hodReviewedAt'>,
  /** Proposing also respects swaps still waiting; approving only saved ones. */
  against: ('PENDING_PEER' | 'PENDING_HOD' | 'APPROVED')[],
) {
  const moves = movesOf({
    ...swap,
    updatedAt: new Date(),
    hodReviewedAt: null,
  });
  // One swap or assignment at a time per class and per person, so two cannot
  // both pass. Classes first, as when cover is assigned, to avoid a deadlock.
  for (const id of [swap.requesterEntry.id, swap.peerEntry.id].sort()) {
    await tx.$queryRaw`SELECT id FROM timetable_entries WHERE id = ${id}::uuid FOR UPDATE`;
  }
  for (const id of [swap.requesterEmployee.id, swap.peerEmployee.id].sort()) {
    await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id}::uuid FOR UPDATE`;
  }
  const periodStarts = new Map(
    (await tx.period.findMany()).map((row) => [row.number, row.startTime]),
  );
  for (const { date, entry, from, to } of moves) {
    const day = isoDate(date);
    // The timetable may have changed since the swap was proposed.
    if (entry.day !== weekdayOf(date) || entry.facultyId !== from.id) {
      throw refuse(
        `${from.firstName} ${from.lastName} no longer has ${entry.subject.name} on ${day}.`,
      );
    }
    const name = `${to.firstName} ${to.lastName}`;
    const other = await tx.classSwapRequest.findFirst({
      where: {
        id: { not: swap.id },
        status: { in: against },
        OR: [
          { requesterEntryId: entry.id, requesterDate: date },
          { peerEntryId: entry.id, peerDate: date },
        ],
      },
      select: { id: true },
    });
    const cover = await tx.substitution.findFirst({
      where: { timetableEntryId: entry.id, date },
      select: { id: true },
    });
    if (other || cover) {
      throw refuse(
        `${entry.subject.name} on ${day} already has a swap or cover.`,
      );
    }

    const onDates = {
      employeeId: to.id,
      status: 'APPROVED',
      startDate: { lte: date },
      endDate: { gte: date },
    } as const;
    const leaves = await tx.leaveRequest.findMany({
      where: onDates,
      select: { halfDay: true },
    });
    const away =
      leaves.some(({ halfDay }) => inHalf(halfDay, entry, periodStarts)) ||
      (await tx.onDutyRequest.findFirst({
        where: onDates,
        select: { id: true },
      }));
    if (away) throw refuse(`${name} is on leave or official duty on ${day}.`);

    const swapped = (await swappedClasses(tx, date, date)).filter(
      ({ swapId }) => swapId !== swap.id,
    );
    // Classes given away that day, by this swap or an approved one.
    const given = new Set(
      [...swapped, ...moves]
        .filter((move) => move.from.id === to.id && isoDate(move.date) === day)
        .map((move) => move.entry.id),
    );
    const own = await tx.timetableEntry.findMany({
      where: { facultyId: to.id, day: entry.day },
      select: { id: true, startPeriod: true, endPeriod: true },
    });
    const covering = await tx.substitution.findMany({
      where: { substituteId: to.id, date },
      select: {
        timetableEntry: { select: { startPeriod: true, endPeriod: true } },
      },
    });
    const teaching = [
      ...own.filter(({ id }) => !given.has(id)),
      ...covering.map(({ timetableEntry }) => timetableEntry),
      ...swapped
        .filter((move) => move.to.id === to.id)
        .map((move) => move.entry),
    ];
    if (teaching.some((slot) => overlaps(slot, entry))) {
      throw refuse(`${name} already has a class at that time on ${day}.`);
    }
  }
}
