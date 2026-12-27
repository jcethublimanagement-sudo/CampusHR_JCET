import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { HttpError } from '../../common/http-error.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';

export const departmentSelect = {
  id: true,
  code: true,
  name: true,
  hod: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      user: { select: { role: { select: { name: true } } } },
    },
  },
} satisfies Prisma.DepartmentSelect;

export type DepartmentRecord = Prisma.DepartmentGetPayload<{
  select: typeof departmentSelect;
}>;

const designationSelect = {
  id: true,
  name: true,
  category: true,
  level: true,
} satisfies Prisma.DesignationSelect;

export type DesignationRecord = Prisma.DesignationGetPayload<{
  select: typeof designationSelect;
}>;

type Audit = Omit<AuditEntry, 'resource' | 'resourceId' | 'before' | 'after'>;

/** Bulk import ignores capitals, so no two titles may differ only by them. */
async function assertTitleFree(
  tx: Prisma.TransactionClient,
  name: string,
  exceptId?: number,
) {
  // Two people adding one title at once: the second waits, then is refused.
  await tx.$executeRaw`LOCK TABLE designations IN SHARE ROW EXCLUSIVE MODE`;
  const taken = await tx.designation.findFirst({
    where: {
      name: { equals: name, mode: 'insensitive' },
      NOT: exceptId === undefined ? undefined : { id: exceptId },
    },
    select: { name: true },
  });
  if (taken) {
    throw new HttpError(
      409,
      'ALREADY_EXISTS',
      `The job title “${taken.name}” already exists.`,
    );
  }
}

export function createDepartmentRepository(prisma: PrismaClient) {
  return {
    async list() {
      const [departments, teaching, all] = await prisma.$transaction([
        prisma.department.findMany({
          select: departmentSelect,
          orderBy: { name: 'asc' },
        }),
        prisma.employee.groupBy({
          by: ['departmentId'],
          where: { status: 'ACTIVE', designation: { category: 'TEACHING' } },
          orderBy: { departmentId: 'asc' },
          _count: { _all: true },
        }),
        prisma.employee.groupBy({
          by: ['departmentId'],
          where: { status: 'ACTIVE' },
          orderBy: { departmentId: 'asc' },
          _count: { _all: true },
        }),
      ]);
      const count = (rows: typeof all, id: number) => {
        const row = rows.find((candidate) => candidate.departmentId === id);
        const counted = row?._count;
        return typeof counted === 'object' ? (counted._all ?? 0) : 0;
      };
      return departments.map((department) => ({
        department,
        total: count(all, department.id),
        teaching: count(teaching, department.id),
      }));
    },

    findById(id: number) {
      return prisma.department.findUnique({
        where: { id },
        select: departmentSelect,
      });
    },

    findConflict(code: string, name: string) {
      return prisma.department.findFirst({
        where: {
          OR: [{ code }, { name: { equals: name, mode: 'insensitive' } }],
        },
        select: { code: true },
      });
    },

    findNameConflict(name: string, exceptId: number) {
      return prisma.department.findFirst({
        where: {
          name: { equals: name, mode: 'insensitive' },
          NOT: { id: exceptId },
        },
        select: { id: true },
      });
    },

    findEmployee(id: string) {
      return prisma.employee.findUnique({
        where: { id },
        select: { departmentId: true, status: true },
      });
    },

    create(data: { code: string; name: string }, audit: Audit) {
      return prisma.$transaction(async (tx) => {
        const created = await tx.department.create({
          data,
          select: departmentSelect,
        });
        await writeAudit(tx, {
          ...audit,
          resource: 'department',
          resourceId: String(created.id),
          after: created,
        });
        return created;
      });
    },

    update(
      before: DepartmentRecord,
      data: { name?: string; hodEmployeeId?: string | null },
      audit: Audit,
    ) {
      return prisma.$transaction(async (tx) => {
        const updated = await tx.department.update({
          where: { id: before.id },
          data,
          select: departmentSelect,
        });
        await writeAudit(tx, {
          ...audit,
          resource: 'department',
          resourceId: String(before.id),
          before,
          after: updated,
        });
        return updated;
      });
    },

    designations() {
      return prisma.designation.findMany({
        select: designationSelect,
        orderBy: [{ category: 'asc' }, { level: 'asc' }, { name: 'asc' }],
      });
    },

    findDesignation(id: number) {
      return prisma.designation.findUnique({
        where: { id },
        select: designationSelect,
      });
    },

    createDesignation(data: Omit<DesignationRecord, 'id'>, audit: Audit) {
      return prisma.$transaction(async (tx) => {
        await assertTitleFree(tx, data.name);
        const created = await tx.designation.create({
          data,
          select: designationSelect,
        });
        await writeAudit(tx, {
          ...audit,
          resource: 'designation',
          resourceId: String(created.id),
          after: created,
        });
        return created;
      });
    },

    updateDesignation(
      { id }: DesignationRecord,
      data: Partial<Omit<DesignationRecord, 'id'>>,
      audit: Audit,
    ) {
      return prisma.$transaction(async (tx) => {
        if (data.name) await assertTitleFree(tx, data.name, id);
        // Waits for anyone being given this title right now.
        await tx.$queryRaw`SELECT id FROM designations WHERE id = ${id} FOR UPDATE`;
        const { _count, ...before } = await tx.designation.findUniqueOrThrow({
          where: { id },
          select: {
            ...designationSelect,
            _count: {
              select: {
                employees: true,
                onboardingCandidates: true,
                serviceEvents: true,
                accountRequests: true,
              },
            },
          },
        });
        const isUsed = Object.values(_count).some((count) => count > 0);
        if (data.category && data.category !== before.category && isUsed) {
          throw new HttpError(
            409,
            'DESIGNATION_IN_USE',
            'This job title is in use, so it can’t switch between teaching and non-teaching: leave rules depend on it. Add a new title instead.',
          );
        }
        const updated = await tx.designation.update({
          where: { id },
          data,
          select: designationSelect,
        });
        await writeAudit(tx, {
          ...audit,
          resource: 'designation',
          resourceId: String(id),
          before,
          after: updated,
        });
        return updated;
      });
    },
  };
}

export type DepartmentRepository = ReturnType<
  typeof createDepartmentRepository
>;
