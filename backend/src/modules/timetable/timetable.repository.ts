import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../common/http-error.js';
import { lostCover } from '../substitution/lost-cover.js';
import { weekdayOf } from '../substitution/substitution.rules.js';
import type { Slot } from './timetable.clash.js';
import type {
  EntryInput,
  RoomInput,
  SubjectInput,
} from './timetable.schema.js';

export const entrySelect = {
  id: true,
  departmentId: true,
  semester: true,
  section: true,
  batch: true,
  facultyId: true,
  roomId: true,
  day: true,
  startPeriod: true,
  endPeriod: true,
  department: { select: { id: true, code: true, name: true } },
  subject: { select: { id: true, code: true, name: true, kind: true } },
  faculty: {
    select: { id: true, employeeCode: true, firstName: true, lastName: true },
  },
  room: { select: { id: true, name: true, kind: true } },
} satisfies Prisma.TimetableEntrySelect;

export type EntryRecord = Prisma.TimetableEntryGetPayload<{
  select: typeof entrySelect;
}>;

export const timetableChanged = () =>
  new HttpError(
    409,
    'TIMETABLE_CHANGED',
    'Someone changed this timetable at the same time. Try again.',
  );

/** Matches the class only while its teacher and department are as we read them. */
const unchanged = ({ id, facultyId, departmentId }: EntryRecord) => ({
  id,
  facultyId,
  departmentId,
});
// Prisma reports P2025 when no row still matches.
const rejectStale = (error: unknown): never => {
  throw (error as { code?: string }).code === 'P2025'
    ? timetableChanged()
    : error;
};

type Audit = Omit<AuditEntry, 'resource' | 'resourceId' | 'before' | 'after'>;

