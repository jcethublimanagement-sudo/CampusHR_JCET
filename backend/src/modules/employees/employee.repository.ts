import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { changeLoginEmail } from '../users/users.repository.js';
import { deletedEmail, deleteLoginAndDetails } from './delete-account.js';
import type { ServiceHistoryInput } from './employee.schema.js';
import {
  addPastPost,
  joinedEvent,
  leftByExit,
  listServiceEvents,
  recordEmployeeChange,
  recordLeaving,
  removePastPost,
  saveLeavingDate,
  type PostingDetails,
} from './service-history.js';

export const employeeSelect = {
  id: true,
  employeeCode: true,
  biometricPin: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  employmentType: true,
  joiningDate: true,
  probationEndDate: true,
  contractEndDate: true,
  retirementDate: true,
  status: true,
  qualification: true,
  specialization: true,
  experienceYears: true,
  updatedAt: true,
  department: { select: { id: true, code: true, name: true } },
  designation: { select: { id: true, name: true, category: true } },
  headOf: { select: { id: true } },
} satisfies Prisma.EmployeeSelect;

export type EmployeeRecord = Prisma.EmployeeGetPayload<{
  select: typeof employeeSelect;
}>;

type Audit = Omit<AuditEntry, 'resource' | 'resourceId' | 'before' | 'after'>;

export const recordChanged = () =>
  new HttpError(
    409,
    'RECORD_CHANGED',
    'This employee’s record changed after you opened it. Load the latest details and try again.',
  );

export const OPEN_EXIT = {
  in: ['PENDING', 'APPROVED'],
} satisfies Prisma.EnumExitStatusFilter;

/** Call with the employee row locked, so a new exit can't arrive meanwhile. */
export async function assertNoOpenExit(
  tx: Prisma.TransactionClient,
  employeeId: string,
) {
  const open = await tx.exitRequest.findFirst({
    where: { employeeId, status: OPEN_EXIT },
    select: { id: true },
  });
  if (open) {
    throw new HttpError(
      409,
      'EXIT_OPEN',
      'There is already an open exit for this person. Complete or cancel it on the Exits page first.',
    );
  }
}

/** Saves only if nobody changed the employee since `before` was read. */
async function updateUnchanged(
  tx: Prisma.TransactionClient,
  before: EmployeeRecord,
  data: Prisma.EmployeeUncheckedUpdateInput,
) {
  try {
    return await tx.employee.update({
      where: { id: before.id, updatedAt: before.updatedAt },
      // Set even when only the history changes, so the row is always locked
      // and older copies of it are always stale.
      data: { ...data, updatedAt: new Date() },
      select: employeeSelect,
    });
  } catch (error) {
    // Prisma reports P2025 when no row still matches.
    if ((error as { code?: string }).code === 'P2025') throw recordChanged();
    throw error;
  }
}

/**
 * Archives the employee, ends their login, clears any HOD post and records
 * when they left.
 */
export async function archiveEmployeeTx(
  tx: Prisma.TransactionClient,
  before: EmployeeRecord,
  leftOn: Date,
  audit: Audit,
) {
  await tx.department.updateMany({
    where: { hodEmployeeId: before.id },
    data: { hodEmployeeId: null },
  });
  await tx.user.updateMany({
    where: { employeeId: before.id },
    data: { status: 'INACTIVE' },
  });
  const archived = await updateUnchanged(tx, before, { status: 'ARCHIVED' });
  const recordedLeaving = await recordLeaving(
    tx,
    archived,
    leftOn,
    audit.actorUserId,
  );
  await writeAudit(tx, {
    ...audit,
    resource: 'employee',
    resourceId: before.id,
    before,
    after: { ...archived, leftOn: recordedLeaving },
  });
  return archived;
}

