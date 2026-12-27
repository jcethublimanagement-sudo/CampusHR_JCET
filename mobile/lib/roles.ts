import type { AuthUser } from './session';

/**
 * Canonical role names matching `backend/src/modules/auth/permissions.ts`.
 * Always compare against these constants instead of ad-hoc casing variants.
 */
export const ROLES = {
  SUPER_ADMIN: 'Super Admin',
  HR_ADMIN: 'HR Admin',
  PRINCIPAL: 'Principal',
  HOD: 'HOD',
  FACULTY: 'Faculty',
  NON_TEACHING_STAFF: 'Non-Teaching Staff',
} as const;

export type CanonicalRole = (typeof ROLES)[keyof typeof ROLES];

export function isSuperAdmin(
  user: Pick<AuthUser, 'role'> | null | undefined,
): boolean {
  return user?.role === ROLES.SUPER_ADMIN;
}

export function isHrAdmin(
  user: Pick<AuthUser, 'role'> | null | undefined,
): boolean {
  return user?.role === ROLES.HR_ADMIN;
}

export function isPrincipal(
  user: Pick<AuthUser, 'role'> | null | undefined,
): boolean {
  return user?.role === ROLES.PRINCIPAL;
}

export function isHod(
  user: Pick<AuthUser, 'role'> | null | undefined,
): boolean {
  return user?.role === ROLES.HOD;
}

export function isFaculty(
  user: Pick<AuthUser, 'role'> | null | undefined,
): boolean {
  return user?.role === ROLES.FACULTY;
}

export function isNonTeachingStaff(
  user: Pick<AuthUser, 'role'> | null | undefined,
): boolean {
  return user?.role === ROLES.NON_TEACHING_STAFF;
}

/** Executive leadership roles with institution-wide governance scope. */
export function isExecutiveRole(
  user: Pick<AuthUser, 'role'> | null | undefined,
): boolean {
  return isPrincipal(user) || isSuperAdmin(user) || isHrAdmin(user);
}

/** Roles that decide who gets a login. The server applies the same rule. */
export function canDecideAccountRequests(
  user: Pick<AuthUser, 'role'> | null | undefined,
): boolean {
  return isPrincipal(user) || isSuperAdmin(user);
}

/** Management roles allowed to access approval queues. */
export function canAccessApprovals(
  user: Pick<AuthUser, 'role' | 'permissions'> | null | undefined,
): boolean {
  if (!user) return false;
  return isHod(user) || isExecutiveRole(user);
}

/** Takes the HOD step on leave, on-duty and attendance corrections today. */
export function actsAsHod(
  user: Pick<AuthUser, 'role' | 'actingHod'> | null | undefined,
): boolean {
  return isHod(user) || user?.actingHod === true;
}

/** Sees the approval queues; an Acting HOD gets these and nothing else. */
export function canDecideRequests(
  user: Pick<AuthUser, 'role' | 'permissions' | 'actingHod'> | null | undefined,
): boolean {
  return canAccessApprovals(user) || actsAsHod(user);
}

/** Roles that have an academic teaching timetable in the bottom tab bar. */
export function canSeeTimetableTab(
  user: Pick<AuthUser, 'role' | 'permissions'> | null | undefined,
): boolean {
  if (!user) return false;
  if (isNonTeachingStaff(user) || isExecutiveRole(user)) return false;
  return isFaculty(user) || isHod(user);
}

/** Roles that see personal Attendance & Leave tabs in the bottom tab bar. */
export function canSeePersonalAttendanceAndLeaveTabs(
  user: Pick<AuthUser, 'role'> | null | undefined,
): boolean {
  if (!user) return false;
  return isFaculty(user) || isNonTeachingStaff(user);
}
