import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APPROVER_CHAIN,
  countCalendarDays,
  countLeaveDays,
  hidePrivateDetails,
  noticeDays,
  yearBalance,
} from '../src/modules/leave/leave.rules.js';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

test('leave days count Monday–Saturday, inclusive; Sundays and holidays are free', () => {
  // 2026-10-12 is a Monday; 2026-10-18 a Sunday.
  assert.equal(countLeaveDays(day('2026-10-12'), day('2026-10-12'), false), 1);
  assert.equal(countLeaveDays(day('2026-10-12'), day('2026-10-18'), false), 6);
  assert.equal(countLeaveDays(day('2026-10-17'), day('2026-10-19'), false), 2);
  assert.equal(countLeaveDays(day('2026-10-18'), day('2026-10-18'), false), 0);
  assert.equal(countLeaveDays(day('2026-10-13'), day('2026-10-13'), true), 0.5);
  assert.equal(countLeaveDays(day('2026-10-18'), day('2026-10-18'), true), 0);
  // 2026-10-02 is Friday (Gandhi Jayanti holiday)
  assert.equal(countLeaveDays(day('2026-10-01'), day('2026-10-03'), false), 2);
  assert.equal(countLeaveDays(day('2026-10-02'), day('2026-10-02'), true), 0);
});

test('approval chain follows the decided roles', () => {
  assert.deepEqual(APPROVER_CHAIN.Faculty, ['HOD', 'HR Admin']);
  assert.deepEqual(APPROVER_CHAIN['Non-Teaching Staff'], ['HR Admin']);
  assert.deepEqual(APPROVER_CHAIN.HOD, ['Principal']);
  assert.deepEqual(APPROVER_CHAIN.Principal, ['Super Admin']);
  assert.equal(APPROVER_CHAIN['Super Admin'], undefined);
});

test('balances count approved and pending days and carry unused days, capped', () => {
  const type = { yearlyQuota: 12, carryForwardMax: 5 };
  const days = {
    approved: new Map([
      [2024, 2], // 10 unused, 5 carried into 2025
      [2025, 16], // 17 entitled, 1 unused, carried into 2026
      [2026, 3],
    ]),
    pending: new Map([[2026, 1.5]]),
  };
  assert.deepEqual(yearBalance(type, days, 2026, 2024), {
    entitled: 13,
    carriedIn: 1,
    used: 3,
    pending: 1.5,
    remaining: 8.5,
  });
  assert.equal(yearBalance(type, days, 2024, 2024).carriedIn, 0);
  assert.equal(yearBalance(type, days, 2025, 2024).carriedIn, 5);
  assert.equal(
    yearBalance({ yearlyQuota: 12, carryForwardMax: 0 }, days, 2026, 2024)
      .entitled,
    12,
  );
  assert.deepEqual(
    yearBalance({ yearlyQuota: null, carryForwardMax: 0 }, days, 2026, 2024),
    { entitled: null, carriedIn: 0, used: 3, pending: 1.5, remaining: null },
  );
});

test('calendar days count every date, Sundays and holidays too', () => {
  assert.equal(countCalendarDays(day('2026-10-02'), day('2026-10-02')), 1);
  assert.equal(countCalendarDays(day('2026-12-01'), day('2027-03-31')), 121);
  // A report period ends at the last moment of its day.
  assert.equal(
    countCalendarDays(day('2026-10-01'), new Date('2026-10-07T23:59:59.999Z')),
    7,
  );
});

test('private leave details are hidden from everyone outside the request', () => {
  const request = {
    employee: { id: 'applicant' },
    leaveType: { code: 'MATERNITY' },
    approverRoles: ['HOD', 'HR Admin'],
    reason: 'Private words',
    referenceNumber: 'CERT-1',
    operationalCoverageNote: 'Handover',
    decisions: [{ step: 0, note: 'Private note' }],
  };
  const sees = (viewer: Parameters<typeof hidePrivateDetails>[1]) =>
    hidePrivateDetails(request, viewer) === request;
  assert.ok(sees({ employeeId: 'applicant', role: 'Faculty' }));
  for (const role of ['HOD', 'HR Admin', 'Principal', 'Super Admin']) {
    assert.ok(sees({ employeeId: 'other', role }), role);
  }
  for (const viewer of [
    null,
    { employeeId: null },
    { employeeId: 'other', role: 'Non-Teaching Staff' },
    { employeeId: 'other', role: 'Faculty' },
  ]) {
    const hidden = hidePrivateDetails(request, viewer);
    assert.doesNotMatch(
      JSON.stringify(hidden),
      /words|CERT|Handover|Private note/,
    );
    assert.equal(typeof hidden.reason, 'string', 'apps expect text here');
    assert.deepEqual(hidden.decisions, [{ step: 0, note: null }]);
  }
  assert.equal(request.reason, 'Private words', 'the original is unchanged');
  const casual = { ...request, leaveType: { code: 'CL' } };
  assert.equal(hidePrivateDetails(casual, null), casual);
});

test('notice closes at 5 pm campus time on the last day', () => {
  const tomorrow = day('2027-03-02');
  const at = (iso: string) => noticeDays(tomorrow, new Date(iso));
  assert.equal(at('2027-03-01T16:59:00+05:30'), 1);
  assert.equal(at('2027-03-01T17:00:00+05:30'), 0);
  // 00:30 campus time is still the previous day in UTC.
  assert.equal(at('2027-03-02T00:30:00+05:30'), 0);
  assert.equal(at('2027-02-28T23:00:00+05:30'), 1);
});
