import type { AuthUser } from './session';

// Development only. auth-context loads this file inside `if (__DEV__)`, so it
// must never be imported from anywhere else. The accounts are made up.
const DEMO_PASSWORD = 'demo';

const demoUser = (
  key: string,
  role: string,
  permissions: string[],
): AuthUser => ({
  id: `demo-${key}`,
  email: `${key}@demo.test`,
  role,
  permissions,
  employeeId: `DEMO-${key.toUpperCase()}`,
  departmentId: 1,
  employeeCode: `DEMO-${key.toUpperCase()}`,
  name: `Demo ${role}`,
});

const SELF_SERVICE = ['leave.apply', 'leave.read', 'attendance.check_in'];
const DEMO_ACCOUNTS = [
  demoUser('faculty', 'Faculty', ['timetable.read', ...SELF_SERVICE]),
  demoUser('hod', 'HOD', [
    'timetable.read',
    'timetable.manage',
    'leave.apply',
    'leave.read',
    'leave.approve.department',
    'attendance.read',
  ]),
  demoUser('principal', 'Principal', ['attendance.read', 'leave.read']),
  demoUser('hr', 'HR Admin', ['attendance.read', 'leave.approve.all']),
  demoUser('staff', 'Non-Teaching Staff', SELF_SERVICE),
];

export function findDemoAccount(identifier: string, password: string) {
  if (password !== DEMO_PASSWORD) return undefined;
  const email = identifier.trim().toLowerCase();
  return DEMO_ACCOUNTS.find((account) => account.email === email);
}
