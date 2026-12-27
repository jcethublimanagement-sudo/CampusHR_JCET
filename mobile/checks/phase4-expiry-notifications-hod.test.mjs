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

const { homeNotificationRoute } = await import('../lib/home-api.ts');
const { ROLES } = await import('../lib/roles.ts');
const {
  getDepartmentAttendanceCorrections,
  reviewAttendanceCorrection,
} = await import('../lib/attendance-api.ts');
const { departmentAccess } = await import('../lib/hod-api.ts');
const { coverageUnavailable } = await import('../lib/substitution-api.ts');

const facultyUser = {
  id: 'a0000000-0000-4000-8000-000000000011',
  email: 'faculty@jcethbl.edu.in',
  role: ROLES.FACULTY,
  permissions: [
    'leave.read.own',
    'attendance.read.own',
    'timetable.read.own',
    'substitution.read.own',
    'on_duty.read.own',
    'exam_duty.read.own',
    'work_assignment.read.own',
    'academic_calendar.read.department',
    'circular.read.all',
    'notification.read.own',
  ],
  employeeId: 'b0000000-0000-4000-8000-000000000011',
  departmentId: 1,
};

const hodUser = {
  id: 'a0000000-0000-4000-8000-000000000012',
  email: 'hod@jcethbl.edu.in',
  role: ROLES.HOD,
  permissions: [
    'leave.read.department',
    'leave.approve.department',
    'attendance.read.department',
    'attendance_correction.approve.department',
    'on_duty.read.department',
    'on_duty.approve.department',
    'timetable.read.department',
    'substitution.read.department',
    'substitution.assign.department',
    'work_assignment.read.department',
    'work_assignment.assign.department',
    'workload.read.department',
    'notification.read.own',
  ],
  employeeId: 'b0000000-0000-4000-8000-000000000012',
  departmentId: 1,
};

const principalUser = {
  id: 'a0000000-0000-4000-8000-000000000013',
  email: 'principal@jcethbl.edu.in',
  role: ROLES.PRINCIPAL,
  permissions: [
    'leave.read.all',
    'leave.approve.all',
    'attendance.read.all',
    'on_duty.read.all',
    'on_duty.approve.all',
    'exam_duty.read.all',
    'work_assignment.read.all',
    'work_assignment.assign.all',
    'academic_calendar.read.all',
    'circular.read.all',
    'notification.read.own',
  ],
  employeeId: null,
  departmentId: null,
};

const staffUser = {
  id: 'a0000000-0000-4000-8000-000000000014',
  email: 'staff@jcethbl.edu.in',
  role: ROLES.NON_TEACHING_STAFF,
  permissions: [
    'leave.read.own',
    'attendance.read.own',
    'on_duty.read.own',
    'work_assignment.read.own',
    'academic_calendar.read.department',
    'circular.read.all',
    'notification.read.own',
  ],
  employeeId: 'b0000000-0000-4000-8000-000000000014',
  departmentId: 2,
};

test('homeNotificationRoute blocks signed-out users and unsafe URLs', () => {
  assert.equal(homeNotificationRoute('/leave', null), null);
  assert.equal(homeNotificationRoute('https://evil.example/leave', facultyUser), null);
  assert.equal(homeNotificationRoute('//evil.example', facultyUser), null);
  assert.equal(homeNotificationRoute('/unknown-route', facultyUser), null);
});

