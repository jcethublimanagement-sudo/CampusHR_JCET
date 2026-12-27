import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { HttpError } from '../../common/http-error.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';

export interface OnboardingCandidateRecord {
  id: string;
  appointmentRefNo: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  departmentId: number;
  department: {
    id: number;
    code: string;
    name: string;
  };
  designationId: number;
  designation: {
    id: number;
    name: string;
    category: 'TEACHING' | 'NON_TEACHING';
  };
  employmentType: 'PERMANENT' | 'CONTRACT' | 'PROBATIONARY' | 'VISITING';
  qualification: string;
  specialization: string | null;
  experienceYears: number;
  expectedJoiningDate: Date;
  status:
    | 'OFFER_PENDING'
    | 'OFFER_ISSUED'
    | 'OFFER_ACCEPTED'
    | 'DOCUMENTS_SUBMITTED'
    | 'ONBOARDED'
    | 'REJECTED'
    | 'WITHDRAWN';
  probationMonths: number;
  noticePeriodMonths: number;
  documentsChecklist: Record<string, unknown> | null;
  employeeId: string | null;
  employee?: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
  } | null;
  issuedById: string | null;
  issuedBy?: {
    id: string;
    email: string;
  } | null;
  issuedAt: Date | null;
  joinedAt: Date | null;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  approvalNote: string | null;
  decidedById: string | null;
  decidedBy?: { id: string; email: string } | null;
  decidedAt: Date | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

type Audit = Pick<AuditEntry, 'actorUserId' | 'action' | 'ip'>;

/** Every write saves its audit entry in the same transaction. */
export interface OnboardingRepository {
  list(
    where: Prisma.OnboardingCandidateWhereInput,
    pagination: { skip: number; take: number },
  ): Promise<{ rows: OnboardingCandidateRecord[]; total: number }>;
  findById(id: string): Promise<OnboardingCandidateRecord | null>;
  findByEmail(email: string): Promise<OnboardingCandidateRecord | null>;
  getMetrics(where: Prisma.OnboardingCandidateWhereInput): Promise<{
    total: number;
    pending: number;
    issued: number;
    accepted: number;
    onboarded: number;
  }>;
  nextRefNo(year: number): Promise<string>;
  create(
    data: Prisma.OnboardingCandidateCreateInput,
    audit: Audit,
  ): Promise<OnboardingCandidateRecord>;
  /** Refused with a 409 if the hire changed since `seenUpdatedAt`. */
  update(
    id: string,
    data: Prisma.OnboardingCandidateUpdateInput,
    seenUpdatedAt: Date,
    audit: Audit,
  ): Promise<OnboardingCandidateRecord>;
  /** Saves the decision only if the hire is still pending and unchanged. */
  decide(
    id: string,
    seenUpdatedAt: Date,
    decision: {
      approvalStatus: 'APPROVED' | 'REJECTED';
      approvalNote: string | null;
      decidedById: string;
      decidedAt: Date;
    },
    audit: Audit,
  ): Promise<boolean>;
  findDepartment(
    id: number,
  ): Promise<{ id: number; code: string; name: string } | null>;
  findDesignation(id: number): Promise<{
    id: number;
    name: string;
    category: 'TEACHING' | 'NON_TEACHING';
  } | null>;
  findRoleByName(name: string): Promise<{ id: number; name: string } | null>;
  findEmployeeByEmail(email: string): Promise<{ id: string } | null>;
  hasLogin(email: string): Promise<boolean>;
  codesWithPrefix(prefix: string): Promise<string[]>;
  completeOnboarding(params: {
    candidateId: string;
    seenUpdatedAt: Date;
    employeeInput: Prisma.EmployeeCreateInput;
    userInput?: Prisma.UserCreateInput;
    actor: Pick<AuditEntry, 'actorUserId' | 'ip'>;
  }): Promise<{
    employee: { id: string; employeeCode: string };
    candidate: OnboardingCandidateRecord;
  }>;
}

