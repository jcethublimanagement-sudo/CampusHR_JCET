import { findMissingDays } from '../attendance/attendance-days.js';
import type { AttendanceStatus } from '../../generated/prisma/enums.js';
import { writeAudit } from '../../common/audit.js';
import { campusDay, campusTime } from '../../common/campus-time.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { weeklyHours } from '../workload/workload.calc.js';
import type { AppraisalStatus } from './appraisal.rules.js';

const yearSelect = {
  id: true,
  name: true,
  startDate: true,
  endDate: true,
} as const;

const rowSelect = {
  id: true,
  employeeId: true,
  status: true,
  facts: true,
  submittedAt: true,
  hodReviewedById: true,
  finalisedAt: true,
  updatedAt: true,
  academicYear: { select: yearSelect },
  employee: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      departmentId: true,
      department: { select: { id: true, code: true, name: true } },
      designation: { select: { name: true } },
    },
  },
} satisfies Prisma.AppraisalSelect;

/** Everything except what only reviewers may read. */
const openSelect = {
  ...rowSelect,
  selfReport: true,
  scoring: true,
  returnNote: true,
  finalReview: true,
} satisfies Prisma.AppraisalSelect;

/** CONFIDENTIAL: used only by `findForReview`, behind `canOpenReview`. */
const reviewSelect = {
  ...openSelect,
  hodReview: true,
  hodReviewedAt: true,
  hodConfidentialScore: true,
  hodConfidentialNote: true,
  finalConfidentialScore: true,
  finalConfidentialNote: true,
} satisfies Prisma.AppraisalSelect;

type Select<T extends Prisma.AppraisalSelect> = Prisma.AppraisalGetPayload<{
  select: T;
}>;
export type AppraisalRow = Select<typeof rowSelect>;
export type OpenAppraisal = Select<typeof openSelect>;
export type ReviewAppraisal = Select<typeof reviewSelect>;
export type YearRecord = AppraisalRow['academicYear'];

interface Audit {
  actorUserId: string;
  action: string;
  ip?: string;
}

const plain = (date: Date) => date.toISOString().slice(0, 10);
const nextDay = (date: Date) => new Date(date.getTime() + 86_400_000);

