import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attendanceWeek,
  campusClock,
  campusDateTime,
  collectAttendancePages,
  summarizeAttendance,
} from '../src/features/attendance/api/attendance-summary.ts';

test('09:00 on campus stays 09:00 after a round trip', () => {
  const sent = campusDateTime('2026-11-04', '09:00');
  assert.equal(sent, '2026-11-04T03:30:00.000Z');
  assert.match(campusClock(sent), /^09:00/);
});

test('attendance rate distinguishes empty results, measured zero, and half days', () => {
  assert.equal(summarizeAttendance([]).rate, null);
  assert.equal(summarizeAttendance([{ status: 'ABSENT' }]).rate, 0);
  assert.deepEqual(
    summarizeAttendance([
      { status: 'PRESENT' },
      { status: 'LATE' },
      { status: 'HALF_DAY' },
      { status: 'ON_LEAVE' },
      { status: 'ABSENT' },
      { status: 'PRESENT' },
    ]),
    {
      present: 3,
      absent: 1,
      onLeave: 1,
      late: 1,
      halfDay: 1,
      onDuty: 0,
      notPunched: 0,
      total: 6,
      rate: 58.3,
    },
  );
  const today = summarizeAttendance([
    { status: 'ON_DUTY' },
    { status: 'ABSENT' },
    { status: 'NOT_PUNCHED' },
  ]);
  assert.equal(today.rate, 50);
  assert.equal(today.notPunched, 1);
  assert.equal(summarizeAttendance([{ status: 'NOT_PUNCHED' }]).rate, null);
  assert.equal(attendanceWeek('2026-12-13')[0], '2026-12-07');
});

test('attendance pagination collects every page and handles empty results', async () => {
  const rows = await collectAttendancePages(async (page) => ({
    data: [{ employeeId: 'a', date: `2026-11-0${page}` }],
    meta: { page, total: 3, totalPages: 3 },
  }));
  assert.deepEqual(
    rows.map((row) => row.date),
    ['2026-11-01', '2026-11-02', '2026-11-03'],
  );
  assert.deepEqual(
    await collectAttendancePages(async (page) => ({
      data: [],
      meta: { page, total: 0, totalPages: 1 },
    })),
    [],
  );
});

test('attendance pagination rejects partial, drifting, and failed responses', async () => {
  await assert.rejects(
    collectAttendancePages(async (page) => ({
      data: [{ employeeId: 'a', date: '2026-11-01' }],
      meta: { page, total: 2, totalPages: 2 },
    })),
    /completely/,
  );
  await assert.rejects(
    collectAttendancePages(async (page) => ({
      data: [],
      meta: { page, total: 5 - page, totalPages: 2 },
    })),
    /changed/,
  );
  await assert.rejects(
    collectAttendancePages(async (page) => {
      if (page === 2) throw new Error('Offline');
      return {
        data: [{ employeeId: 'a', date: '2026-11-01' }],
        meta: { page, total: 2, totalPages: 2 },
      };
    }),
    /Offline/,
  );
});
