import { hashPassword } from '../../common/password-hash.js';
import { HttpError } from '../../common/http-error.js';
import { type Access } from '../auth/auth.service.js';
import { hasFullAccess } from '../auth/permissions.js';
import type { PasswordNotice } from '../email/password-notice.js';
import type { UserRepository } from './users.repository.js';
import type { LoginCreateInput, LoginUpdateInput } from './users.schema.js';

export const SUPER_ADMIN = 'Super Admin';
// product/USER_ROLES.md footnote 3: these approve HR's new hires, so HR must
// not be able to give the role or take over such a login.
export const PROTECTED_ROLES = [SUPER_ADMIN, 'Principal', 'HOD'];

const forbidden = (message: string) => new HttpError(403, 'FORBIDDEN', message);
const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);
const notFound = () => new HttpError(404, 'NOT_FOUND', 'Login not found.');

export function createUserService(
  repo: UserRepository,
  tellPasswordChanged?: PasswordNotice,
) {
  async function canManageRole(access: Access, roleName: string) {
    return (
      !PROTECTED_ROLES.includes(roleName) ||
      hasFullAccess(await repo.roleOf(access.userId))
    );
  }

  /** The role, if the acting user may give it. */
  async function assignableRole(access: Access, roleId: number) {
    const role = await repo.findRole(roleId);
    if (!role) throw invalid('Choose a valid role.');
    if (!(await canManageRole(access, role.name))) {
      throw forbidden(
        `Only the Principal or a Super Admin can give the ${role.name} role.`,
      );
    }
    return role;
  }

  return {
    /** Roles the acting user may give. */
    async roles(access: Access) {
      const roles = await repo.roles();
      return hasFullAccess(await repo.roleOf(access.userId))
        ? roles
        : roles.filter((role) => !PROTECTED_ROLES.includes(role.name));
    },

    /** The employee's login, or null when they have none. */
    forEmployee(employeeId: string) {
      return repo.findByEmployee(employeeId);
    },

    async create(access: Access, input: LoginCreateInput, ip?: string) {
      const employee = await repo.findEmployee(input.employeeId);
      if (!employee) throw invalid('Choose a valid employee.');
      if (employee.status !== 'ACTIVE') {
        throw invalid('Archived employees cannot have a login.');
      }
      if (await repo.findByEmployee(input.employeeId)) {
        throw new HttpError(
          409,
          'ALREADY_EXISTS',
          'This employee already has a login.',
        );
      }
      if (await repo.findByEmail(employee.email)) {
        throw new HttpError(
          409,
          'ALREADY_EXISTS',
          `Another login already uses ${employee.email}.`,
        );
      }
      const role = await assignableRole(access, input.roleId);
      return repo.create(
        {
          email: employee.email,
          passwordHash: await hashPassword(input.password),
          roleId: role.id,
          employeeId: input.employeeId,
        },
        { actorUserId: access.userId, action: 'user.create', ip },
      );
    },

    async update(
      access: Access,
      id: string,
      input: LoginUpdateInput,
      ip?: string,
    ) {
      const before = await repo.findById(id);
      if (!before) throw notFound();
      const changesAccess =
        input.roleId !== undefined || input.status !== undefined;
      if (before.id === access.userId && changesAccess) {
        throw forbidden(
          'You can’t change the role or status of your own login.',
        );
      }
      // That page asks for the current password; a borrowed session has none.
      if (before.id === access.userId && input.password) {
        throw forbidden(
          'Use Change password in your profile menu for your own password.',
        );
      }
      if (!(await canManageRole(access, before.role.name))) {
        throw forbidden(
          `Only the Principal or a Super Admin can change ${before.role.name} logins.`,
        );
      }
      if (input.status === 'ACTIVE' && before.employeeId) {
        const employee = await repo.findEmployee(before.employeeId);
        if (employee?.status !== 'ACTIVE') {
          throw invalid('This employee is archived; their login stays off.');
        }
      }
      const role =
        input.roleId === undefined
          ? undefined
          : await assignableRole(access, input.roleId);
      const endSessions =
        input.status === 'INACTIVE' || Boolean(input.password);
      const updated = await repo.update(
        before,
        {
          ...(role ? { roleId: role.id } : {}),
          ...(input.status ? { status: input.status } : {}),
          ...(input.password
            ? { passwordHash: await hashPassword(input.password) }
            : {}),
        },
        {
          actorUserId: access.userId,
          action: 'user.update',
          ip,
          // Signs the person out everywhere when disabled or given a new password.
          endSessions,
        },
      );
      if (input.password) tellPasswordChanged?.(updated.email);
      return updated;
    },
  };
}

export type UserService = ReturnType<typeof createUserService>;
