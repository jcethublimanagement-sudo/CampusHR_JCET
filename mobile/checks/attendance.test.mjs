import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { attendanceUser, attendanceFixtures } from './attendance-fixtures.mjs';
let calls, fixture, handler;
class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
mock.module('../lib/session.ts', {
  exports: {
    ApiError,
    apiFetch: async (path, init) => {
      calls.push({ path, init });
      return handler(path, init);
    },
  },
});
const api = await import('../lib/attendance-api.ts');
beforeEach(() => {
  calls = [];
  fixture = attendanceFixtures();
  handler = async (path) =>
    globalThis.Response.json(
      path.startsWith('/attendance/corrections?')
        ? { data: [fixture.correction], meta: fixture.meta }
        : path.startsWith('/attendance?')
          ? { data: [fixture.record], meta: fixture.meta }
          : path === '/attendance/settings'
            ? { data: fixture.policy }
            : { data: fixture.record },
    );
});
test('HOD personal month and request list always send their employee filter and UTC boundaries', async () => {
  assert.equal(
    (await api.getAttendanceHistory(attendanceUser, 'real', '2026-10')).length,
    1,
  );
  await api.getAttendanceCorrections(attendanceUser, 'real');
  for (const call of calls)
    assert.equal(
      new globalThis.URL(call.path, 'https://test.invalid').searchParams.get(
        'employeeId',
      ),
      attendanceUser.employeeId,
    );
  const month = new globalThis.URL(calls[0].path, 'https://test.invalid');
  assert.equal(month.searchParams.get('startDate'), '2026-10-01');
  assert.equal(month.searchParams.get('endDate'), '2026-10-31');
  assert.equal(
    (await api.getAttendancePolicy(attendanceUser, 'real')).gracePeriodMinutes,
    15,
  );
});
test('on duty and worked-out days without an id load, but on duty cannot be requested', async () => {
  for (const change of [
    { status: 'ON_DUTY' },
    { status: 'ABSENT', id: null, source: null, checkIn: null, checkOut: null },
    {
      status: 'NOT_PUNCHED',
      id: null,
      source: null,
      checkIn: null,
      checkOut: null,
    },
  ]) {
    const record = { ...fixture.record, ...change };
    handler = async () =>
      globalThis.Response.json({ data: [record], meta: fixture.meta });
    const [day] = await api.getAttendanceHistory(
      attendanceUser,
      'real',
      '2026-10',
    );
    assert.equal(day.status, change.status);
  }
  assert.equal(api.requestableStatuses.includes('ON_DUTY'), false);
});
test('attendance reads and punches ask for every status and worked-out day', async () => {
  const date = '2026-10-21';
  await api.getAttendanceToday(attendanceUser, 'real', date);
  await api.getAttendanceHistory(attendanceUser, 'real', '2026-10');
  // Only the request matters here, not whether the fixture confirms it.
  await api
    .punchAttendance(attendanceUser, 'real', 'CHECK_IN', date)
    .catch(() => {});
  assert.equal(calls.length, 3);
  for (const { path } of calls)
    assert.equal(
      new globalThis.URL(path, 'https://test.invalid').searchParams.get(
        'workedOut',
      ),
      'true',
      path,
    );
});
test('no employee, demo, missing permission and signed-out callers never call attendance endpoints', async () => {
  for (const [user, token] of [
    [null, null],
    [{ ...attendanceUser, employeeId: null }, 'real'],
    [{ ...attendanceUser, permissions: [] }, 'real'],
    [attendanceUser, 'demo-real'],
  ]) {
    for (const load of [
      (u, t) => api.getAttendanceToday(u, t),
      (u, t) => api.getAttendanceHistory(u, t, '2026-10'),
      api.getAttendanceCorrections,
      api.getAttendancePolicy,
      (u, t) => api.punchAttendance(u, t, 'CHECK_IN'),
    ])
      await assert.rejects(load(user, token));
  }
  assert.deepEqual(calls, []);
});
test('foreign records, wrong month/date/page and malformed responses are refused', async () => {
  fixture.record.employeeId = attendanceUser.id;
  await assert.rejects(
    api.getAttendanceToday(attendanceUser, 'real', '2026-10-21'),
    /another employee/,
  );
  await assert.rejects(
    api.getAttendanceHistory(attendanceUser, 'real', '2026-10'),
    /another employee/,
  );
  fixture.correction.employeeId = attendanceUser.id;
  await assert.rejects(
    api.getAttendanceCorrections(attendanceUser, 'real'),
    /another employee/,
  );
  fixture = attendanceFixtures();
  await assert.rejects(
    api.getAttendanceToday(attendanceUser, 'real', '2026-10-22'),
    /day changed/,
  );
  await assert.rejects(
    api.getAttendanceHistory(attendanceUser, 'real', '2026-09'),
    /outside/,
  );
  await assert.rejects(
    api.getAttendanceCorrections(attendanceUser, 'real', 2),
    /another request page/,
  );
  handler = async () => globalThis.Response.json({ data: [{}] });
  await assert.rejects(
    api.getAttendanceHistory(attendanceUser, 'real', '2026-10'),
  );
});
test('null today and empty history are real empty states, not absence', async () => {
  handler = async (path) =>
    globalThis.Response.json(
      path.startsWith('/attendance/today')
        ? { data: null }
        : { data: [], meta: { ...fixture.meta, total: 0 } },
    );
  assert.equal(await api.getAttendanceToday(attendanceUser, 'real'), null);
  assert.deepEqual(
    await api.getAttendanceHistory(attendanceUser, 'real', '2026-10'),
    [],
  );
});
test('punches use explicit dated MOBILE actions and validate server confirmation', async () => {
  fixture.record.date = '2026-10-21T00:00:00.000Z';
  await api.punchAttendance(attendanceUser, 'real', 'CHECK_OUT', '2026-10-21');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    source: 'MOBILE',
    action: 'CHECK_OUT',
    date: '2026-10-21',
  });
  assert.ok(calls[0].init.signal);
  fixture.record.checkOut = null;
  await assert.rejects(
    api.punchAttendance(attendanceUser, 'real', 'CHECK_OUT', '2026-10-21'),
    /did not confirm/,
  );
});
test('in-flight writes are guarded synchronously without automatically resending an ambiguous POST', async () => {
  let resolve;
  handler = () =>
    new Promise((done) => {
      resolve = done;
    });
  const first = api.punchAttendance(
    attendanceUser,
    'real',
    'CHECK_IN',
    '2026-10-21',
  );
  await assert.rejects(
    api.punchAttendance(attendanceUser, 'real', 'CHECK_IN', '2026-10-21'),
    /still pending/,
  );
  assert.equal(calls.length, 1);
  resolve(globalThis.Response.json({ data: fixture.record }));
  await first;
  handler = async () => {
    throw new TypeError('Response lost');
  };
  await assert.rejects(
    api.punchAttendance(attendanceUser, 'real', 'CHECK_IN', '2026-10-21'),
    /Response lost/,
  );
  assert.equal(calls.length, 2);
});
test('correction validation rejects bad calendar/time, reversed times, future dates and short reasons', () => {
  const input = {
    date: '2026-10-01',
    checkIn: '09:00',
    checkOut: '17:00',
    requestedStatus: 'PRESENT',
    reason: 'Correct missing device record.',
  };
  for (const patch of [
    { date: '2026-02-30' },
    { date: '2099-01-01' },
    { checkIn: '99:00' },
    { checkOut: '08:00' },
    { checkIn: '' },
    { reason: 'x' },
  ])
    assert.equal(
      api.correctionInputSchema.safeParse({ ...input, ...patch }).success,
      false,
    );
});
test('correction writes send UTC timestamps, require PENDING and never claim attendance approval', async () => {
  const input = {
    date: '2026-10-01',
    checkIn: '09:00',
    checkOut: '17:00',
    requestedStatus: 'PRESENT',
    reason: ' Correct missing device record. ',
  };
  handler = async (_path, init) => {
    const body = JSON.parse(init.body);
    return globalThis.Response.json({
      data: {
        ...fixture.correction,
        date: `${body.date}T00:00:00.000Z`,
        reason: body.reason,
        requestedCheckIn: body.requestedCheckIn,
        requestedCheckOut: body.requestedCheckOut,
        requestedStatus: body.requestedStatus,
      },
    });
  };
  const result = await api.requestAttendanceCorrection(
    attendanceUser,
    'real',
    input,
  );
  assert.equal(result.status, 'PENDING');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    date: input.date,
    // 09:00–17:00 IST on the form is sent as the exact UTC instants.
    requestedCheckIn: '2026-10-01T03:30:00.000Z',
    requestedCheckOut: '2026-10-01T11:30:00.000Z',
    requestedStatus: 'PRESENT',
    reason: input.reason.trim(),
  });
});
test('server refusals differ from uncertain failures, and reads never fall back to demo records', async () => {
  for (const status of [400, 401, 403, 409])
    assert.equal(
      api.uncertainWrite(new ApiError(status, 'FAIL', 'Refused')),
      false,
    );
  for (const error of [
    new TypeError('Offline'),
    new ApiError(500, 'FAIL', 'Error'),
  ]) {
    assert.equal(api.uncertainWrite(error), true);
    handler = async () => {
      throw error;
    };
    await assert.rejects(
      api.getAttendanceHistory(attendanceUser, 'real', '2026-10'),
    );
  }
});
test('calendar month arithmetic and recorded duration do not depend on phone timezone', () => {
  assert.deepEqual(api.monthRange('2028-02'), {
    startDate: '2028-02-01',
    endDate: '2028-02-29',
  });
  assert.equal(api.shiftMonth('2026-12', 1), '2027-01');
  assert.equal(
    // 22:00 UTC is already 03:30 the next morning on campus (IST).
    api.attendanceDay(new Date('2026-10-21T22:00:00Z')),
    '2026-10-22',
  );
  assert.equal(api.recordedDuration(fixture.record), '8h 0m');
  assert.equal(
    api.recordedDuration({ ...fixture.record, checkOut: null }),
    null,
  );
});

