import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { lockAttendance } from '../attendance/attendance-days.js';
import { findHeadIds } from '../attendance/department-heads.js';
import {
  findHodReviewers,
  type HodReviewer,
} from '../departments/acting-hod.js';
import { Prisma, PrismaClient } from '../../generated/prisma/client.js';

interface Reviewer {
  id: string;
  email: string;
  /** Absent for a login without an employee record. */
  name?: string;
}

export interface OnDutyRecord {
  id: string;
  employeeId: string;
  employee: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
    departmentId: number;
    department: {
      id: number;
      code: string;
      name: string;
    };
    designation: {
      id: number;
      name: string;
      category: 'TEACHING' | 'NON_TEACHING';
    };
  };
  category:
    | 'UNIVERSITY_VALUATION'
    | 'EXTERNAL_EXAMINER'
    | 'CONFERENCE_SEMINAR'
    | 'FDP_WORKSHOP'
    | 'BOS_BOE_MEETING'
    | 'OFFICIAL_COLLEGE_DUTY'
    | 'OTHER';
  title: string;
  description: string;
  venue: string;
  startDate: Date;
  endDate: Date;
  totalDays: number;
  status: 'PENDING' | 'RECOMMENDED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  attachmentUrl: string | null;
  attachmentName: string | null;
  attendanceCertificateUrl: string | null;
  hodReviewedById: string | null;
  hodReviewedBy?: Reviewer | null;
  hodReviewedAt: Date | null;
  hodNote: string | null;
  finalApprovedById: string | null;
  finalApprovedBy?: Reviewer | null;
  finalApprovedAt: Date | null;
  finalNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OnDutyMetrics {
  total: number;
  pending: number;
  recommended: number;
  approved: number;
  rejected: number;
  /** University valuation duties, in any status. */
  valuation: number;
}

export interface OnDutyRepository {
  list(
    where: Prisma.OnDutyRequestWhereInput,
    pagination: { skip: number; take: number },
  ): Promise<{ rows: OnDutyRecord[]; total: number }>;
  findById(id: string): Promise<OnDutyRecord | null>;
  getMetrics(where: Prisma.OnDutyRequestWhereInput): Promise<OnDutyMetrics>;
  create(
    data: Prisma.OnDutyRequestCreateInput,
    check?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<OnDutyRecord>;
  update(
    id: string,
    data: Prisma.OnDutyRequestUpdateInput,
  ): Promise<OnDutyRecord>;
  transition(
    id: string,
    expectedStatus: OnDutyRecord['status'],
    data: Prisma.OnDutyRequestUncheckedUpdateManyInput,
    audit: Pick<AuditEntry, 'actorUserId' | 'action' | 'ip'>,
    attendance?: { employeeId: string; dates: Date[]; dutyTitle: string },
    check?: {
      employeeId: string;
      run: (tx: Prisma.TransactionClient) => Promise<void>;
    },
  ): Promise<OnDutyRecord | null>;
  findEmployee(id: string): Promise<{
    id: string;
    employeeCode: string;
    departmentId: number;
    firstName: string;
    lastName: string;
    designation: { category: 'TEACHING' | 'NON_TEACHING' };
  } | null>;
  /** HODs and Acting HODs who can recommend requests today. */
  hodReviewers(departmentId?: number): Promise<HodReviewer[]>;
  /** The HODs themselves, whose own requests skip the HOD step. */
  headIds(departmentId?: number): Promise<string[]>;
}

const reviewerSelect = {
  id: true,
  email: true,
  employee: { select: { firstName: true, lastName: true } },
} as const;

const defaultInclude = {
  employee: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      departmentId: true,
      department: { select: { id: true, code: true, name: true } },
      designation: { select: { id: true, name: true, category: true } },
    },
  },
  hodReviewedBy: { select: reviewerSelect },
  finalApprovedBy: { select: reviewerSelect },
} as const;

type Row = Prisma.OnDutyRequestGetPayload<{ include: typeof defaultInclude }>;

const toReviewer = (user: Row['hodReviewedBy']): Reviewer | null =>
  user && {
    id: user.id,
    email: user.email,
    ...(user.employee && {
      name: `${user.employee.firstName} ${user.employee.lastName}`,
    }),
  };

