import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp } from './helpers.js';

type App = Awaited<ReturnType<typeof startTestApp>>;
type Person = Awaited<ReturnType<App['person']>>;

const YEAR = new Date().getUTCFullYear() + 1;

describe('the Principal has every admin power', () => {
  let t: App;
  let principal: Person;
  let hr: Person;
  let faculty: Person;

  before(async () => {
    t = await startTestApp();
    const add = (key: string, role: Parameters<App['person']>[0]['role']) =>
      t.person({
        key: `pa${key}`,
        role,
        code: `PA-${key.toUpperCase()}`,
        department: 'ADMIN',
      });
    principal = await add('principal', 'Principal');
    hr = await add('hr', 'HR Admin');
    faculty = await add('faculty', 'Faculty');
    await add('hod', 'HOD');
    await t.prisma.leavePolicy.updateMany({
      where: { code: 'CL' },
      data: {
        policyYear: String(YEAR),
        effectiveFrom: new Date(`${YEAR}-01-01`),
      },
    });
  });
  after(async () => {
    await t.prisma.leavePolicy.updateMany({
      where: { code: 'CL' },
      data: { policyYear: '2026', effectiveFrom: new Date('2026-01-01') },
    });
    // Later files rank every active employee as a possible substitute.
    await t.prisma.employee.updateMany({
      where: { employeeCode: { startsWith: 'PA-' } },
      data: { status: 'ARCHIVED' },
    });
    await t.stop();
  });

  const balance = async () =>
    (
      await t.request(
        'GET',
        `/leave/balances?employeeId=${faculty.id}&year=${YEAR}`,
        principal.token,
      )
    ).data.find(
      (row: { leaveType: { code: string } }) => row.leaveType.code === 'CL',
    );

  const credit = (employeeId: string) =>
    t.request('POST', '/leave-adjustments', principal.token, {
      employeeId,
      leaveCode: 'CL',
      policyYear: String(YEAR),
      adjustmentType: 'CREDIT',
      days: 3,
      reason: 'Extra days given by the Principal',
    });

  test('adds leave for anyone but themselves', async () => {
    const first = await balance();
    assert.equal((await credit(faculty.id)).status, 201);
    assert.equal((await balance()).remaining, first.remaining + 3);
    assert.equal((await credit(principal.id)).status, 403);
  });

  test('gives the final decision on a request waiting for the HOD', async () => {
    const type = await t.prisma.leaveType.findUniqueOrThrow({
      where: { code: 'CL' },
    });
    const applied = await t.request('POST', '/leave/requests', faculty.token, {
      leaveTypeId: type.id,
      startDate: `${YEAR}-03-02`,
      endDate: `${YEAR}-03-02`,
      reason: 'Family function',
    });
    assert.equal(applied.status, 201, applied.error?.message);
    assert.equal(applied.data.pendingRole, 'HOD');
    const path = `/leave/requests/${applied.data.id}/approve`;
    assert.equal((await t.request('PATCH', path, hr.token, {})).status, 403);
    const done = await t.request('PATCH', path, principal.token, {});
    assert.equal(done.status, 200);
    assert.equal(done.data.status, 'APPROVED');
    assert.equal(done.data.pendingRole, null);
    assert.equal(done.data.decisions[0].role, 'Principal');
  });

  test('opens settings, account requests and protected logins', async () => {
    for (const path of ['/settings', '/account-requests', '/audit-logs']) {
      const { status } = await t.request('GET', path, principal.token);
      assert.equal(status, 200, path);
    }
    const roles = await t.request('GET', '/users/roles', principal.token);
    const names = roles.data.map((role: { name: string }) => role.name);
    assert.ok(names.includes('Super Admin') && names.includes('HOD'));
  });
});