test('department correction queues and decisions verify scope, status, and missing attendance', async () => {
  const reviewer = {
    ...attendanceUser,
    permissions: [
      ...attendanceUser.permissions,
      'attendance_correction.approve.department',
    ],
  };
  const colleagueId = '99999999-9999-4999-8999-999999999999';
  const correction = {
    ...fixture.correction,
    employeeId: colleagueId,
    attendanceId: null,
    reviewedAt: null,
    employee: {
      id: colleagueId,
      employeeCode: 'TEST-FACULTY',
      firstName: 'Test',
      lastName: 'Faculty',
      departmentId: reviewer.departmentId,
      department: { name: 'Test Department' },
    },
  };
  handler = async (path) =>
    globalThis.Response.json(
      path.startsWith('/attendance/corrections?')
        ? { data: [correction], meta: fixture.meta }
        : path.startsWith('/attendance?')
          ? { data: [] }
          : { data: { ...correction, status: 'REJECTED' } },
    );
  assert.equal(
    (await api.getDepartmentCorrections(reviewer, 'real', 'PENDING')).meta
      .total,
    1,
  );
  assert.equal(
    await api.getCorrectionAttendance(reviewer, 'real', correction),
    null,
  );
  const decision = await api.decideDepartmentCorrection(
    reviewer,
    'real',
    correction,
    'REJECTED',
    ' Missing evidence ',
  );
  assert.equal(decision.status, 'REJECTED');
  assert.equal(calls[2].init.method, 'PATCH');
  assert.deepEqual(JSON.parse(calls[2].init.body), {
    status: 'REJECTED',
    reviewNote: 'Missing evidence',
  });
  await assert.rejects(
    api.getDepartmentCorrections(reviewer, 'real', 'APPROVED'),
    /different attendance queue/,
  );
  correction.employee.departmentId += 1;
  await assert.rejects(
    api.getDepartmentCorrections(reviewer, 'real', 'PENDING'),
    /outside your department/,
  );
  await assert.rejects(
    api.decideDepartmentCorrection(
      reviewer,
      'real',
      correction,
      'APPROVED',
      '',
    ),
    /outside your department/,
  );
  await assert.rejects(
    api.getDepartmentCorrections(attendanceUser, 'real', 'PENDING'),
    /unavailable/,
  );
  assert.equal(calls.length, 5);
});