const toRecord = (row: Row): OnDutyRecord => ({
  ...row,
  hodReviewedBy: toReviewer(row.hodReviewedBy),
  finalApprovedBy: toReviewer(row.finalApprovedBy),
});

export function createOnDutyRepository(prisma: PrismaClient): OnDutyRepository {
  return {
    async list(where, { skip, take }) {
      const [rows, total] = await Promise.all([
        prisma.onDutyRequest.findMany({
          where,
          include: defaultInclude,
          orderBy: { startDate: 'desc' },
          skip,
          take,
        }),
        prisma.onDutyRequest.count({ where }),
      ]);
      return { rows: rows.map(toRecord), total };
    },

    async findById(id) {
      const row = await prisma.onDutyRequest.findUnique({
        where: { id },
        include: defaultInclude,
      });
      return row && toRecord(row);
    },

    async getMetrics(where) {
      const [total, pending, recommended, approved, rejected, valuation] =
        await Promise.all([
          prisma.onDutyRequest.count({ where }),
          prisma.onDutyRequest.count({
            where: { ...where, status: 'PENDING' },
          }),
          prisma.onDutyRequest.count({
            where: { ...where, status: 'RECOMMENDED' },
          }),
          prisma.onDutyRequest.count({
            where: { ...where, status: 'APPROVED' },
          }),
          prisma.onDutyRequest.count({
            where: { ...where, status: 'REJECTED' },
          }),
          prisma.onDutyRequest.count({
            where: { ...where, category: 'UNIVERSITY_VALUATION' },
          }),
        ]);
      return { total, pending, recommended, approved, rejected, valuation };
    },

    async create(data, check) {
      const row = await prisma.$transaction(
        async (tx) => {
          await check?.(tx);
          return tx.onDutyRequest.create({ data, include: defaultInclude });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      return toRecord(row);
    },

    async update(id, data) {
      const row = await prisma.onDutyRequest.update({
        where: { id },
        data,
        include: defaultInclude,
      });
      return toRecord(row);
    },

    async transition(id, expectedStatus, data, audit, attendance, check) {
      return prisma.$transaction(async (tx) => {
        if (check) {
          // Leave is approved under the same lock, so not both at once.
          await lockAttendance(tx, [check.employeeId]);
          await check.run(tx);
        }
        const { count } = await tx.onDutyRequest.updateMany({
          where: { id, status: expectedStatus },
          data,
        });
        if (count === 0) return null;

        // Attendance the credit replaces, for the audit entry.
        let replaced: { date: Date; status: string }[] | undefined;
        if (attendance) {
          const { employeeId, dates, dutyTitle } = attendance;
          await lockAttendance(tx, [employeeId]);
          replaced = await tx.attendance.findMany({
            where: { employeeId, date: { in: dates } },
            select: { date: true, status: true },
            orderBy: { date: 'asc' },
          });
          const credit = {
            status: 'ON_DUTY',
            source: 'MANUAL',
            notes: `Official On-Duty: ${dutyTitle}`,
          } as const;
          for (const date of dates) {
            await tx.attendance.upsert({
              where: { employeeId_date: { employeeId, date } },
              update: credit,
              create: { employeeId, date, ...credit },
            });
          }
        }

        const saved = await tx.onDutyRequest.findUniqueOrThrow({
          where: { id },
          include: defaultInclude,
        });
        await writeAudit(tx, {
          ...audit,
          resource: 'on_duty_request',
          resourceId: id,
          before: { status: expectedStatus, attendance: replaced },
          after: {
            status: saved.status,
            employeeId: saved.employeeId,
            startDate: saved.startDate,
            endDate: saved.endDate,
            creditedDates: attendance?.dates,
          },
        });
        return toRecord(saved);
      });
    },

    hodReviewers: (departmentId) => findHodReviewers(prisma, departmentId),

    headIds: (departmentId) => findHeadIds(prisma, departmentId),

    async findEmployee(id) {
      return prisma.employee.findUnique({
        where: { id },
        select: {
          id: true,
          employeeCode: true,
          departmentId: true,
          firstName: true,
          lastName: true,
          designation: { select: { category: true } },
        },
      });
    },
  };
}
