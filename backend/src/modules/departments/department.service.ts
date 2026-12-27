import { HttpError } from '../../common/http-error.js';
import type { Access } from '../auth/auth.service.js';
import { hasFullAccess } from '../auth/permissions.js';
import type {
  DepartmentRecord,
  DepartmentRepository,
  DesignationRecord,
} from './department.repository.js';

const notFound = () => new HttpError(404, 'NOT_FOUND', 'Department not found.');

// Sign-up, workload limits, AISHE and the reports look these titles up by name.
const BUILT_IN_TITLES = [
  'Principal',
  'Professor',
  'Associate Professor',
  'Assistant Professor',
];

const toDto = ({ hod, ...department }: DepartmentRecord) => ({
  ...department,
  hod: hod && {
    id: hod.id,
    employeeCode: hod.employeeCode,
    name: `${hod.firstName} ${hod.lastName}`,
    // Being named head gives no powers; the login's role does.
    hasHodAccess:
      hod.user?.role?.name === 'HOD' || hasFullAccess(hod.user?.role?.name),
  },
});

export function createDepartmentService(repo: DepartmentRepository) {
  async function findOrThrow(id: number) {
    const department = await repo.findById(id);
    if (!department) throw notFound();
    return department;
  }

  return {
    async list() {
      return (await repo.list()).map(({ department, total, teaching }) => ({
        ...toDto(department),
        staff: { total, teaching, nonTeaching: total - teaching },
      }));
    },

    async get(id: number) {
      return toDto(await findOrThrow(id));
    },

    async create(
      access: Access,
      input: { code: string; name: string },
      ip?: string,
    ) {
      if (await repo.findConflict(input.code, input.name)) {
        throw new HttpError(
          409,
          'ALREADY_EXISTS',
          'A department with this code or name already exists.',
        );
      }
      const created = await repo.create(input, {
        actorUserId: access.userId,
        action: 'department.create',
        ip,
      });
      return toDto(created);
    },

    // The code is fixed after creation: it is part of issued employee IDs.
    async update(
      access: Access,
      id: number,
      input: { name?: string; hodEmployeeId?: string | null },
      ip?: string,
    ) {
      const before = await findOrThrow(id);
      if (input.name && (await repo.findNameConflict(input.name, id))) {
        throw new HttpError(
          409,
          'ALREADY_EXISTS',
          'A department with this name already exists.',
        );
      }
      if (input.hodEmployeeId) {
        const hod = await repo.findEmployee(input.hodEmployeeId);
        if (!hod || hod.departmentId !== id || hod.status !== 'ACTIVE') {
          throw new HttpError(
            400,
            'VALIDATION_ERROR',
            'The HOD must be an active employee of this department.',
          );
        }
      }
      const updated = await repo.update(before, input, {
        actorUserId: access.userId,
        action: 'department.update',
        ip,
      });
      return toDto(updated);
    },

    designations() {
      return repo.designations();
    },

    createDesignation(
      access: Access,
      input: Omit<DesignationRecord, 'id'>,
      ip?: string,
    ) {
      return repo.createDesignation(input, {
        actorUserId: access.userId,
        action: 'designation.create',
        ip,
      });
    },

    async updateDesignation(
      access: Access,
      id: number,
      input: Partial<Omit<DesignationRecord, 'id'>>,
      ip?: string,
    ) {
      const before = await repo.findDesignation(id);
      if (!before) {
        throw new HttpError(404, 'NOT_FOUND', 'Job title not found.');
      }
      const changesMeaning =
        (input.name !== undefined && input.name !== before.name) ||
        (input.category !== undefined && input.category !== before.category);
      if (changesMeaning && BUILT_IN_TITLES.includes(before.name)) {
        throw new HttpError(
          409,
          'BUILT_IN_DESIGNATION',
          `“${before.name}” is used by reports and workload limits, so its name and type can’t change. Add a new title instead.`,
        );
      }
      return repo.updateDesignation(before, input, {
        actorUserId: access.userId,
        action: 'designation.update',
        ip,
      });
    },
  };
}

export type DepartmentService = ReturnType<typeof createDepartmentService>;