const defaultInclude = {
  department: { select: { id: true, code: true, name: true } },
  designation: { select: { id: true, name: true, category: true } },
  employee: {
    select: { id: true, employeeCode: true, firstName: true, lastName: true },
  },
  issuedBy: { select: { id: true, email: true } },
  decidedBy: { select: { id: true, email: true } },
} as const;

type Row = Prisma.OnboardingCandidateGetPayload<{
  include: typeof defaultInclude;
}>;

/** Stages, decisions and the post; never contact details or free text. */
const auditView = (row: Row) => ({
  appointmentRefNo: row.appointmentRefNo,
  status: row.status,
  approvalStatus: row.approvalStatus,
  decidedById: row.decidedById,
  decidedAt: row.decidedAt,
  issuedById: row.issuedById,
  issuedAt: row.issuedAt,
  departmentId: row.departmentId,
  designationId: row.designationId,
  employmentType: row.employmentType,
  expectedJoiningDate: row.expectedJoiningDate,
  probationMonths: row.probationMonths,
  employeeId: row.employeeId,
});

/** Names of the details that differ, for the ones the view leaves out. */
const changedDetails = (before: Row, after: Row) =>
  (Object.keys(after) as (keyof Row)[]).filter(
    (key) =>
      key !== 'updatedAt' &&
      !(key in defaultInclude) &&
      JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );

/** Prisma reports P2025 when no row still matches the version we read. */
function refuseStale(error: unknown): never {
  if ((error as { code?: string }).code === 'P2025') {
    throw new HttpError(
      409,
      'CONFLICT',
      'This hire changed while you were working. Refresh and try again.',
    );
  }
  throw error;
}

