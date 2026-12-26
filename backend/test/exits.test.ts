import assert from 'node:assert/strict';
import test from 'node:test';
import {
  effectiveApprover,
  mayDecide,
  maySeeReason,
  noticeOf,
  requiredApprover,
  type ExitFacts,
  type Viewer,
} from '../src/modules/exits/exits.rules.js';

const CSE = 1;
const ME = 2;

const facts = (changes: Partial<ExitFacts> = {}): ExitFacts => ({
  type: 'RESIGNATION',
  approver: 'HOD_OR_PRINCIPAL',
  raisedById: 'u-leaver',
  employee: {
    id: 'e-leaver',
    departmentId: CSE,
    loginRole: 'Faculty',
    isHod: false,
  },
  ...changes,
});
const viewer = (changes: Partial<Viewer> = {}): Viewer => ({
  userId: 'u-viewer',
  employeeId: 'e-viewer',
  departmentId: CSE,
  role: 'Faculty',
  scope: 'own',
  ...changes,
});
const superAdmin = viewer({
  role: 'Super Admin',
  scope: 'all',
  employeeId: null,
  departmentId: null,
});
const hrAdmin = viewer({ role: 'HR Admin', scope: 'all' });
const principal = viewer({ role: 'Principal', scope: 'all' });
const hod = viewer({ role: 'HOD', scope: 'department' });
const otherHod = viewer({ role: 'HOD', scope: 'department', departmentId: ME });

test('the approver follows the leaver’s login, HOD post and exit type', () => {
  const cases = [
    ['Faculty', 'HOD_OR_PRINCIPAL', 'PRINCIPAL'],
    ['Non-Teaching Staff', 'HOD_OR_PRINCIPAL', 'PRINCIPAL'],
    [undefined, 'HOD_OR_PRINCIPAL', 'PRINCIPAL'],
    ['HOD', 'PRINCIPAL', 'PRINCIPAL'],
    ['HR Admin', 'PRINCIPAL', 'PRINCIPAL'],
    ['Super Admin', 'PRINCIPAL', 'PRINCIPAL'],
    ['Principal', 'SUPER_ADMIN', 'SUPER_ADMIN'],
  ] as const;
  for (const [loginRole, usual, termination] of cases) {
    for (const type of [
      'RESIGNATION',
      'RETIREMENT',
      'CONTRACT_END',
      'DEATH',
    ] as const) {
      assert.equal(
        requiredApprover(type, { loginRole, isHod: false }),
        usual,
        `${loginRole} ${type}`,
      );
    }
    assert.equal(
      requiredApprover('TERMINATION', { loginRole, isHod: false }),
      termination,
      `${loginRole} TERMINATION`,
    );
  }
  assert.equal(
    requiredApprover('RESIGNATION', { loginRole: 'Faculty', isHod: true }),
    'PRINCIPAL',
    'an HOD post without the HOD login',
  );
});

test('the stricter of the stored and current approver counts', () => {
  const promoted = facts();
  promoted.employee.loginRole = 'HOD';
  assert.equal(effectiveApprover(promoted), 'PRINCIPAL');
  assert.equal(
    effectiveApprover(facts({ approver: 'SUPER_ADMIN' })),
    'SUPER_ADMIN',
    'a lower role later does not weaken it',
  );
});

test('only the right person may decide', () => {
  const decides = (exit: ExitFacts) =>
    Object.entries({ superAdmin, hrAdmin, principal, hod, otherHod })
      .filter(([, person]) => mayDecide(person, exit))
      .map(([name]) => name);
  assert.deepEqual(decides(facts()), ['principal', 'hod']);
  assert.deepEqual(decides(facts({ type: 'TERMINATION' })), ['principal']);
  assert.deepEqual(decides(facts({ approver: 'SUPER_ADMIN' })), [
    'superAdmin',
    'principal',
  ]);
  const own = facts({ employee: { ...facts().employee, id: 'e-viewer' } });
  assert.deepEqual(decides(own), []);
  assert.deepEqual(decides(facts({ raisedById: 'u-viewer' })), ['principal']);
});

test('the reason is kept from a leaver who did not write it', () => {
  const sees = (person: Viewer, exit: ExitFacts) => maySeeReason(person, exit);
  assert.ok(sees(hrAdmin, facts()));
  assert.ok(sees(principal, facts()));
  assert.ok(sees(hod, facts()));
  assert.ok(!sees(hod, facts({ type: 'TERMINATION' })));
  assert.ok(!sees(otherHod, facts()));
  const leaver = { employee: { ...facts().employee, id: 'e-viewer' } };
  for (const person of [viewer(), hod, hrAdmin, principal]) {
    assert.ok(sees(person, facts({ ...leaver, raisedById: 'u-viewer' })));
    assert.ok(!sees(person, facts({ ...leaver, raisedById: 'u-hr' })));
    assert.ok(!sees(person, facts({ ...leaver, raisedById: null })));
  }
});

test('a short notice is shown for a resignation only', () => {
  const day = (value: string) => new Date(`${value}T00:00:00Z`);
  const exit = {
    type: 'RESIGNATION' as const,
    noticeDate: day('2026-11-30'),
    noticePeriodMonths: 3,
    lastWorkingDay: day('2027-02-18'),
  };
  assert.deepEqual(noticeOf(exit), {
    endsOn: '2027-02-28',
    shortByDays: 10,
  });
  assert.deepEqual(noticeOf({ ...exit, lastWorkingDay: day('2027-04-01') }), {
    endsOn: '2027-02-28',
    shortByDays: 0,
  });
  assert.equal(noticeOf({ ...exit, noticePeriodMonths: null }), null);
  assert.equal(noticeOf({ ...exit, type: 'RETIREMENT' }), null);
});