export function createAppraisalRepository(prisma: PrismaClient) {
  /** Days per status, with the absent and leave days nobody records. */
  async function attendanceBetween(employeeId: string, from: Date, to: Date) {
    const [person, recorded] = await Promise.all([
      prisma.employee.findUniqueOrThrow({
        where: { id: employeeId },
        select: {
          id: true,
          joiningDate: true,
          departmentId: true,
          designation: { select: { category: true } },
        },
      }),
      prisma.attendance.findMany({
        where: { employeeId, date: { gte: from, lte: to } },
        select: { employeeId: true, date: true, status: true },
      }),
    ]);
    const missing = await findMissingDays(prisma, {
      from,
      to,
      people: [person],
      recorded,
    });
    const counts: Partial<Record<AttendanceStatus, number>> = {};
    for (const { status } of [...recorded, ...missing]) {
      if (status !== 'NOT_PUNCHED') counts[status] = (counts[status] ?? 0) + 1;
    }
    return counts;
  }

  return {
    /**
     * Whether an active HOD other than this employee can review them. An
     * Acting HOD does not count: they have no part in appraisals.
     */
    async hasHodReviewer(departmentId: number, employeeId: string) {
      const count = await prisma.user.count({
        where: {
          status: 'ACTIVE',
          role: { name: 'HOD' },
          employee: { departmentId, id: { not: employeeId } },
        },
      });
      return count > 0;
    },

    async list(
      where: Prisma.AppraisalWhereInput,
      page: { skip: number; take: number },
    ) {
      const [rows, total] = await Promise.all([
        prisma.appraisal.findMany({
          where,
          select: rowSelect,
          orderBy: [
            { academicYear: { startDate: 'desc' } },
            { employee: { firstName: 'asc' } },
            { id: 'asc' },
          ],
          ...page,
        }),
        prisma.appraisal.count({ where }),
      ]);
      return { rows, total };
    },
    /** Teaching staff who could have started one for this year but have not. */
    notStarted(where: Prisma.EmployeeWhereInput, year: YearRecord) {
      return prisma.employee.count({
        where: {
          AND: [where],
          status: 'ACTIVE',
          joiningDate: { lte: year.endDate },
          designation: { category: 'TEACHING' },
          user: {
            status: 'ACTIVE',
            role: { name: { in: ['HOD', 'Faculty'] } },
          },
          appraisals: { none: { academicYearId: year.id } },
        },
      });
    },
    findYear: (id: string) =>
      prisma.academicYear.findUnique({ where: { id }, select: yearSelect }),
    findEmployee: (id: string) =>
      prisma.employee.findUnique({
        where: { id },
        select: {
          joiningDate: true,
          designation: { select: { category: true } },
        },
      }),
    find: (id: string): Promise<OpenAppraisal | null> =>
      prisma.appraisal.findUnique({ where: { id }, select: openSelect }),
    findForReview: (id: string): Promise<ReviewAppraisal | null> =>
      prisma.appraisal.findUnique({ where: { id }, select: reviewSelect }),

    /** Null when this person already has one for the year. */
    async create(
      data: {
        employeeId: string;
        academicYearId: string;
        selfReport: object;
      },
      audit: Audit,
    ) {
      try {
        return await prisma.$transaction(async (tx) => {
          const row = await tx.appraisal.create({ data, select: openSelect });
          await writeAudit(tx, {
            ...audit,
            resource: 'appraisal',
            resourceId: row.id,
            after: {
              employeeId: data.employeeId,
              academicYearId: data.academicYearId,
              status: row.status,
            },
          });
          return row;
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        )
          return null;
        throw error;
      }
    },
    /** False when it was changed since `updatedAt`. */
    async saveDraft(id: string, updatedAt: Date, selfReport: object) {
      const { count } = await prisma.appraisal.updateMany({
        where: { id, updatedAt, status: 'DRAFT' },
        data: { selfReport },
      });
      return count > 0;
    },
    /**
     * Moves it on, only if nobody changed it since `updatedAt`. Super Admin
     * reads the audit log, so it gets the status and never the marks or notes.
     */
    move(
      from: { id: string; status: AppraisalStatus; updatedAt: Date },
      data: Prisma.AppraisalUncheckedUpdateManyInput & {
        status: AppraisalStatus;
      },
      audit: Audit,
    ): Promise<OpenAppraisal | null> {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.appraisal.updateMany({ where: from, data });
        if (count === 0) return null;
        await writeAudit(tx, {
          ...audit,
          resource: 'appraisal',
          resourceId: from.id,
          before: { status: from.status },
          after: { status: data.status },
        });
        return tx.appraisal.findUniqueOrThrow({
          where: { id: from.id },
          select: openSelect,
        });
      });
    },
    /** Deletes a draft that was never submitted. */
    remove(id: string, audit: Audit) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.appraisal.deleteMany({
          where: { id, status: 'DRAFT', submittedAt: null },
        });
        if (count === 0) return false;
        await writeAudit(tx, {
          ...audit,
          resource: 'appraisal',
          resourceId: id,
          before: { status: 'DRAFT' },
        });
        return true;
      });
    },

    /**
     * What CampusHR holds for the year, up to today. Shown beside the form and
     * copied at submit; it never produces a mark. The weekly hours are today's
     * timetable, because the timetable keeps no history.
     */
    async facts(employeeId: string, year: YearRecord) {
      const today = campusDay();
      const from = year.startDate;
      const to = year.endDate < today ? year.endDate : today;
      const during = { gte: from, lte: to };
      const [entries, attendance, publications, work, examDuties, trainings] =
        await Promise.all([
          prisma.timetableEntry.findMany({
            where: { facultyId: employeeId },
            select: {
              startPeriod: true,
              endPeriod: true,
              subject: { select: { kind: true } },
            },
          }),
          attendanceBetween(employeeId, from, to),
          // Only a calendar year is stored, so both of the year's are included.
          prisma.publication.findMany({
            where: {
              employeeId,
              year: { gte: from.getUTCFullYear(), lte: to.getUTCFullYear() },
            },
            select: { title: true, type: true, venue: true, year: true },
            orderBy: [{ year: 'desc' }, { title: 'asc' }],
          }),
          prisma.workAssignment.findMany({
            where: {
              assignedToId: employeeId,
              status: 'COMPLETED',
              completedAt: {
                gte: campusTime(from, '00:00'),
                lt: campusTime(nextDay(to), '00:00'),
              },
            },
            select: { title: true },
            orderBy: { completedAt: 'desc' },
          }),
          // After a swap, `facultyId` is the person who took the duty.
          prisma.examDuty.count({
            where: {
              facultyId: employeeId,
              date: during,
              status: { not: 'ABSENT' },
            },
          }),
          prisma.trainingRecord.findMany({
            where: { employeeId, endDate: during },
            select: {
              title: true,
              organiser: true,
              duration: true,
              durationUnit: true,
            },
            orderBy: { startDate: 'desc' },
          }),
        ]);
      return {
        year: {
          name: year.name,
          startDate: plain(year.startDate),
          endDate: plain(year.endDate),
        },
        upTo: plain(to),
        weeklyHours: weeklyHours(
          entries.map(({ subject, ...period }) => ({
            ...period,
            kind: subject.kind,
          })),
        ),
        attendance,
        publications,
        completedWork: work.map((item) => item.title),
        examDuties,
        trainings,
      };
    },
  };
}

export type AppraisalRepository = ReturnType<typeof createAppraisalRepository>;
export type Facts = Awaited<ReturnType<AppraisalRepository['facts']>>;
