import assert from 'node:assert/strict';
import test from 'node:test';
import { createMemoryAttendanceRepository } from './attendance-memory.js';
import { campusDay } from '../src/common/campus-time.js';
import { correctionRequestSchema } from '../src/modules/attendance/attendance.schema.js';
import { createAttendanceService } from '../src/modules/attendance/attendance.service.js';

test('punch records check-in and check-out with correct statuses', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);

  const facultyAccess = {
    userId: 'user-1',
    role: 'Faculty',
    scope: 'own' as const,
    employeeId: 'emp-1',
    departmentId: 1,
    permissions: new Set(['attendance.read', 'attendance.check_in']),
  };

  // 1. Initial Punch In
  const checkIn = await service.punch(facultyAccess, { source: 'WEB' });
  assert.equal(checkIn.employeeId, 'emp-1');
  assert.ok(checkIn.checkIn);
  assert.ok(!checkIn.checkOut);
  assert.ok(['PRESENT', 'LATE'].includes(checkIn.status));

  // 2. Fetch today
  const todayRec = await service.today(facultyAccess);
  assert.equal(todayRec?.id, checkIn.id);

  // 3. Second Punch (Check-Out)
  const checkOut = await service.punch(facultyAccess, { source: 'WEB' });
  assert.ok(checkOut.checkOut);
});

test('attendance requires a linked employee record', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);

  const adminWithoutEmployee = {
    userId: 'admin-1',
    role: 'Super Admin',
    scope: 'all' as const,
    employeeId: null,
    departmentId: null,
    permissions: new Set(['attendance.check_in']),
  };

  await assert.rejects(
    () => service.punch(adminWithoutEmployee, { source: 'WEB' }),
    { message: 'Only staff linked to an employee record can punch in/out.' },
  );
});

test('a correction must end after it starts, also when an old one is approved', async () => {
  const reversed = {
    date: '2026-10-19',
    requestedCheckIn: '2026-10-19T11:30:00.000Z',
    requestedCheckOut: '2026-10-19T03:30:00.000Z',
    requestedStatus: 'PRESENT' as const,
    reason: 'Biometric device was offline',
  };
  const parsed = correctionRequestSchema.safeParse(reversed);
  assert.equal(
    parsed.error?.issues[0]?.message,
    'Check-out must be later than check-in.',
  );
  assert.ok(
    correctionRequestSchema.safeParse({ ...reversed, requestedCheckIn: null })
      .success,
  );

  // Saved before the rule existed.
  const service = createAttendanceService(createMemoryAttendanceRepository());
  const applicant = {
    userId: 'user-1',
    scope: 'own' as const,
    employeeId: 'emp-1',
    departmentId: 1,
  };
  const hod = {
    userId: 'hod-1',
    scope: 'department' as const,
    employeeId: 'emp-hod',
    departmentId: 1,
  };
  const old = await service.requestCorrection(applicant, reversed);
  await assert.rejects(
    service.reviewCorrection(hod, old.id, { status: 'APPROVED' }),
    { code: 'INVALID_TIMES' },
  );
  const rejected = await service.reviewCorrection(hod, old.id, {
    status: 'REJECTED',
  });
  assert.equal(rejected.status, 'REJECTED');
});

test('HR cannot record impossible times', async () => {
  const service = createAttendanceService(createMemoryAttendanceRepository());
  const hr = {
    userId: 'hr-1',
    scope: 'all' as const,
    employeeId: 'emp-hr',
    departmentId: null,
  };
  const record = (date: string, checkIn?: string, checkOut?: string) =>
    service.manualRecord(hr, {
      employeeId: 'emp-1',
      date,
      checkIn,
      checkOut,
      status: 'PRESENT',
    });
  const soon = new Date(Date.now() + 60_000).toISOString();
  const impossible: [[string, string?, string?], RegExp][] = [
    [['2099-01-01'], /future/],
    [['2026-12-01', '2026-11-01T04:00:00Z'], /same date/],
    [['2026-12-01', '2026-12-01T11:30:00Z', '2026-12-01T03:30:00Z'], /before/],
    [
      [campusDay(soon).toISOString().slice(0, 10), soon],
      /not happened yet|future/,
    ],
  ];
  for (const [bad, message] of impossible)
    await assert.rejects(record(bad[0], bad[1], bad[2]), message);
  await record('2026-12-01', '2026-12-01T03:30:00Z', '2026-12-01T11:30:00Z');
});

test('requesting and reviewing an attendance correction updates attendance', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);

  const facultyAccess = {
    userId: 'user-1',
    role: 'Faculty',
    scope: 'own' as const,
    employeeId: 'emp-1',
    departmentId: 1,
    permissions: new Set(['attendance_correction.request', 'attendance.read']),
  };

  const hodAccess = {
    userId: 'hod-1',
    role: 'HOD',
    scope: 'department' as const,
    employeeId: 'emp-hod',
    departmentId: 1,
    permissions: new Set(['attendance_correction.approve', 'attendance.read']),
  };

  // 1. Request correction
  const corr = await service.requestCorrection(facultyAccess, {
    date: '2026-10-18',
    requestedCheckIn: '2026-10-18T09:05:00.000Z',
    requestedCheckOut: '2026-10-18T17:05:00.000Z',
    requestedStatus: 'PRESENT',
    reason: 'Biometric device was offline',
  });
  assert.equal(corr.status, 'PENDING');
  assert.equal(corr.employeeId, 'emp-1');

  // Nobody approves their own, whatever their role.
  await assert.rejects(
    service.reviewCorrection({ ...facultyAccess, scope: 'all' }, corr.id, {
      status: 'APPROVED',
    }),
    { status: 403 },
  );

  // 2. Approve correction
  const approved = await service.reviewCorrection(hodAccess, corr.id, {
    status: 'APPROVED',
    reviewNote: 'Approved as per manual register',
  });
  assert.equal(approved.status, 'APPROVED');

  // 3. Verify attendance record is created/applied
  const applied = await repo.findByEmployeeAndDate(
    'emp-1',
    new Date('2026-10-18T00:00:00Z'),
  );
  assert.ok(applied);
  assert.equal(applied.status, 'PRESENT');
  assert.equal(applied.source, 'MANUAL');
});
