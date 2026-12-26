// The approved permission matrix (product/USER_ROLES.md). Columns follow ROLES.
// A = all, D = own department, O = own records, - = no access.
// test/permissions.test.ts fails if this and the document drift apart.

export const ROLES = [
  'Super Admin',
  'HR Admin',
  'Principal',
  'HOD',
  'Faculty',
  'Non-Teaching Staff',
] as const;
export type RoleName = (typeof ROLES)[number];

/**
 * The Principal has every Super Admin and HR Admin power (decided by JCET on
 * 26 December 2026), on top of the Principal's own approvals.
 */
export const hasFullAccess = (role: string | null | undefined): boolean =>
  role === 'Super Admin' || role === 'Principal';

type Cell = 'A' | 'D' | 'O' | '-';
export type Scope = 'all' | 'department' | 'own';

export const MATRIX: Record<string, [Cell, Cell, Cell, Cell, Cell, Cell]> = {
  'employee.read': ['A', 'A', 'A', 'D', 'O', 'O'],
  'employee.create': ['A', 'A', 'A', '-', '-', '-'],
  'employee.update': ['A', 'A', 'A', 'O', 'O', 'O'],
  'employee.archive': ['A', 'A', 'A', '-', '-', '-'],
  'employee.read_sensitive': ['A', 'A', 'A', 'O', 'O', 'O'],
  'academic_record.manage': ['A', 'A', 'A', 'O', 'O', 'O'],
  'department.read': ['A', 'A', 'A', 'A', 'A', 'A'],
  'department.manage': ['A', 'A', 'A', '-', '-', '-'],
  'attendance.read': ['A', 'A', 'A', 'D', 'O', 'O'],
  'attendance.check_in': ['-', 'O', 'O', 'O', 'O', 'O'],
  'attendance.record': ['A', 'A', 'A', '-', '-', '-'],
  'attendance_settings.manage': ['A', 'A', 'A', '-', '-', '-'],
  'attendance_correction.request': ['-', 'O', 'O', 'O', 'O', 'O'],
  'attendance_correction.approve': ['A', 'A', 'A', 'D', '-', '-'],
  'leave.apply': ['-', 'O', 'O', 'O', 'O', 'O'],
  'leave.read': ['A', 'A', 'A', 'D', 'O', 'O'],
  'leave.cancel': ['-', 'O', 'O', 'O', 'O', 'O'],
  'leave.approve': ['A', 'A', 'A', 'D', '-', '-'],
  'leave_type.manage': ['A', 'A', 'A', '-', '-', '-'],
  'leave_policy.read': ['A', 'A', 'A', 'D', 'O', 'O'],
  'leave_policy.manage': ['A', 'A', 'A', '-', '-', '-'],
  'on_duty.apply': ['-', 'O', 'O', 'O', 'O', 'O'],
  'on_duty.read': ['A', 'A', 'A', 'D', 'O', 'O'],
  'on_duty.approve': ['A', 'A', 'A', 'D', '-', '-'],
  'timetable.read': ['A', 'A', 'A', 'D', 'O', '-'],
  'timetable.manage': ['A', 'A', 'A', 'D', 'O', '-'],
  'workload.read': ['A', 'A', 'A', 'D', 'O', '-'],
  'workload.configure': ['A', '-', 'A', '-', '-', '-'],
  'substitution.read': ['A', '-', 'A', 'D', 'O', '-'],
  'substitution.assign': ['A', '-', 'A', 'D', '-', '-'],
  'exam_duty.read': ['A', 'A', 'A', 'D', 'O', '-'],
  'exam_duty.manage': ['A', 'A', 'A', 'D', '-', '-'],
  'academic_profile.read': ['A', 'A', 'A', 'D', 'O', '-'],
  'academic_profile.update': ['A', 'A', 'A', 'O', 'O', '-'],
  'academic_calendar.read': ['A', 'A', 'A', 'D', 'D', 'D'],
  'academic_calendar.manage': ['A', 'A', 'A', '-', '-', '-'],
  'notification.read': ['O', 'O', 'O', 'O', 'O', 'O'],
  'announcement.send': ['A', 'A', 'A', 'D', '-', '-'],
  'circular.read': ['A', 'A', 'A', 'A', 'A', 'A'],
  'circular.manage': ['A', 'A', 'A', 'D', '-', '-'],
  'work_assignment.read': ['A', 'A', 'A', 'D', 'O', 'O'],
  'work_assignment.assign': ['A', 'A', 'A', 'D', '-', '-'],
  'report.read': ['A', 'A', 'A', 'D', '-', '-'],
  'recruitment.read': ['A', 'A', 'A', 'D', '-', '-'],
  'recruitment.manage': ['A', 'A', 'A', '-', '-', '-'],
  'recruitment.approve': ['-', '-', 'A', 'D', '-', '-'],
  'exit.read': ['A', 'A', 'A', 'D', 'O', 'O'],
  'exit.request': ['-', 'O', 'O', 'O', 'O', 'O'],
  'exit.manage': ['A', 'A', 'A', '-', '-', '-'],
  'exit.clear': ['A', 'A', 'A', 'D', '-', '-'],
  'exit.approve': ['A', '-', 'A', 'D', '-', '-'],
  'appraisal.submit': ['-', '-', '-', 'O', 'O', '-'],
  'appraisal.read': ['-', 'A', 'A', 'D', 'O', '-'],
  'appraisal.review': ['-', '-', 'A', 'D', '-', '-'],
  'helpdesk.create': ['O', 'O', 'O', 'O', 'O', 'O'],
  'helpdesk.manage': ['A', 'A', 'A', '-', '-', '-'],
  'user.manage': ['A', 'A', 'A', '-', '-', '-'],
  'role.manage': ['A', '-', 'A', '-', '-', '-'],
  'settings.manage': ['A', '-', 'A', '-', '-', '-'],
  'audit_log.read': ['A', '-', 'A', '-', '-', '-'],
};

const SCOPE_OF = { A: 'all', D: 'department', O: 'own' } as const;
// Widest first: a wider scope covers the narrower ones.
export const SCOPES: Scope[] = ['all', 'department', 'own'];

/** Permission keys (`resource.action.scope`) granted to a role by default. */
export function defaultGrants(role: RoleName): string[] {
  const column = ROLES.indexOf(role);
  return Object.entries(MATRIX).flatMap(([permission, cells]) => {
    const cell = cells[column]!;
    return cell === '-' ? [] : [`${permission}.${SCOPE_OF[cell]}`];
  });
}

/** The widest scope at which `permission` (`resource.action`) is granted. */
export function widestScope(
  granted: readonly string[],
  permission: string,
): Scope | undefined {
  return SCOPES.find((scope) => granted.includes(`${permission}.${scope}`));
}
