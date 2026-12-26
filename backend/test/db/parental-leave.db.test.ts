// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createReportsRepository } from '../../src/modules/reports/reports.repository.js';
import { startTestApp } from './helpers.js';

// No other test leaves data in 2034 or 2035. 2034-01-02 is a Monday.
const YEAR = '2034';
const NEXT = '2035';
const REASON = 'Expected delivery, private words';
const CERTIFICATE = 'KIMS/2034/17';
const NOTE = 'Seen the certificate, private note';
const COVER = 'Private handover words';

describe('maternity and paternity leave (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let hr: Person, admin: Person, principal: Person, hod: Person;
  let faculty: Person, clerk: Person;
  let policyId: string;
  const types: Record<string, number> = {};

  const createPolicy = (body: Record<string, unknown>) =>
    t.request('POST', '/leave-policies', hr.token, {
      name: `${String(body.code)} test`,
      policyYear: YEAR,
      employeeCategory: 'TEACHING',
      effectiveFrom: `${String(body.policyYear ?? YEAR)}-01-01`,
      approvalStatus: 'APPROVED',
      annualEntitlement: 180,
      entitlementUnit: 'CALENDAR_DAYS',
      ...body,
    });
  const edit = async (body: Record<string, unknown>) => {
    const saved = await t.request(
      'PATCH',
      `/leave-policies/${policyId}`,
      hr.token,
      body,
    );
    assert.equal(saved.status, 200, JSON.stringify(saved));
  };
  const apply = (
    startDate: string,
    endDate: string,
    body: Record<string, unknown> = {},
    who = faculty,
  ) =>
    t.request('POST', '/leave/requests', who.token, {
      leaveTypeId: types.MATERNITY,
      startDate,
      endDate,
      ...body,
    });
  /** Applies, then removes the request so the next test starts clean. */
  const tryDates = async (startDate: string, endDate: string) => {
    const result = await apply(startDate, endDate);
    if (result.data) {
      await t.prisma.leaveRequest.delete({ where: { id: result.data.id } });
    }
    return result;
  };

  before(async () => {
    t = await startTestApp();
    const person = (
      key: string,
      role: Parameters<typeof t.person>[0]['role'],
      department: string,
      designation?: string,
    ) =>
      t.person({
        key: `pl-${key}`,
        role,
        code: `PL-${key.toUpperCase()}`,
        department,
        designation,
      });
    hr = await person('hr', 'HR Admin', 'ADMIN');
    admin = await person('admin', 'Super Admin', 'ADMIN');
    principal = await person('principal', 'Principal', 'ADMIN');
    hod = await person('hod', 'HOD', 'CSE');
    faculty = await person('faculty', 'Faculty', 'CSE');
    clerk = await person(
      'clerk',
      'Non-Teaching Staff',
      'ADMIN',
      'Office Assistant',
    );
    for (const { code, id } of await t.prisma.leaveType.findMany()) {
      types[code] = id;
    }
  });
  after(async () => {
    const people = {
      in: [hr, admin, principal, hod, faculty, clerk].map(({ id }) => id),
    };
    await t.prisma.leaveRequest.deleteMany({ where: { employeeId: people } });
    await t.prisma.leavePolicy.deleteMany({
      where: { policyYear: { in: [YEAR, NEXT] } },
    });
    await t.prisma.user.deleteMany({ where: { employeeId: people } });
    await t.prisma.employee.deleteMany({ where: { id: people } });
    await t.stop();
  });

  test('an active policy must state its number of days', async () => {
    for (const code of ['MATERNITY', 'PATERNITY']) {
      const refused = await createPolicy({ code, annualEntitlement: null });
      assert.equal(refused.status, 400, code);
      assert.match(refused.error!.message, /number of days/);
    }
    const draft = await createPolicy({
      code: 'MATERNITY',
      annualEntitlement: null,
      active: false,
    });
    assert.equal(draft.status, 201, 'a draft may leave it open');
    policyId = draft.data.id;
    const early = await t.request(
      'PATCH',
      `/leave-policies/${policyId}`,
      hr.token,
      { active: true },
    );
    assert.equal(early.status, 400, 'the merged result counts');
    await edit({ active: true, annualEntitlement: 180 });
  });

  test('every calendar day counts, Sundays and holidays too', async () => {
    // 23 January to 5 February 2034: two Sundays and Republic Day.
    const saved = await tryDates(`${YEAR}-01-23`, `${YEAR}-02-05`);
    assert.equal(saved.status, 201, JSON.stringify(saved));
    assert.equal(saved.data.days, 14);
    assert.equal(saved.data.policySnapshot.entitlementUnit, 'CALENDAR_DAYS');
    const sunday = await tryDates(`${YEAR}-01-08`, `${YEAR}-01-08`);
    assert.equal(sunday.data?.days, 1);

    const over = await tryDates(`${YEAR}-01-01`, `${YEAR}-06-30`);
    assert.equal(over.error?.code, 'INSUFFICIENT_BALANCE', '181 days');
    const all = await tryDates(`${YEAR}-01-01`, `${YEAR}-06-29`);
    assert.equal(all.data?.days, 180);

    const balances = await t.request(
      'GET',
      `/leave/balances?year=${YEAR}`,
      faculty.token,
    );
    assert.equal(
      balances.data.find(
        (row: { leaveType: { code: string } }) =>
          row.leaveType.code === 'MATERNITY',
      ).entitlementUnit,
      'CALENDAR_DAYS',
    );
  });

  test('half days are refused for leave counted in calendar days', async () => {
    const day = `${YEAR}-01-09`;
    const casual = await createPolicy({
      code: 'CL',
      annualEntitlement: 12,
      halfDayAllowed: true,
    });
    assert.equal(casual.status, 201);
    const refused = await apply(day, day, {
      leaveTypeId: types.CL,
      halfDay: 'FIRST',
    });
    await t.prisma.leavePolicy.delete({ where: { id: casual.data.id } });
    assert.equal(refused.status, 400);
    assert.match(refused.error!.message, /half day/);
  });

  test('a policy counted in working days still skips Sundays', async () => {
    await edit({ entitlementUnit: 'DAYS' });
    const saved = await tryDates(`${YEAR}-01-07`, `${YEAR}-01-09`);
    await edit({ entitlementUnit: 'CALENDAR_DAYS' });
    assert.equal(saved.data?.days, 2);
  });

  test('only these two may cross 31 December; the start year pays', async () => {
    const dates = [`${YEAR}-12-01`, `${NEXT}-03-31`] as const;
    for (const effectiveTo of [null, `${YEAR}-12-31`]) {
      await edit({ effectiveTo });
      const saved = await apply(...dates);
      assert.equal(saved.status, 201, JSON.stringify(saved));
      assert.equal(saved.data.days, 121);
      const balances = await t.request(
        'GET',
        `/leave/balances?year=${YEAR}`,
        faculty.token,
      );
      const row = balances.data.find(
        (item: { leaveType: { code: string } }) =>
          item.leaveType.code === 'MATERNITY',
      );
      assert.deepEqual([row.pending, row.remaining], [121, 59]);
      await t.prisma.leaveRequest.delete({ where: { id: saved.data.id } });
    }
    await edit({ effectiveTo: `${YEAR}-06-30` });
    const late = await apply(`${YEAR}-07-01`, `${YEAR}-07-02`);
    await edit({ effectiveTo: null });
    assert.equal(late.error?.code, 'POLICY_NOT_APPROVED', 'start is outside');

    const tooFar = await apply(`${YEAR}-12-01`, '2036-01-01');
    assert.equal(tooFar.status, 400);
    const casual = await apply(`${YEAR}-12-30`, `${NEXT}-01-02`, {
      leaveTypeId: types.CL,
      reason: 'Family function',
    });
    assert.equal(casual.status, 400);
    assert.match(casual.error!.message, /31 December/);
  });

  test('minimum service is checked on the first day of leave', async () => {
    const joined = (iso: string) =>
      t.prisma.employee.update({
        where: { id: faculty.id },
        data: { joiningDate: new Date(`${iso}T00:00:00Z`) },
      });
    await edit({ minimumServiceDays: 80 });
    // 80 days after 1 January is 22 March.
    await joined(`${YEAR}-01-01`);
    const early = await tryDates(`${YEAR}-03-21`, `${YEAR}-03-21`);
    const enough = await tryDates(`${YEAR}-03-22`, `${YEAR}-03-22`);
    await joined('2020-06-01');
    await edit({ minimumServiceDays: null });
    assert.equal(early.status, 400);
    assert.match(early.error!.message, /80 days of service/);
    assert.equal(enough.status, 201);
  });

  test('private details reach only the applicant, HR and the approvers', async () => {
    const saved = await apply(`${YEAR}-04-03`, `${YEAR}-04-30`, {
      reason: REASON,
      referenceNumber: CERTIFICATE,
    });
    assert.equal(saved.status, 201);
    assert.equal(saved.data.reason, REASON);
    const path = `/leave/requests/${saved.data.id}`;
    const step = await t.request('PATCH', `${path}/approve`, hod.token, {
      note: NOTE,
    });
    assert.equal(step.status, 200);
    assert.equal(step.data.reason, REASON);

    for (const [name, who] of Object.entries({ faculty, hod, hr, admin })) {
      const seen = JSON.stringify(await t.request('GET', path, who.token));
      for (const text of [REASON, CERTIFICATE, NOTE]) {
        assert.ok(seen.includes(text), `${name} sees ${text}`);
      }
    }
    // The Principal sees everything HR sees.
    const one = await t.request('GET', path, principal.token);
    assert.equal(one.status, 200);
    assert.equal(one.data.leaveType.code, 'MATERNITY');
    assert.equal(one.data.decisions[0].note, NOTE);
    assert.equal(one.data.referenceNumber, CERTIFICATE);
    const list = await t.request(
      'GET',
      `/leave/requests?employeeId=${faculty.id}`,
      principal.token,
    );
    assert.equal(list.data.length, 1);
    const done = await t.request('PATCH', `${path}/approve`, hr.token, {
      note: NOTE,
    });
    assert.equal(done.data.status, 'APPROVED');
    const logs = await t.request(
      'GET',
      `/audit-logs?resource=leave_request&search=${saved.data.id}`,
      principal.token,
    );
    assert.equal(logs.data.length, 3, 'applied, then approved twice');
    const notifications = await t.prisma.notification.findMany({
      where: { link: { contains: saved.data.id } },
    });
    assert.ok(notifications.length >= 4);
    for (const text of [REASON, CERTIFICATE, NOTE]) {
      for (const [name, seen] of Object.entries({ logs })) {
        assert.ok(!JSON.stringify(seen).includes(text), `${name}: ${text}`);
      }
    }
    for (const { title, body } of notifications) {
      assert.doesNotMatch(`${title} ${body}`, /maternity|private/i);
      assert.match(body, /^Leave · /);
    }
  });

  test('an approver sees the details of a request they decide', async () => {
    const saved = await apply(
      `${YEAR}-04-03`,
      `${YEAR}-04-05`,
      { reason: REASON },
      hod,
    );
    assert.deepEqual(saved.data.approverRoles, ['Principal']);
    const seen = await t.request(
      'GET',
      `/leave/requests/${saved.data.id}`,
      principal.token,
    );
    assert.equal(seen.data.reason, REASON);
    // A rejection note is private too, so the notification leaves it out.
    const rejected = await t.request(
      'PATCH',
      `/leave/requests/${saved.data.id}/reject`,
      principal.token,
      { note: NOTE },
    );
    assert.equal(rejected.data.decisions[0].note, NOTE);
    const sent = await t.prisma.notification.findFirstOrThrow({
      where: { kind: 'leave.rejected', link: { contains: saved.data.id } },
    });
    assert.ok(!sent.body.includes(NOTE));
  });

  test('the coverage note is private, and other leave is not', async () => {
    const policy = await createPolicy({
      code: 'PATERNITY',
      employeeCategory: 'NON_TEACHING',
      annualEntitlement: 15,
      requiresOperationalCoverage: true,
    });
    assert.equal(policy.status, 201);
    const saved = await apply(
      `${YEAR}-05-01`,
      `${YEAR}-05-15`,
      { leaveTypeId: types.PATERNITY, operationalCoverageNote: COVER },
      clerk,
    );
    assert.equal(saved.status, 201);
    assert.equal(saved.data.operationalCoverageNote, COVER);
    const casual = await apply(
      `${YEAR}-06-05`,
      `${YEAR}-06-05`,
      { leaveTypeId: types.CL, reason: 'Family function' },
      clerk,
    );
    assert.equal(casual.status, 201);
    const seen = await t.request(
      'GET',
      `/leave/requests?employeeId=${clerk.id}`,
      principal.token,
    );
    const by = (id: string) =>
      seen.data.find((row: { id: string }) => row.id === id);
    // The Principal sees it, like HR.
    assert.equal(by(saved.data.id).operationalCoverageNote, COVER);
    assert.equal(by(casual.data.id).reason, 'Family function');
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { resourceId: saved.data.id, action: 'leave.apply' },
    });
    assert.ok(!JSON.stringify(audit.afterJson).includes(COVER));
  });

  test('year-end rollover and its CSV skip both', async () => {
    // Even a policy that allows carry-forward by mistake carries nothing.
    await edit({ carryForwardAllowed: true, carryForwardLimit: 100 });
    const next = await createPolicy({
      code: 'MATERNITY',
      policyYear: NEXT,
      carryForwardAllowed: true,
      carryForwardLimit: 100,
    });
    assert.equal(next.status, 201);
    const casual = await createPolicy({ code: 'CL', entitlementUnit: 'DAYS' });
    assert.equal(casual.status, 201);
    const preview = await t.request(
      'GET',
      `/leave/rollover/preview?year=${YEAR}`,
      hr.token,
    );
    const codes = preview.data.records.flatMap(
      (row: { balances: { leaveTypeCode: string }[] }) =>
        row.balances.map((item) => item.leaveTypeCode),
    );
    assert.ok(codes.includes('CL'));
    assert.ok(!codes.includes('MATERNITY') && !codes.includes('PATERNITY'));
    const csv = await (
      await fetch(`${t.base}/leave/rollover/export?year=${YEAR}`, {
        headers: { Authorization: `Bearer ${hr.token}` },
      })
    ).text();
    assert.match(csv, /CL/);
    assert.doesNotMatch(csv, /MATERNITY|PATERNITY/);

    const balances = await t.request(
      'GET',
      `/leave/balances?year=${NEXT}`,
      faculty.token,
    );
    const row = balances.data.find(
      (item: { leaveType: { code: string } }) =>
        item.leaveType.code === 'MATERNITY',
    );
    assert.deepEqual([row.carriedIn, row.entitled], [0, 180]);
  });

  test('reports use the stored days, or calendar days when cut short', async () => {
    const saved = await apply(`${YEAR}-08-07`, `${YEAR}-08-20`);
    assert.equal(saved.data.days, 14);
    // A stored value no rule would give shows it is not counted again.
    await t.prisma.leaveRequest.update({
      where: { id: saved.data.id },
      data: { status: 'APPROVED', days: 13 },
    });
    const days = async (from?: string, to?: string) =>
      (
        await createReportsRepository(t.prisma).getLeaveReport({ from, to })
      ).records.find((row) => row.employeeId === faculty.id)!.totalApprovedDays;
    assert.equal(await days(`${YEAR}-08-01`, `${YEAR}-08-31`), 13);
    assert.equal(await days(`${YEAR}-08-07`, `${YEAR}-08-20`), 13);
    // 11 to 17 August holds a Sunday and Independence Day.
    assert.equal(await days(`${YEAR}-08-11`, `${YEAR}-08-17`), 7);
    assert.equal(await days(`${YEAR}-08-15`, `${YEAR}-08-31`), 6);
    await t.prisma.leaveRequest.delete({ where: { id: saved.data.id } });
  });
});