/** The history as shown, with whether an exit set the leaving date. */
async function readHistory(tx: Prisma.TransactionClient, employeeId: string) {
  const events = await listServiceEvents(tx, employeeId);
  const isFromExit =
    events.at(-1)?.kind === 'LEFT' && (await leftByExit(tx, employeeId));
  return events.map((event) => ({
    ...event,
    isFromExit: event.kind === 'LEFT' && isFromExit,
  }));
}

/** Call with the employee row locked, so the entry can't change meanwhile. */
async function assertLeavingSeen(
  tx: Prisma.TransactionClient,
  employeeId: string,
  seen: Extract<ServiceHistoryInput, { kind: 'LEFT' }>['previous'],
) {
  if (seen === undefined) return;
  const left = await tx.employeeServiceEvent.findFirst({
    where: { employeeId, kind: 'LEFT' },
    select: { effectiveDate: true, orderRef: true },
  });
  const isSame =
    left?.effectiveDate.getTime() ===
      (seen ? campusDay(seen.effectiveDate).getTime() : undefined) &&
    left?.orderRef === seen?.orderRef;
  if (!isSame) throw recordChanged();
}

export function createEmployeeRepository(prisma: PrismaClient) {
  /** Changes the history of one employee, locked so edits can't overlap. */
  function changeHistory(
    employeeId: string,
    audit: Audit,
    change: (
      tx: Prisma.TransactionClient,
      employee: EmployeeRecord,
    ) => Promise<Partial<Pick<AuditEntry, 'action' | 'before' | 'after'>>>,
  ) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${employeeId}::uuid FOR UPDATE`;
      const employee = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
        select: employeeSelect,
      });
      await writeAudit(tx, {
        ...audit,
        resource: 'employee_service_event',
        resourceId: employeeId,
        ...(await change(tx, employee)),
      });
      return readHistory(tx, employeeId);
    });
  }

  return {
    async list(
      where: Prisma.EmployeeWhereInput,
      { skip, take }: { skip: number; take: number },
    ) {
      const [rows, total, teaching] = await prisma.$transaction([
        prisma.employee.findMany({
          where,
          select: employeeSelect,
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
          skip,
          take,
        }),
        prisma.employee.count({ where }),
        prisma.employee.count({
          where: { AND: [where, { designation: { category: 'TEACHING' } }] },
        }),
      ]);
      return { rows, total, teaching };
    },

    findOne(where: Prisma.EmployeeWhereInput) {
      return prisma.employee.findFirst({ where, select: employeeSelect });
    },

    /** Email and role of the employee's login; undefined when they have none. */
    async login(employeeId: string) {
      const user = await prisma.user.findUnique({
        where: { employeeId },
        select: { email: true, role: { select: { name: true } } },
      });
      return user ? { email: user.email, role: user.role.name } : undefined;
    },

    /** Whether a login other than this employee's own uses the email. */
    async isLoginEmailTaken(email: string, employeeId: string) {
      const user = await prisma.user.findUnique({
        where: { email },
        select: { employeeId: true },
      });
      return user !== null && user.employeeId !== employeeId;
    },

    /** An existing employee using this email, code, or biometric PIN, other than `exceptId`. */
    findConflict(
      {
        email,
        employeeCode,
        biometricPin,
      }: {
        email?: string;
        employeeCode?: string;
        biometricPin?: string | null;
      },
      exceptId?: string,
    ) {
      const or = [
        ...(email ? [{ email }] : []),
        ...(employeeCode ? [{ employeeCode }] : []),
        ...(biometricPin ? [{ biometricPin }] : []),
      ];
      if (or.length === 0) return Promise.resolve(null);
      return prisma.employee.findFirst({
        where: { OR: or, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
        select: { email: true, employeeCode: true, biometricPin: true },
      });
    },

    findDepartment(id: number) {
      return prisma.department.findUnique({
        where: { id },
        select: { id: true, code: true },
      });
    },

    findDesignation(id: number) {
      return prisma.designation.findUnique({
        where: { id },
        select: { id: true },
      });
    },

    async codesWithPrefix(prefix: string) {
      const rows = await prisma.employee.findMany({
        where: { employeeCode: { startsWith: prefix } },
        select: { employeeCode: true },
      });
      return rows.map((row) => row.employeeCode);
    },

    create(data: Prisma.EmployeeUncheckedCreateInput, audit: Audit) {
      return prisma.$transaction(async (tx) => {
        const created = await tx.employee.create({
          data: {
            ...data,
            serviceEvents: joinedEvent(
              data,
              data.joiningDate,
              audit.actorUserId,
            ),
          },
          select: employeeSelect,
        });
        await writeAudit(tx, {
          ...audit,
          resource: 'employee',
          resourceId: created.id,
          after: created,
        });
        return created;
      });
    },

    /**
     * Also moves the login to `loginEmail` when given; `oldLoginEmail` is the
     * address it had, or undefined if it did not move.
     */
    update(
      before: EmployeeRecord,
      data: Prisma.EmployeeUncheckedUpdateInput,
      audit: Audit,
      posting: PostingDetails = {},
      loginEmail?: string,
    ) {
      return prisma.$transaction(async (tx) => {
        // The login first, as when archiving, so the two cannot lock each other.
        const oldLoginEmail =
          loginEmail === undefined
            ? undefined
            : await changeLoginEmail(tx, before.id, loginEmail, audit);
        const updated = await updateUnchanged(tx, before, data);
        // The department decides who approves the exit.
        if (updated.department.id !== before.department.id) {
          await assertNoOpenExit(tx, before.id);
        }
        const history = await recordEmployeeChange(
          tx,
          before,
          updated,
          posting,
          audit.actorUserId,
        );
        await writeAudit(tx, {
          ...audit,
          resource: 'employee',
          resourceId: before.id,
          before: history
            ? { ...before, serviceHistory: history.before }
            : before,
          after: history
            ? { ...updated, serviceHistory: history.after }
            : updated,
        });
        return { updated, oldLoginEmail };
      });
    },

    archive(before: EmployeeRecord, audit: Audit) {
      return prisma.$transaction(async (tx) => {
        const archived = await archiveEmployeeTx(
          tx,
          before,
          campusDay(),
          audit,
        );
        await assertNoOpenExit(tx, before.id);
        return archived;
      });
    },

    deleteAccount(
      before: EmployeeRecord,
      unusablePasswordHash: string,
      audit: Audit,
    ) {
      return prisma.$transaction(async (tx) => {
        const deleted = await updateUnchanged(tx, before, {
          email: deletedEmail(before.id),
          phone: null,
          biometricPin: null,
        });
        await deleteLoginAndDetails(tx, before, unusablePasswordHash);
        // No before and after copies: they would keep what was just deleted.
        await writeAudit(tx, {
          ...audit,
          resource: 'employee',
          resourceId: before.id,
          after: { deleted: 'login, contact and personal details' },
        });
        return deleted;
      });
    },

    history(employeeId: string) {
      return readHistory(prisma, employeeId);
    },

    addHistory(employeeId: string, input: ServiceHistoryInput, audit: Audit) {
      return changeHistory(employeeId, audit, async (tx, employee) => {
        if (input.kind === 'PAST') {
          await addPastPost(tx, employee, input, audit.actorUserId);
          return { after: input };
        }
        const { previous, ...entry } = input;
        await assertLeavingSeen(tx, employeeId, previous);
        const corrected = await saveLeavingDate(
          tx,
          employee,
          campusDay(entry.effectiveDate),
          entry.orderRef,
          audit.actorUserId,
        );
        if (!corrected) return { after: entry };
        return {
          action: 'employee.service_history.correct',
          before: corrected,
          after: await listServiceEvents(tx, employeeId),
        };
      });
    },

    removeHistory(employeeId: string, eventId: number, audit: Audit) {
      return changeHistory(employeeId, audit, async (tx, employee) => ({
        before: await removePastPost(tx, employee, eventId),
      }));
    },
  };
}

export type EmployeeRepository = ReturnType<typeof createEmployeeRepository>;