export function createTimetableRepository(prisma: PrismaClient) {
  /** Entries on the same day that share the faculty, room or class. */
  const neighbours = (tx: Prisma.TransactionClient, slot: Slot) =>
    tx.timetableEntry.findMany({
      where: {
        day: slot.day as EntryInput['day'],
        startPeriod: { lte: slot.endPeriod },
        endPeriod: { gte: slot.startPeriod },
        OR: [
          { facultyId: slot.facultyId },
          { roomId: slot.roomId },
          {
            departmentId: slot.departmentId,
            semester: slot.semester,
            section: slot.section,
          },
        ],
      },
      select: entrySelect,
    });

  return {
    periods() {
      return prisma.period.findMany({ orderBy: { number: 'asc' } });
    },

    subjects(where: Prisma.SubjectWhereInput) {
      return prisma.subject.findMany({
        where,
        select: {
          id: true,
          code: true,
          name: true,
          departmentId: true,
          semester: true,
          kind: true,
        },
        orderBy: [{ semester: 'asc' }, { code: 'asc' }],
      });
    },
    findSubject(id: number) {
      return prisma.subject.findUnique({ where: { id } });
    },
    findSubjectByCode(code: string) {
      return prisma.subject.findUnique({ where: { code } });
    },
    createSubject(data: SubjectInput) {
      return prisma.subject.create({ data });
    },

    rooms() {
      return prisma.room.findMany({
        orderBy: [{ kind: 'asc' }, { name: 'asc' }],
      });
    },
    findRoom(id: number) {
      return prisma.room.findUnique({ where: { id } });
    },
    findRoomByName(name: string) {
      return prisma.room.findFirst({
        where: { name: { equals: name, mode: 'insensitive' } },
      });
    },
    createRoom(data: RoomInput) {
      return prisma.room.create({ data });
    },

    findDepartment(id: number) {
      return prisma.department.findUnique({
        where: { id },
        select: { id: true },
      });
    },
    findFaculty(id: string) {
      return prisma.employee.findUnique({
        where: { id },
        select: {
          status: true,
          firstName: true,
          lastName: true,
          designation: { select: { category: true } },
        },
      });
    },

    entries(where: Prisma.TimetableEntryWhereInput) {
      return prisma.timetableEntry.findMany({
        where,
        select: entrySelect,
        orderBy: [{ day: 'asc' }, { startPeriod: 'asc' }, { section: 'asc' }],
      });
    },
    findEntry(id: string) {
      return prisma.timetableEntry.findUnique({
        where: { id },
        select: entrySelect,
      });
    },

    /** The classes a swap can use, without anyone's record details. */
    swapOptions(departmentId: number) {
      return prisma.timetableEntry.findMany({
        where: { departmentId, faculty: { status: 'ACTIVE' } },
        select: {
          id: true,
          day: true,
          startPeriod: true,
          endPeriod: true,
          semester: true,
          section: true,
          subject: { select: { code: true, name: true } },
          faculty: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: [{ day: 'asc' }, { startPeriod: 'asc' }, { section: 'asc' }],
      });
    },

    /** Whether cover or a live swap hangs on the class, on or after `from`. */
    async hasCoverRecords(id: string, from?: Date) {
      const since = from && { gte: from };
      const live = {
        status: { in: ['PENDING_PEER', 'PENDING_HOD', 'APPROVED'] },
      } satisfies Prisma.ClassSwapRequestWhereInput;
      const [covers, swaps] = await prisma.$transaction([
        prisma.substitution.count({
          where: { timetableEntryId: id, date: since },
        }),
        prisma.classSwapRequest.count({
          where: {
            ...live,
            OR: [
              { requesterEntryId: id, requesterDate: since },
              { peerEntryId: id, peerDate: since },
            ],
          },
        }),
      ]);
      return covers + swaps > 0;
    },

    /**
     * What still needs the class where it is, from `from` on: standing cover
     * or an approved swap. Deleting the class deletes the whole swap, so then
     * the day of the other class counts too. Cover that the Substitution page
     * does not list is left out, as nobody could undo it there first.
     */
    async upcomingChange(
      id: string,
      from: Date,
      isRemoval: boolean,
      isWorkingDay: (date: Date, departmentId: number) => Promise<boolean>,
    ) {
      const covers = await prisma.substitution.findMany({
        where: { timetableEntryId: id, date: { gte: from } },
        select: {
          id: true,
          date: true,
          substituteId: true,
          leaveRequest: { select: { employeeId: true, departmentId: true } },
          timetableEntry: {
            select: {
              startPeriod: true,
              endPeriod: true,
              day: true,
              facultyId: true,
            },
          },
        },
        orderBy: { date: 'asc' },
      });
      const lost = await lostCover(prisma, covers);
      const swaps = await prisma.classSwapRequest.findMany({
        where: {
          status: 'APPROVED',
          OR: [{ requesterEntryId: id }, { peerEntryId: id }],
        },
        select: {
          requesterEntryId: true,
          peerEntryId: true,
          requesterDate: true,
          peerDate: true,
          requesterEmployeeId: true,
          peerEmployeeId: true,
        },
      });
      const moves = swaps.flatMap((swap) => [
        {
          entryId: swap.requesterEntryId,
          date: swap.requesterDate,
          to: swap.peerEmployeeId,
        },
        {
          entryId: swap.peerEntryId,
          date: swap.peerDate,
          to: swap.requesterEmployeeId,
        },
      ]);
      for (const {
        id: coverId,
        date,
        leaveRequest,
        timetableEntry,
      } of covers) {
        const { employeeId, departmentId } = leaveRequest;
        const isTheirClass =
          (timetableEntry.facultyId === employeeId &&
            timetableEntry.day === weekdayOf(date)) ||
          moves.some(
            (move) =>
              move.entryId === id &&
              move.to === employeeId &&
              move.date.getTime() === date.getTime(),
          );
        if (
          !lost.has(coverId) &&
          isTheirClass &&
          (await isWorkingDay(date, departmentId))
        )
          return { kind: 'cover' as const, date };
      }
      const last = moves
        .filter(
          ({ entryId, date }) => date >= from && (isRemoval || entryId === id),
        )
        .map(({ date }) => date.getTime())
        .sort((a, b) => b - a)[0];
      return last === undefined
        ? null
        : { kind: 'swap' as const, date: new Date(last) };
    },

    /**
     * Creates or replaces an entry. `assertFree` sees the clashing
     * candidates inside a serializable transaction, so two people cannot
     * book the same slot at once.
     */
    save(
      before: EntryRecord | null,
      data: EntryInput,
      assertFree: (neighbours: EntryRecord[]) => void,
      audit: Audit,
    ) {
      return prisma.$transaction(
        async (tx) => {
          assertFree(await neighbours(tx, { ...data, id: before?.id }));
          const saved = before
            ? await tx.timetableEntry
                .update({ where: unchanged(before), data, select: entrySelect })
                .catch(rejectStale)
            : await tx.timetableEntry.create({ data, select: entrySelect });
          await writeAudit(tx, {
            ...audit,
            resource: 'timetable_entry',
            resourceId: saved.id,
            before: before ?? undefined,
            after: saved,
          });
          return saved;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    },

    remove(before: EntryRecord, audit: Audit) {
      return prisma.$transaction(async (tx) => {
        await tx.timetableEntry
          .delete({ where: unchanged(before) })
          .catch(rejectStale);
        await writeAudit(tx, {
          ...audit,
          resource: 'timetable_entry',
          resourceId: before.id,
          before,
        });
      });
    },
  };
}

export type TimetableRepository = ReturnType<typeof createTimetableRepository>;
