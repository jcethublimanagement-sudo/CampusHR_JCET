/* Sends the app's real write calls to the backend's real routers, with stub services behind them.
   A wrong path answers 404 and a wrong body 400, which mocked responses never show. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, mock, test } from 'node:test';
import { URL } from 'node:url';
import express from 'express';
import { errorHandler } from '../../backend/src/middleware/error.ts';
import { createAttendanceRouter } from '../../backend/src/modules/attendance/attendance.routes.ts';
import { createExamDutyRouter } from '../../backend/src/modules/exam-duty/exam-duty.routes.ts';
import { createLeaveRouter } from '../../backend/src/modules/leave/leave.routes.ts';
import { createOnDutyRouter } from '../../backend/src/modules/on-duty/on-duty.routes.ts';
import { createWorkAssignmentRouter } from '../../backend/src/modules/work-assignments/work-assignments.routes.ts';
import { attendanceFixtures, attendanceUser } from './attendance-fixtures.mjs';

const id = '11111111-1111-4111-8111-111111111111';
let server, base, reached, lastStatus;
class ApiError extends Error {}
mock.module('../lib/session.ts', {
  exports: {
    ApiError,
    apiFetch: async (path, init = {}) => {
      const response = await globalThis.fetch(`${base}${path}`, {
        ...init,
        headers: { ...init.headers, Authorization: 'Bearer test' },
      });
      lastStatus = `${response.status} ${await response.clone().text()}`;
      return response;
    },
  },
});
const leave = await import('../lib/leave-api.ts');
const work = await import('../lib/work-assignments-api.ts');
const exam = await import('../lib/exam-duty-api.ts');
const duty = await import('../lib/on-duty-api.ts');
const attendance = await import('../lib/attendance-api.ts');

const auth = {
  authenticateAccessToken: async () => ({ userId: id }),
  authorize: async () => ({ userId: id, scope: 'all' }),
};
/** Notes which service method a request reached and with what input. */
const service = new Proxy(
  {},
  {
    get:
      (_target, name) =>
      async (_access, ...input) => {
        reached = { name, input };
        return {};
      },
  },
);
const routers = {
  '/leave': createLeaveRouter,
  '/work-assignments': createWorkAssignmentRouter,
  '/exam-duty': createExamDutyRouter,
  '/on-duty': createOnDutyRouter,
  '/attendance': createAttendanceRouter,
};
before(async () => {
  const app = express().use(express.json());
  for (const [path, create] of Object.entries(routers))
    app.use(path, create(auth, service));
  app.use(errorHandler);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

/** The stub replies with `{}`, so only the request is judged, not how the app reads the reply. */
async function reaches(name, call) {
  reached = undefined;
  lastStatus = 'no request was sent';
  await call().catch(() => undefined);
  assert.equal(reached?.name, name, lastStatus);
  return reached.input;
}

test('the routers are mounted in the real app where this file mounts them', () => {
  const app = readFileSync(
    new URL('../../backend/src/app.ts', import.meta.url),
    'utf8',
  );
  for (const [path, create] of Object.entries(routers))
    assert.match(
      app,
      new RegExp(`'/api/v1${path}',\\s*${create.name}\\(`),
      path,
    );
});

test('every leave decision, application and cancellation is accepted', async () => {
  for (const action of ['approve', 'recommend', 'recommend_coverage', true]) {
    const input = await reaches('decide', () =>
      leave.decideLeaveRequest('real', id, action, 'Agreed'),
    );
    assert.deepEqual(input.slice(0, 3), [id, true, 'Agreed']);
  }
  for (const action of ['reject', false]) {
    const input = await reaches('decide', () =>
      leave.decideLeaveRequest('real', id, action, 'Exam week'),
    );
    assert.deepEqual(input.slice(0, 3), [id, false, 'Exam week']);
  }
  await reaches('apply', () =>
    leave.applyForLeave(
      'real',
      {
        leaveTypeId: 1,
        startDate: '2026-10-22',
        endDate: '2026-10-22',
        halfDay: 'FIRST',
        reason: 'Medical visit',
      },
      { id, role: 'Faculty' },
    ),
  );
  await reaches('cancel', () => leave.cancelLeaveRequest('real', id));
});

test('work is assigned, updated and reviewed with the bodies the server expects', async () => {
  await reaches('createAssignments', () =>
    work.createWorkAssignments({
      title: 'Course file',
      description: 'Prepare the course file.',
      assignedToIds: [id],
      dueDate: '2027-01-10',
    }),
  );
  await reaches('updateStatus', () =>
    work.updateWorkStatus(id, { status: 'SUBMITTED', submissionNotes: 'Done' }),
  );
  for (const [status, decision] of [
    ['COMPLETED', 'APPROVE'],
    ['IN_PROGRESS', 'REQUEST_REVISION'],
  ]) {
    const [, body] = await reaches('reviewAssignment', () =>
      work.reviewWorkAssignment(id, { status, reviewFeedback: 'Noted' }),
    );
    assert.deepEqual(body, { decision, feedback: 'Noted' });
  }
});

test('calls from apps installed before December 2026 still reach the server', async () => {
  const send = (path, method, body) => () =>
    globalThis.fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: 'Bearer test',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  for (const action of ['recommend', 'recommend_coverage']) {
    const input = await reaches(
      'decide',
      send(`/leave/requests/${id}/${action}`, 'PATCH', { note: 'Agreed' }),
    );
    assert.deepEqual(input.slice(0, 3), [id, true, 'Agreed']);
  }
  const [, body] = await reaches(
    'reviewAssignment',
    send(`/work-assignments/${id}/review`, 'POST', {
      status: 'COMPLETED',
      reviewFeedback: 'Noted',
    }),
  );
  assert.deepEqual(body, { decision: 'APPROVE', feedback: 'Noted' });
});

test('exam-duty swaps are requested and decided', async () => {
  await reaches('listSwapColleagues', () => exam.fetchSwapColleagues());
  await reaches('requestSwap', () =>
    exam.requestDutySwap(id, {
      swapWithFacultyId: id,
      reason: 'Valuation duty that day',
    }),
  );
  await reaches('decideSwap', () =>
    exam.decideDutySwap(id, { decision: 'APPROVED' }),
  );
});

test('on-duty is applied for, reviewed, cancelled and given a certificate link', async () => {
  for (const category of ['FDP_WORKSHOP', 'OFFICIAL_COLLEGE_DUTY', 'OTHER'])
    await reaches('apply', () =>
      duty.applyOnDuty({
        category,
        title: 'Workshop',
        description: 'Three-day workshop',
        venue: 'Hubballi',
        startDate: '2027-01-10',
        endDate: '2027-01-12',
      }),
    );
  for (const decision of ['RECOMMEND', 'APPROVE', 'REJECT'])
    await reaches('review', () => duty.reviewOnDuty(id, { decision }));
  await reaches('uploadCertificate', () =>
    duty.uploadOnDutyCertificate(id, 'https://example.edu/certificate'),
  );
  await reaches('cancel', () => duty.cancelOnDuty(id));
});

test('attendance is punched, and corrections are requested, decided and cancelled', async () => {
  const reviewer = {
    ...attendanceUser,
    permissions: [
      ...attendanceUser.permissions,
      'attendance_correction.approve.all',
    ],
  };
  const colleagueId = '99999999-9999-4999-8999-999999999999';
  const correction = {
    ...attendanceFixtures().correction,
    employeeId: colleagueId,
    attendanceId: null,
    reviewedAt: null,
    employee: {
      id: colleagueId,
      employeeCode: 'TEST-FACULTY',
      firstName: 'Test',
      lastName: 'Faculty',
      departmentId: 7,
      department: { name: 'Test Department' },
    },
  };
  await reaches('punch', () =>
    attendance.punchAttendance(reviewer, 'real', 'CHECK_IN'),
  );
  await reaches('requestCorrection', () =>
    attendance.requestAttendanceCorrection(reviewer, 'real', {
      date: '2026-10-21',
      checkIn: '09:00',
      checkOut: '17:00',
      requestedStatus: 'PRESENT',
      reason: 'The machine was offline.',
    }),
  );
  await reaches('reviewCorrection', () =>
    attendance.decideDepartmentCorrection(
      reviewer,
      'real',
      correction,
      'APPROVED',
      '',
    ),
  );
  await reaches('cancelCorrection', () =>
    attendance.cancelAttendanceCorrection(reviewer, 'real', id),
  );
});
