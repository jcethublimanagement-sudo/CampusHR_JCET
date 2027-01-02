import { randomBytes } from 'node:crypto';
import { HttpError } from '../../common/http-error.js';
import { hashPassword } from '../../common/password-hash.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Access } from '../auth/auth.service.js';
import { hasFullAccess } from '../auth/permissions.js';
import type { LoginEmailNotice } from '../email/password-notice.js';
import { PROTECTED_ROLES } from '../users/users.service.js';
import { isAccountDeleted } from './delete-account.js';
import {
  recordChanged,
  type EmployeeRecord,
  type EmployeeRepository,
} from './employee.repository.js';
import {
  ownUpdateSchema,
  staffDatesError,
  toStaffDateColumns,
  type EmployeeCreateInput,
  type EmployeeListQuery,
  type EmployeeUpdateInput,
  type ServiceHistoryInput,
} from './employee.schema.js';

const notFound = () => new HttpError(404, 'NOT_FOUND', 'Employee not found.');
const loginEmailTaken = () =>
  new HttpError(
    409,
    'ALREADY_EXISTS',
    'Another login already uses this email.',
  );

/**
 * Records the user may see at their scope; null when none (a department or own
 * scope without a linked employee record).
 */
export function employeeScope(
  access: Pick<Access, 'scope' | 'employeeId' | 'departmentId'>,
): Prisma.EmployeeWhereInput | null {
  switch (access.scope) {
    case 'all':
      return {};
    case 'department':
      return access.departmentId === null
        ? null
        : { departmentId: access.departmentId };
    case 'own':
      return access.employeeId === null ? null : { id: access.employeeId };
  }
}

/** Next free code in the JCET-<DEPT>-<NNN> pattern, e.g. JCET-CSE-022. */
export function nextEmployeeCode(departmentCode: string, existing: string[]) {
  const prefix = `JCET-${departmentCode}-`;
  const highest = Math.max(
    0,
    ...existing.map((code) =>
      /^\d+$/.test(code.slice(prefix.length))
        ? Number(code.slice(prefix.length))
        : 0,
    ),
  );
  return `${prefix}${String(highest + 1).padStart(3, '0')}`;
}

const toDay = (date?: Date | null) => date?.toISOString().slice(0, 10) ?? null;

const staffDatesOf = (employee: EmployeeRecord) => ({
  probationEndDate: toDay(employee.probationEndDate),
  contractEndDate: toDay(employee.contractEndDate),
  retirementDate: toDay(employee.retirementDate),
});

/** Only all-scope readers and the person see the dates HR is reminded about. */
export function toEmployeeDto(
  access: Pick<Access, 'scope' | 'employeeId'>,
  employee: EmployeeRecord,
) {
  const { headOf, joiningDate, ...rest } = employee;
  const seesDates = access.scope === 'all' || access.employeeId === employee.id;
  return {
    ...rest,
    joiningDate: joiningDate.toISOString().slice(0, 10),
    // Undefined is left out of the reply; null means there is no date.
    ...(seesDates
      ? staffDatesOf(employee)
      : {
          probationEndDate: undefined,
          contractEndDate: undefined,
          retirementDate: undefined,
        }),
    isHod: headOf !== null,
    accountDeleted: isAccountDeleted(employee),
  };
}

const toServiceEventDto = (
  event: Awaited<ReturnType<EmployeeRepository['history']>>[number],
) => ({
  ...event,
  effectiveDate: event.effectiveDate.toISOString().slice(0, 10),
});

const toDate = (date: string) => new Date(`${date}T00:00:00Z`);

