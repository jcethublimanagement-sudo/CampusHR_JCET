import { campusDay } from '../../common/campus-time.js';
import type {
  CircularAudience,
  StaffCategory,
  Prisma,
} from '../../generated/prisma/client.js';
import type { Access } from '../auth/auth.service.js';
import { hasFullAccess } from '../auth/permissions.js';

// Who a circular is for: staff type plus department. The circular list, the
// single view, alerts, read receipts and counts all take the rule from here.

export interface CircularTarget {
  targetAudience: CircularAudience;
  targetDepartmentId: number | null;
}

/** Someone opening circulars. `scope` is their `circular.manage` scope. */
export interface CircularReader extends Pick<Access, 'scope' | 'departmentId'> {
  staffType: StaffCategory | null;
}

/** Who sends circulars to a department and reads its reports: admins and its HOD. */
export function canManageCircular(
  access: Pick<Access, 'scope' | 'departmentId'>,
  circular: CircularTarget,
): boolean {
  if (access.scope === 'all') return true;
  return (
    access.scope === 'department' &&
    access.departmentId !== null &&
    circular.targetAudience === 'DEPARTMENT' &&
    circular.targetDepartmentId === access.departmentId
  );
}

/** Who wrote a circular, as far as `canChangeCircular` needs to know. */
export interface CircularAuthor {
  createdById: string;
  createdBy?: {
    role?: { name: string };
    employee?: { department?: { id: number } } | null;
  };
}

/**
 * Correct or withdraw. An HOD changes only their own circulars and those of
 * staff in their department, never one from the Principal or HR.
 */
export function canChangeCircular(
  access: Pick<Access, 'scope' | 'departmentId' | 'userId'>,
  circular: CircularTarget & CircularAuthor,
): boolean {
  if (!canManageCircular(access, circular)) return false;
  if (access.scope === 'all' || circular.createdById === access.userId)
    return true;
  const role = circular.createdBy?.role?.name;
  return (
    role !== undefined &&
    role !== 'HR Admin' &&
    !hasFullAccess(role) &&
    circular.createdBy?.employee?.department?.id === access.departmentId
  );
}

/** Published and not past its last day, which counts in full (IST). */
export function isLive(circular: {
  isPublished: boolean;
  expiresAt: Date | null;
}): boolean {
  return (
    circular.isPublished &&
    (circular.expiresAt === null || circular.expiresAt >= campusDay())
  );
}

/** The people a circular is for. */
export function audienceUsers(circular: CircularTarget): Prisma.UserWhereInput {
  switch (circular.targetAudience) {
    case 'ALL':
      return { status: 'ACTIVE' };
    case 'TEACHING_ONLY':
      return {
        status: 'ACTIVE',
        employee: { designation: { category: 'TEACHING' } },
      };
    case 'NON_TEACHING_ONLY':
      return {
        status: 'ACTIVE',
        employee: { designation: { category: 'NON_TEACHING' } },
      };
    case 'DEPARTMENT':
      // No department has id 0: a deleted department leaves nobody.
      return {
        status: 'ACTIVE',
        employee: { departmentId: circular.targetDepartmentId ?? 0 },
      };
  }
}

/** The circulars one person may open: live ones for them, plus any they manage. */
export function visibleCirculars(
  reader: CircularReader,
): Prisma.CircularWhereInput {
  if (reader.scope === 'all') return {};
  const audience: Prisma.CircularWhereInput[] = [{ targetAudience: 'ALL' }];
  if (reader.staffType)
    audience.push({
      targetAudience:
        reader.staffType === 'TEACHING' ? 'TEACHING_ONLY' : 'NON_TEACHING_ONLY',
    });
  const ownDepartment: Prisma.CircularWhereInput[] =
    reader.departmentId === null
      ? []
      : [
          {
            targetAudience: 'DEPARTMENT',
            targetDepartmentId: reader.departmentId,
          },
        ];
  const live: Prisma.CircularWhereInput = {
    isPublished: true,
    AND: [
      { OR: [{ expiresAt: null }, { expiresAt: { gte: campusDay() } }] },
      { OR: [...audience, ...ownDepartment] },
    ],
  };
  return reader.scope === 'department'
    ? { OR: [live, ...ownDepartment] }
    : live;
}