test('homeNotificationRoute maps role-appropriate screens and enforces restrictions', () => {
  const reqId = 'c0000000-0000-4000-8000-000000000099';

  // Faculty
  assert.equal(homeNotificationRoute('/leave', facultyUser), '/(tabs)/leave');
  assert.equal(
    homeNotificationRoute(`/leave?tab=requests&request=${reqId}`, facultyUser),
    `/leave/${reqId}`,
  );
  assert.equal(homeNotificationRoute('/attendance', facultyUser), '/(tabs)/attendance');
  const acting = {
    ...facultyUser,
    actingHod: true,
    permissions: [
      ...facultyUser.permissions,
      'attendance_correction.approve.department',
    ],
  };
  assert.equal(homeNotificationRoute('/attendance', acting), '/(tabs)/attendance');
  assert.equal(
    homeNotificationRoute('/attendance?view=corrections', acting),
    '/(tabs)/approvals?category=ATTENDANCE',
  );
  assert.equal(homeNotificationRoute('/substitution', facultyUser), '/(tabs)/timetable');
  assert.equal(homeNotificationRoute('/exam-duty', facultyUser), '/exam-duty');
  assert.equal(homeNotificationRoute('/on-duty', facultyUser), '/on-duty');
  assert.equal(homeNotificationRoute('/work-assignments', facultyUser), '/work-assignments');
  // Links that name one request open it; a malformed id falls back to the list.
  const id = 'b0000000-0000-4000-8000-000000000123';
  assert.equal(homeNotificationRoute(`/on-duty?request=${id}`, facultyUser), `/on-duty?request=${id}`);
  assert.equal(
    homeNotificationRoute(`/work-assignments?assignment=${id}`, facultyUser),
    `/work-assignments?assignment=${id}`,
  );
  assert.equal(homeNotificationRoute('/on-duty?request=../../x', facultyUser), '/on-duty');
  assert.equal(homeNotificationRoute('/documents', facultyUser), null);
  assert.equal(homeNotificationRoute('/academic-calendar', facultyUser), '/calendar');
  assert.equal(homeNotificationRoute('/circulars', facultyUser), '/circulars');

  // HOD
  assert.equal(homeNotificationRoute('/leave', hodUser), '/(tabs)/approvals');
  assert.equal(
    homeNotificationRoute('/attendance', hodUser),
    '/(tabs)/approvals?category=ATTENDANCE',
  );
  assert.equal(homeNotificationRoute('/substitution', hodUser), '/leave/coverage');

  // Principal (even with employeeId: null)
  assert.equal(homeNotificationRoute('/leave', principalUser), '/(tabs)/approvals');
  assert.equal(homeNotificationRoute('/on-duty', principalUser), '/on-duty');
  assert.equal(homeNotificationRoute('/attendance', principalUser), null);
  assert.equal(homeNotificationRoute('/timetable', principalUser), null);
  assert.equal(homeNotificationRoute('/documents', principalUser), null);

  // Non-Teaching Staff (teaching routes blocked!)
  assert.equal(homeNotificationRoute('/attendance', staffUser), '/(tabs)/attendance');
  assert.equal(homeNotificationRoute('/leave', staffUser), '/(tabs)/leave');
  assert.equal(homeNotificationRoute('/timetable', staffUser), null);
  assert.equal(homeNotificationRoute('/substitution', staffUser), null);
  assert.equal(homeNotificationRoute('/exam-duty', staffUser), null);
});

test('HOD Action Center helpers enforce role, department link, and permission boundaries', async () => {
  // departmentAccess requires HOD + departmentId
  assert.equal(departmentAccess(hodUser, 'workload.read'), 1);
  assert.throws(() => departmentAccess(facultyUser, 'workload.read'));
  assert.throws(() => departmentAccess(principalUser, 'workload.read'));
  assert.throws(() =>
    departmentAccess({ ...hodUser, departmentId: null }, 'workload.read'),
  );

  // coverageUnavailable blocks Faculty, Staff, Principal without assign.all, and unlinked HOD
  assert.equal(coverageUnavailable(hodUser, 'real-jwt'), null);
  assert.notEqual(coverageUnavailable(facultyUser, 'real-jwt'), null);
  assert.notEqual(coverageUnavailable(staffUser, 'real-jwt'), null);
  assert.notEqual(
    coverageUnavailable({ ...hodUser, departmentId: null }, 'real-jwt'),
    null,
  );

  // Attendance correction review & list enforce permissions
  await assert.rejects(
    getDepartmentAttendanceCorrections(
      { ...facultyUser, permissions: ['leave.read.own'] },
      'real-jwt',
      { status: 'PENDING' },
    ),
    /permission/,
  );
  await assert.rejects(
    reviewAttendanceCorrection(
      facultyUser,
      'real-jwt',
      'c0000000-0000-4000-8000-000000000001',
      { status: 'APPROVED' },
    ),
    /permission/,
  );
});
