import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { HttpError } from '../../common/http-error.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { entrySelect } from '../timetable/timetable.repository.js';
import { swappedClasses } from './class-swaps.js';
import { overlaps } from './substitution.rules.js';

export const leaveSelect = {
  id: true,
  employeeId: true,
  startDate: true,
  endDate: true,
  halfDay: true,
  employee: {
    select: { id: true, employeeCode: true, firstName: true, lastName: true },
  },
  department: { select: { id: true, code: true, name: true } },
} satisfies Prisma.LeaveRequestSelect;
export type LeaveRecord = Prisma.LeaveRequestGetPayload<{
  select: typeof leaveSelect;
}>;

const person = {
  select: { id: true, employeeCode: true, firstName: true, lastName: true },
} as const;

export const coverageSelect = {
  id: true,
  leaveRequestId: true,
  timetableEntryId: true,
  date: true,
  kind: true,
  note: true,
  createdAt: true,
  substitute: person,
} satisfies Prisma.SubstitutionSelect;
export type CoverageRecord = Prisma.SubstitutionGetPayload<{
  select: typeof coverageSelect;
}>;

/** Teaching staff with what ranking needs: classes, band, experience. */
const staffSelect = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  experienceYears: true,
  department: { select: { id: true, code: true } },
  designation: {
    select: {
      name: true,
      workload: { select: { minHours: true, maxHours: true } },
    },
  },
  timetable: {
    select: {
      id: true,
      subjectId: true,
      departmentId: true,
      day: true,
      startPeriod: true,
      endPeriod: true,
      subject: { select: { kind: true } },
    },
  },
} satisfies Prisma.EmployeeSelect;
export type StaffRecord = Prisma.EmployeeGetPayload<{
  select: typeof staffSelect;
}>;

type Audit = Omit<AuditEntry, 'resource' | 'resourceId' | 'before' | 'after'>;