export function createOnboardingRepository(
  prisma: PrismaClient,
): OnboardingRepository {
  return {
    async list(where, { skip, take }) {
      const [rows, total] = await Promise.all([
        prisma.onboardingCandidate.findMany({
          where,
          include: defaultInclude,
          orderBy: { createdAt: 'desc' },
          skip,
          take,
        }),
        prisma.onboardingCandidate.count({ where }),
      ]);
      return { rows: rows as unknown as OnboardingCandidateRecord[], total };
    },

    async findById(id) {
      const row = await prisma.onboardingCandidate.findUnique({
        where: { id },
        include: defaultInclude,
      });
      return row as unknown as OnboardingCandidateRecord | null;
    },

    async findByEmail(email) {
      const row = await prisma.onboardingCandidate.findUnique({
        where: { email },
        include: defaultInclude,
      });
      return row as unknown as OnboardingCandidateRecord | null;
    },

    async getMetrics(where) {
      const [total, pending, issued, accepted, onboarded] = await Promise.all([
        prisma.onboardingCandidate.count({ where }),
        prisma.onboardingCandidate.count({
          where: { ...where, status: 'OFFER_PENDING' },
        }),
        prisma.onboardingCandidate.count({
          where: { ...where, status: 'OFFER_ISSUED' },
        }),
        prisma.onboardingCandidate.count({
          where: {
            ...where,
            status: { in: ['OFFER_ACCEPTED', 'DOCUMENTS_SUBMITTED'] },
          },
        }),
        prisma.onboardingCandidate.count({
          where: { ...where, status: 'ONBOARDED' },
        }),
      ]);
      return { total, pending, issued, accepted, onboarded };
    },

    async nextRefNo(year) {
      const prefix = `JCET/APPT/${year}/`;
      const matches = await prisma.onboardingCandidate.findMany({
        where: { appointmentRefNo: { startsWith: prefix } },
        select: { appointmentRefNo: true },
      });
      const numbers = matches.map((m) => {
        const part = m.appointmentRefNo.slice(prefix.length);
        const n = parseInt(part, 10);
        return isNaN(n) ? 0 : n;
      });
      const nextNum = Math.max(0, ...numbers) + 1;
      return `${prefix}${String(nextNum).padStart(3, '0')}`;
    },

    create(data, audit) {
      return prisma.$transaction(async (tx) => {
        const row = await tx.onboardingCandidate.create({
          data,
          include: defaultInclude,
        });
        await writeAudit(tx, {
          ...audit,
          resource: 'onboarding_candidate',
          resourceId: row.id,
          after: auditView(row),
        });
        return row as unknown as OnboardingCandidateRecord;
      });
    },

    update(id, data, seenUpdatedAt, audit) {
      return prisma.$transaction(async (tx) => {
        const where = { id, updatedAt: seenUpdatedAt };
        const before = await tx.onboardingCandidate
          .findUniqueOrThrow({ where, include: defaultInclude })
          .catch(refuseStale);
        const after = await tx.onboardingCandidate
          .update({ where, data, include: defaultInclude })
          .catch(refuseStale);
        await writeAudit(tx, {
          ...audit,
          resource: 'onboarding_candidate',
          resourceId: id,
          before: auditView(before),
          after: {
            ...auditView(after),
            changed: changedDetails(before, after),
          },
        });
        return after as unknown as OnboardingCandidateRecord;
      });
    },

    decide(id, seenUpdatedAt, decision, audit) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.onboardingCandidate.updateMany({
          where: { id, approvalStatus: 'PENDING', updatedAt: seenUpdatedAt },
          data: decision,
        });
        if (count === 0) return false;
        const { approvalStatus, decidedById, decidedAt } = decision;
        await writeAudit(tx, {
          ...audit,
          resource: 'onboarding_candidate',
          resourceId: id,
          before: { approvalStatus: 'PENDING' },
          after: { approvalStatus, decidedById, decidedAt },
        });
        return true;
      });
    },

    async findDepartment(id) {
      return prisma.department.findUnique({
        where: { id },
        select: { id: true, code: true, name: true },
      });
    },

    async findDesignation(id) {
      return prisma.designation.findUnique({
        where: { id },
        select: { id: true, name: true, category: true },
      });
    },

    async findRoleByName(name) {
      return prisma.role.findUnique({
        where: { name },
        select: { id: true, name: true },
      });
    },

    async findEmployeeByEmail(email) {
      return prisma.employee.findUnique({
        where: { email },
        select: { id: true },
      });
    },

    async hasLogin(email) {
      return (await prisma.user.count({ where: { email } })) > 0;
    },

    async codesWithPrefix(prefix) {
      const rows = await prisma.employee.findMany({
        where: { employeeCode: { startsWith: prefix } },
        select: { employeeCode: true },
      });
      return rows.map((r) => r.employeeCode);
    },

    async completeOnboarding({
      candidateId,
      seenUpdatedAt,
      employeeInput,
      userInput,
      actor,
    }) {
      return prisma.$transaction(async (tx) => {
        const { id, employeeCode, ...post } = await tx.employee.create({
          data: employeeInput,
          select: {
            id: true,
            employeeCode: true,
            departmentId: true,
            designationId: true,
            employmentType: true,
            joiningDate: true,
            status: true,
          },
        });
        const employee = { id, employeeCode };
        await writeAudit(tx, {
          ...actor,
          action: 'employee.create',
          resource: 'employee',
          resourceId: id,
          after: { ...employee, ...post, onboardingCandidateId: candidateId },
        });

        if (userInput) {
          const login = await tx.user.create({
            data: { ...userInput, employee: { connect: { id } } },
            select: {
              id: true,
              employeeId: true,
              status: true,
              role: { select: { id: true, name: true } },
            },
          });
          await writeAudit(tx, {
            ...actor,
            action: 'user.create',
            resource: 'user',
            resourceId: login.id,
            after: login,
          });
        }

        const candidate = await tx.onboardingCandidate
          .update({
            where: { id: candidateId, updatedAt: seenUpdatedAt },
            data: {
              status: 'ONBOARDED',
              employeeId: employee.id,
              joinedAt: employeeInput.joiningDate,
            },
            include: defaultInclude,
          })
          .catch(refuseStale);
        await writeAudit(tx, {
          ...actor,
          action: 'onboarding.complete',
          resource: 'onboarding_candidate',
          resourceId: candidateId,
          after: auditView(candidate),
        });

        return {
          employee,
          candidate: candidate as unknown as OnboardingCandidateRecord,
        };
      });
    },
  };
}