test('HR Admin and the Principal review every department, but never their own request', async () => {
  const colleagueId = '99999999-9999-4999-8999-999999999999';
  const correction = {
    ...fixture.correction,
    employeeId: colleagueId,
    attendanceId: null,
    reviewedAt: null,
    employee: {
      id: colleagueId,
      employeeCode: 'TEST-FACULTY',
      firstName: 'Test',
      lastName: 'Faculty',
      departmentId: 7,
      department: { name: 'Another Department' },
    },
  };
  handler = async (path) =>
    globalThis.Response.json(
      path.startsWith('/attendance/corrections?')
        ? { data: [correction], meta: fixture.meta }
        : { data: { ...correction, status: 'APPROVED' } },
    );
  const grant = 'attendance_correction.approve.all';
  for (const reviewer of [
    { ...attendanceUser, role: 'HR Admin', permissions: [grant] },
    { ...attendanceUser, role: 'Principal', permissions: [grant] },
    {
      ...attendanceUser,
      role: 'Super Admin',
      employeeId: null,
      departmentId: null,
      permissions: [grant],
    },
  ]) {
    assert.equal(api.canReviewDepartmentCorrections(reviewer, 'real'), true);
    const queue = await api.getDepartmentCorrections(
      reviewer,
      'real',
      'PENDING',
    );
    assert.equal(queue.data.length, 1);
    const decided = await api.decideDepartmentCorrection(
      reviewer,
      'real',
      correction,
      'APPROVED',
      '',
    );
    assert.equal(decided.status, 'APPROVED');
  }
  const hr = { ...attendanceUser, role: 'HR Admin', permissions: [grant] };
  assert.equal(api.canReviewDepartmentCorrections(hr, 'demo-token'), false);
  assert.equal(api.canReviewDepartmentCorrections(hr, null), false);
  const before = calls.length;
  await assert.rejects(
    api.decideDepartmentCorrection(
      { ...hr, employeeId: colleagueId },
      'real',
      correction,
      'APPROVED',
      '',
    ),
    /Someone else must decide/,
  );
  await assert.rejects(
    api.decideDepartmentCorrection(
      hr,
      'real',
      { ...correction, canDecide: false },
      'APPROVED',
      '',
    ),
    /Someone else must decide/,
  );
  assert.equal(calls.length, before);
});