export function createEmployeeService(
  repo: EmployeeRepository,
  tellLoginEmailChanged?: LoginEmailNotice,
) {
  async function findVisible(access: Access, id: string) {
    const scope = employeeScope(access);
    const employee = scope && (await repo.findOne({ AND: [scope, { id }] }));
    if (!employee) throw notFound();
    return employee;
  }

  /** HOD, Principal and Super Admin logins need the Principal or a Super Admin. */
  async function assertMayRemove(
    access: Access,
    id: string,
    verb: 'archive' | 'delete the account of',
  ) {
    const role = (await repo.login(id))?.role;
    if (role && PROTECTED_ROLES.includes(role) && !hasFullAccess(access.role)) {
      throw new HttpError(
        403,
        'FORBIDDEN',
        `Only the Principal or a Super Admin can ${verb} someone with a ${role} login.`,
      );
    }
  }

  /** Finds the employee for someone who may edit the whole record. */
  function findForHr(access: Access, id: string) {
    if (access.scope !== 'all') {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'Only HR can change service history.',
      );
    }
    return findVisible(access, id);
  }

  async function assertReferences(
    input: Pick<
      EmployeeUpdateInput,
      | 'departmentId'
      | 'designationId'
      | 'email'
      | 'employeeCode'
      | 'biometricPin'
    >,
    exceptId?: string,
  ) {
    if (
      input.departmentId &&
      !(await repo.findDepartment(input.departmentId))
    ) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        'Choose a valid department.',
      );
    }
    if (
      input.designationId &&
      !(await repo.findDesignation(input.designationId))
    ) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        'Choose a valid designation.',
      );
    }
    const conflict = await repo.findConflict(input, exceptId);
    if (conflict) {
      throw new HttpError(
        409,
        'ALREADY_EXISTS',
        conflict.email === input.email
          ? 'Another employee already uses this email.'
          : conflict.biometricPin &&
              conflict.biometricPin === input.biometricPin
            ? 'Another employee already uses this biometric PIN.'
            : 'This employee ID is already taken.',
      );
    }
  }

  /**
   * Whether saving this staff email also moves the login. Its password can be
   * reset from there, so this follows the same rule as changing the login
   * itself. A login may already differ from the staff record; saving the record
   * repairs that, but never blocks an edit that leaves the email alone.
   */
  async function shouldMoveLogin(
    access: Access,
    before: EmployeeRecord,
    email: string,
  ) {
    const isNewEmail = email !== before.email;
    const login = await repo.login(before.id);
    if (!login) return isNewEmail;
    if (PROTECTED_ROLES.includes(login.role) && !hasFullAccess(access.role)) {
      if (!isNewEmail) return false;
      throw new HttpError(
        403,
        'FORBIDDEN',
        `Only the Principal or a Super Admin can change the email of someone with a ${login.role} login.`,
      );
    }
    if (login.email === email) return false;
    if (await repo.isLoginEmailTaken(email, before.id)) {
      if (!isNewEmail) return false;
      throw loginEmailTaken();
    }
    return true;
  }

  function assertStaffDates(...args: Parameters<typeof staffDatesError>) {
    const problem = staffDatesError(...args);
    if (problem) throw new HttpError(400, 'VALIDATION_ERROR', problem);
  }

  return {
    async list(access: Access, query: EmployeeListQuery) {
      const scope = employeeScope(access);
      const page = { page: query.page, pageSize: query.pageSize };
      if (!scope) {
        return {
          data: [],
          meta: { ...page, total: 0, teaching: 0, nonTeaching: 0 },
        };
      }
      const where: Prisma.EmployeeWhereInput = {
        AND: [
          scope,
          { status: query.status },
          query.departmentId ? { departmentId: query.departmentId } : {},
          query.category ? { designation: { category: query.category } } : {},
          query.search
            ? {
                OR: (
                  [
                    'firstName',
                    'lastName',
                    'email',
                    'employeeCode',
                    'biometricPin',
                  ] as const
                ).map((field) => ({
                  [field]: { contains: query.search, mode: 'insensitive' },
                })),
              }
            : {},
        ],
      };
      const { rows, total, teaching } = await repo.list(where, {
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return {
        data: rows.map((row) => toEmployeeDto(access, row)),
        meta: { ...page, total, teaching, nonTeaching: total - teaching },
      };
    },

    async get(access: Access, id: string) {
      return toEmployeeDto(access, await findVisible(access, id));
    },

    async nextCode(departmentId: number) {
      const department = await repo.findDepartment(departmentId);
      if (!department)
        throw new HttpError(404, 'NOT_FOUND', 'Department not found.');
      const prefix = `JCET-${department.code}-`;
      return nextEmployeeCode(
        department.code,
        await repo.codesWithPrefix(prefix),
      );
    },

    async create(access: Access, input: EmployeeCreateInput, ip?: string) {
      assertStaffDates(input.joiningDate, input);
      await assertReferences(input);
      const created = await repo.create(
        {
          ...input,
          ...toStaffDateColumns(input),
          joiningDate: toDate(input.joiningDate),
        },
        { actorUserId: access.userId, action: 'employee.create', ip },
      );
      return toEmployeeDto(access, created);
    },

    async update(
      access: Access,
      id: string,
      input: EmployeeUpdateInput,
      ip?: string,
    ) {
      const before = await findVisible(access, id);
      if (before.status === 'ARCHIVED') {
        throw new HttpError(
          409,
          'ARCHIVED',
          'Archived employees cannot be edited.',
        );
      }
      if (access.scope !== 'all' && !ownUpdateSchema.safeParse(input).success) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can only change your own contact details.',
        );
      }
      const {
        updatedAt,
        effectiveDate,
        orderRef,
        correction,
        joiningDate,
        ...rest
      } = input;
      if (updatedAt && Date.parse(updatedAt) !== before.updatedAt.getTime()) {
        throw recordChanged();
      }
      assertStaffDates(joiningDate ?? toDay(before.joiningDate)!, {
        ...staffDatesOf(before),
        ...input,
      });
      await assertReferences(input, id);
      const movesLogin =
        input.email !== undefined &&
        (await shouldMoveLogin(access, before, input.email));
      // The reset mail goes there, so a borrowed session must not move it.
      if (movesLogin && before.id === access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Ask another administrator to change your own sign-in email.',
        );
      }
      const { updated, oldLoginEmail } = await repo
        .update(
          before,
          {
            ...rest,
            ...toStaffDateColumns(input),
            ...(joiningDate ? { joiningDate: toDate(joiningDate) } : {}),
          },
          { actorUserId: access.userId, action: 'employee.update', ip },
          {
            effectiveDate: effectiveDate ? toDate(effectiveDate) : undefined,
            orderRef,
            correction,
          },
          movesLogin ? input.email : undefined,
        )
        .catch((error: unknown) => {
          // Someone else took the email after the checks above.
          if (movesLogin && (error as { code?: string }).code === 'P2002') {
            throw loginEmailTaken();
          }
          throw error;
        });
      if (oldLoginEmail) tellLoginEmailChanged?.(oldLoginEmail);
      return toEmployeeDto(access, updated);
    },

    async archive(access: Access, id: string, ip?: string) {
      const before = await findVisible(access, id);
      if (before.id === access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can’t archive your own record.',
        );
      }
      await assertMayRemove(access, id, 'archive');
      if (before.status === 'ARCHIVED') return toEmployeeDto(access, before);
      const archived = await repo.archive(before, {
        actorUserId: access.userId,
        action: 'employee.archive',
        ip,
      });
      return toEmployeeDto(access, archived);
    },

    /** Cannot be undone. The person must have left first. */
    async deleteAccount(access: Access, id: string, ip?: string) {
      const before = await findVisible(access, id);
      await assertMayRemove(access, id, 'delete the account of');
      if (before.status !== 'ARCHIVED') {
        throw new HttpError(
          409,
          'NOT_ARCHIVED',
          'Record this person’s exit first. Only the account of someone who has left can be deleted.',
        );
      }
      if (isAccountDeleted(before)) return toEmployeeDto(access, before);
      const deleted = await repo.deleteAccount(
        before,
        await hashPassword(randomBytes(32).toString('base64')),
        { actorUserId: access.userId, action: 'employee.delete_account', ip },
      );
      return toEmployeeDto(access, deleted);
    },

    async history(access: Access, id: string) {
      await findVisible(access, id);
      return (await repo.history(id)).map(toServiceEventDto);
    },

    async addHistory(
      access: Access,
      id: string,
      input: ServiceHistoryInput,
      ip?: string,
    ) {
      await findForHr(access, id);
      if (input.kind === 'PAST') {
        await assertReferences({
          departmentId: input.departmentId,
          designationId: input.designationId,
        });
      }
      const events = await repo.addHistory(id, input, {
        actorUserId: access.userId,
        action: 'employee.service_history.add',
        ip,
      });
      return events.map(toServiceEventDto);
    },

    async removeHistory(
      access: Access,
      id: string,
      eventId: number,
      ip?: string,
    ) {
      await findForHr(access, id);
      const events = await repo.removeHistory(id, eventId, {
        actorUserId: access.userId,
        action: 'employee.service_history.remove',
        ip,
      });
      return events.map(toServiceEventDto);
    },
  };
}

export type EmployeeService = ReturnType<typeof createEmployeeService>;
