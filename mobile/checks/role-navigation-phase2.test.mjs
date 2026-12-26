import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import process from 'node:process';

process.env.EXPO_OS = 'ios';
globalThis.__DEV__ = true;
globalThis.expo = { EventEmitter: class {} };

const platform = { OS: 'ios' };
mock.module('react-native', {
  exports: { Platform: platform, default: { Platform: platform } },
});
mock.module('expo-constants', { exports: { default: {} } });
mock.module('expo-secure-store', {
  exports: {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
    async getItemAsync() {
      return null;
    },
    async setItemAsync() {},
    async deleteItemAsync() {},
  },
});
mock.module('../lib/api-config.ts', {
  exports: { API_BASE_URL: 'https://api.test/api/v1' },
});

const {
  ROLES,
  actsAsHod,
  canAccessApprovals,
  canDecideRequests,
  canSeePersonalAttendanceAndLeaveTabs,
  canSeeTimetableTab,
  isExecutiveRole,
  isFaculty,
  isHod,
  isNonTeachingStaff,
  isPrincipal,
} = await import('../lib/roles.ts');

const { principalSummaryUnavailable } = await import('../lib/principal-api.ts');

const makeUser = (role, permissions = []) => ({
  id: 'a0000000-0000-4000-8000-000000000001',
  email: 'user@jcethbl.edu.in',
  role,
  permissions,
  employeeId: role === 'Principal' ? null : 'b0000000-0000-4000-8000-000000000001',
  departmentId: role === 'HOD' ? 1 : null,
});

test('ROLES match canonical backend role names exactly', () => {
  assert.equal(ROLES.SUPER_ADMIN, 'Super Admin');
  assert.equal(ROLES.HR_ADMIN, 'HR Admin');
  assert.equal(ROLES.PRINCIPAL, 'Principal');
  assert.equal(ROLES.HOD, 'HOD');
  assert.equal(ROLES.FACULTY, 'Faculty');
  assert.equal(ROLES.NON_TEACHING_STAFF, 'Non-Teaching Staff');
});

test('Faculty navigation shows Home, Timetable, Attendance, Leave, Profile (no Approvals or Workload)', () => {
  const faculty = makeUser(ROLES.FACULTY, ['timetable.read.own', 'leave.read.own']);
  assert.equal(isFaculty(faculty), true);
  assert.equal(canSeeTimetableTab(faculty), true);
  assert.equal(canSeePersonalAttendanceAndLeaveTabs(faculty), true);
  assert.equal(canAccessApprovals(faculty), false);
  assert.equal(isHod(faculty), false);
  assert.equal(isExecutiveRole(faculty), false);
});

test('an Acting HOD gets the approval queues but no other HOD screen', () => {
  const acting = { ...makeUser(ROLES.FACULTY), actingHod: true };
  assert.equal(canDecideRequests(acting), true);
  assert.equal(actsAsHod(acting), true);
  assert.equal(isHod(acting), false);
  assert.equal(canAccessApprovals(acting), false);
  assert.equal(canDecideRequests(makeUser(ROLES.FACULTY)), false);
  assert.equal(canDecideRequests(makeUser(ROLES.HR_ADMIN)), true);
});

test('HOD navigation shows Home, Approvals, Timetable, Workload, Profile', () => {
  const hod = makeUser(ROLES.HOD, ['leave.approve.department', 'timetable.read.department']);
  assert.equal(isHod(hod), true);
  assert.equal(canAccessApprovals(hod), true);
  assert.equal(canSeeTimetableTab(hod), true);
  assert.equal(canSeePersonalAttendanceAndLeaveTabs(hod), false);
  assert.equal(isExecutiveRole(hod), false);
});

test('Principal navigation shows Home, Approvals, Profile (hides Timetable, Attendance, Leave, Workload)', () => {
  const principal = makeUser(ROLES.PRINCIPAL, [
    'leave.approve.all',
    'on_duty.approve.all',
    'report.read.all',
  ]);
  assert.equal(isPrincipal(principal), true);
  assert.equal(isExecutiveRole(principal), true);
  assert.equal(canAccessApprovals(principal), true);
  assert.equal(canSeeTimetableTab(principal), false);
  assert.equal(canSeePersonalAttendanceAndLeaveTabs(principal), false);
  assert.equal(isHod(principal), false);
});

test('Non-Teaching Staff navigation hides Timetable and Approvals, keeps Attendance and Leave', () => {
  const staff = makeUser(ROLES.NON_TEACHING_STAFF, ['attendance.read.own', 'leave.read.own']);
  assert.equal(isNonTeachingStaff(staff), true);
  assert.equal(canSeeTimetableTab(staff), false);
  assert.equal(canSeePersonalAttendanceAndLeaveTabs(staff), true);
  assert.equal(canAccessApprovals(staff), false);
  assert.equal(isExecutiveRole(staff), false);
});

test('principalSummaryUnavailable enforces real session and report.read permission', () => {
  const principal = makeUser(ROLES.PRINCIPAL, ['report.read.all']);
  const faculty = makeUser(ROLES.FACULTY, ['timetable.read.own']);

  assert.equal(principalSummaryUnavailable(principal, 'real-jwt'), null);
  assert.match(
    principalSummaryUnavailable(principal, 'demo-token') ?? '',
    /real executive account/,
  );
  assert.match(
    principalSummaryUnavailable(faculty, 'real-jwt') ?? '',
    /not available/,
  );
  assert.match(
    principalSummaryUnavailable(null, null) ?? '',
    /Sign in/,
  );
});