test('the stored day sent with a correction is used, so an Acting HOD sees the teacher and not themselves', async () => {
  const colleagueId = '99999999-9999-4999-8999-999999999999';
  const actingHod = {
    ...attendanceUser,
    role: 'Faculty',
    actingHod: true,
    permissions: [
      'attendance.read.own',
      'attendance_correction.approve.department',
    ],
  };
  const correction = (attendance) => ({
    ...fixture.correction,
    employeeId: colleagueId,
    attendanceId: null,
    reviewedAt: null,
    employee: {
      id: colleagueId,
      employeeCode: 'TEST-FACULTY',
      firstName: 'Test',
      lastName: 'Faculty',
      departmentId: actingHod.departmentId,
      department: { name: 'Test Department' },
    },
    attendance,
  });
  const late = {
    status: 'LATE',
    checkIn: '2026-10-21T04:30:00.000Z',
    checkOut: null,
  };
  for (const stored of [late, null]) {
    handler = async () =>
      globalThis.Response.json({
        data: [correction(stored)],
        meta: fixture.meta,
      });
    const { data } = await api.getDepartmentCorrections(
      actingHod,
      'real',
      'PENDING',
    );
    const before = calls.length;
    assert.deepEqual(
      await api.getCorrectionAttendance(actingHod, 'real', data[0]),
      stored,
    );
    assert.equal(calls.length, before, 'no second attendance request');
  }
});