export function createSubstitutionRepository(prisma: PrismaClient) {
  return {
    async periodStarts() {
      const periods = await prisma.period.findMany();
      return new Map(
        periods.map((period) => [period.number, period.startTime]),
      );
    },
    approvedLeave(where: Prisma.LeaveRequestWhereInput) {
      return prisma.leaveRequest.findMany({
        where: {
          AND: [
            where,
            { status: 'APPROVED' },
            { employee: { designation: { category: 'TEACHING' } } },
          ],
        },
        select: leaveSelect,
        orderBy: { startDate: 'asc' },
        // ponytail: newest 300; page when a college has more current leave.
        take: 300,
      });
    },
    findApprovedLeave(id: string) {
      return prisma.leaveRequest.findFirst({
        where: {
          id,
          status: 'APPROVED',
          employee: { designation: { category: 'TEACHING' } },
        },
        select: leaveSelect,
      });
    },
    /** Classes taught by these faculty members. */
    classesOf(facultyIds: string[]) {
      return prisma.timetableEntry.findMany({
        where: { facultyId: { in: facultyIds } },
        select: entrySelect,
        orderBy: [{ startPeriod: 'asc' }],
      });
    },
    /** Classes that change hands through an approved swap. */
    swapped: (from: Date, to: Date) => swappedClasses(prisma, from, to),
    coverage(leaveRequestIds: string[]) {
      return prisma.substitution.findMany({
        where: { leaveRequestId: { in: leaveRequestIds } },
        select: coverageSelect,
      });
    },
    teachingStaff() {
      return prisma.employee.findMany({
        where: { status: 'ACTIVE', designation: { category: 'TEACHING' } },
        select: staffSelect,
      });
    },
    /** Who is on approved leave on `date`. */
    async onLeave(date: Date) {
      const rows = await prisma.leaveRequest.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lte: date },
          endDate: { gte: date },
          employee: { designation: { category: 'TEACHING' } },
        },
        select: { employeeId: true },
      });
      return new Set(rows.map((row) => row.employeeId));
    },
    /** Faculty assigned to active Exam Duty on `date`. */
    async onExamDuty(date: Date) {
      const rows = await prisma.examDuty.findMany({
        where: {
          date,
          status: { in: ['ASSIGNED', 'CONFIRMED', 'SWAP_REQUESTED'] },
        },
        select: { facultyId: true },
      });
      return new Set(rows.map((row) => row.facultyId));
    },
    /** Faculty on approved Official On-Duty on `date`. */
    async onApprovedOnDuty(date: Date) {
      const rows = await prisma.onDutyRequest.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lte: date },
          endDate: { gte: date },
        },
        select: { employeeId: true },
      });
      return new Set(rows.map((row) => row.employeeId));
    },
    /** Substitute assignments between two dates, with the class periods. */
    assignmentsBetween(from: Date, to: Date) {
      return prisma.substitution.findMany({
        where: { kind: 'SUBSTITUTE', date: { gte: from, lte: to } },
        select: {
          substituteId: true,
          date: true,
          timetableEntry: { select: { startPeriod: true, endPeriod: true } },
        },
      });
    },
    find(id: string) {
      return prisma.substitution.findUnique({
        where: { id },
        select: {
          ...coverageSelect,
          timetableEntry: {
            select: {
              departmentId: true,
              department: { select: { code: true } },
              semester: true,
              section: true,
              batch: true,
              startPeriod: true,
              endPeriod: true,
              subject: { select: { name: true } },
            },
          },
        },
      });
    },
    mine(substituteId: string, from: Date) {
      return prisma.substitution.findMany({
        where: { substituteId, date: { gte: from } },
        select: {
          ...coverageSelect,
          timetableEntry: { select: entrySelect },
          leaveRequest: { select: { employee: person } },
        },
        orderBy: { date: 'asc' },
      });
    },

    /**
     * Refuses a class that a swap has since handed on from the person away, and
     * a substitute who took another class in the same periods.
     */
    create(
      data: Prisma.SubstitutionUncheckedCreateInput,
      periods: { startPeriod: number; endPeriod: number },
      awayEmployeeId: string,
      audit: Audit,
    ) {
      return prisma.$transaction(async (tx) => {
        // Swaps lock the class too, so it cannot get both at once.
        await tx.$queryRaw`SELECT id FROM timetable_entries WHERE id = ${data.timetableEntryId}::uuid FOR UPDATE`;
        const day = new Date(data.date);
        const swapped = await swappedClasses(tx, day, day);
        if (
          swapped.some(
            ({ entry, to }) =>
              entry.id === data.timetableEntryId && to.id !== awayEmployeeId,
          )
        ) {
          throw new HttpError(
            409,
            'ALREADY_COVERED',
            'This class is already covered. Refresh to see how.',
          );
        }
        if (data.substituteId) {
          // One assignment at a time per person, so two HODs cannot both pass.
          await tx.$queryRaw`SELECT id FROM employees WHERE id = ${data.substituteId}::uuid FOR UPDATE`;
          const taken = await tx.substitution.findMany({
            where: {
              substituteId: data.substituteId,
              date: data.date,
              timetableEntryId: { not: data.timetableEntryId },
            },
            select: {
              timetableEntry: {
                select: { startPeriod: true, endPeriod: true },
              },
            },
          });
          const swappedIn = swapped.filter(
            ({ to }) => to.id === data.substituteId,
          );
          if (
            [
              ...taken.map((row) => row.timetableEntry),
              ...swappedIn.map(({ entry }) => entry),
            ].some((slot) => overlaps(slot, periods))
          ) {
            throw new HttpError(
              400,
              'NOT_AVAILABLE',
              'Already has a class or substitution scheduled during this period.',
            );
          }
        }
        const created = await tx.substitution.create({
          data,
          select: coverageSelect,
        });
        await writeAudit(tx, {
          ...audit,
          resource: 'substitution',
          resourceId: created.id,
          after: created,
        });
        return created;
      });
    },
    remove(before: CoverageRecord, audit: Audit) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.substitution.deleteMany({
          where: { id: before.id },
        });
        if (count === 0)
          throw new HttpError(404, 'NOT_FOUND', 'Assignment not found.');
        await writeAudit(tx, {
          ...audit,
          resource: 'substitution',
          resourceId: before.id,
          before,
        });
      });
    },
  };
}

export type SubstitutionRepository = ReturnType<
  typeof createSubstitutionRepository
>;
