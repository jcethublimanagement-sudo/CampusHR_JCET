// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { policyBalance } from '../../src/modules/leave/leave-balance.js';
import type { LeavePolicyRecord } from '../../src/modules/leave/leave-policy.repository.js';
import { loadOnDutyDays } from '../../src/modules/leave/on-duty-days.js';
import { startTestApp } from './helpers.js';

describe('OOD and ODE balances count On-Duty (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let person: { id: string; token: string };
  let hr: { id: string; token: string };

  before(async () => {
    t = await startTestApp();
    person = await t.person({
      key: 'odb-fac',
      role: 'Faculty',
      code: 'ODB-1',
      department: 'CSE',
    });
    hr = await t.person({
      key: 'odb-hr',
      role: 'HR Admin',
      code: 'ODB-2',
      department: 'ADMIN',
    });
    const duty = (
      category: 'FDP_WORKSHOP' | 'UNIVERSITY_VALUATION' | 'BOS_BOE_MEETING',
      start: string,
      totalDays: number,
      status: 'PENDING' | 'RECOMMENDED' | 'APPROVED' | 'REJECTED',
    ) => ({
      employeeId: person.id,
      category,
      title: 'Duty',
      description: 'Balance test',
      venue: 'VTU',
      startDate: new Date(start),
      endDate: new Date(start),
      totalDays,
      status,
    });
    await t.prisma.onDutyRequest.createMany({
      data: [
        duty('FDP_WORKSHOP', '2053-02-02', 3, 'APPROVED'),
        duty('FDP_WORKSHOP', '2053-03-02', 1, 'RECOMMENDED'),
        duty('FDP_WORKSHOP', '2053-03-03', 5, 'REJECTED'),
        duty('FDP_WORKSHOP', '2052-02-02', 4, 'APPROVED'),
        duty('UNIVERSITY_VALUATION', '2053-04-02', 2, 'PENDING'),
        // HR moved this category from OOD to ODE.
        duty('BOS_BOE_MEETING', '2053-04-06', 1, 'APPROVED'),
      ],
    });
    await t.prisma.onDutyDutyMapping.upsert({
      where: { dutyCategory: 'BOS_BOE_MEETING' },
      update: { targetLeaveCode: 'ODE', active: true },
      create: {
        dutyCategory: 'BOS_BOE_MEETING',
        targetLeaveCode: 'ODE',
        title: 'Meetings',
      },
    });
  });
  after(async () => {
    const people = { in: [person.id, hr.id] };
    const mine = { employeeId: people };
    await t.prisma.onDutyDutyMapping.deleteMany({
      where: { dutyCategory: 'BOS_BOE_MEETING' },
    });
    await t.prisma.leavePolicy.deleteMany({ where: { policyYear: '2053' } });
    await t.prisma.onDutyRequest.deleteMany({ where: mine });
    await t.prisma.user.deleteMany({ where: mine });
    await t.prisma.employee.deleteMany({ where: { id: people } });
    await t.stop();
  });

  test('they are used or pending days, and the entitlement stays', async () => {
    const onDuty = await loadOnDutyDays(t.prisma, [person.id]);
    const balance = (code: string) => {
      const { entitled, used, pending, remaining } = policyBalance(
        {
          code,
          leaveTypeId: 7,
          annualEntitlement: 12,
          carryForwardAllowed: false,
          reservePendingBalance: true,
        } as LeavePolicyRecord,
        new Date('2040-01-01'),
        2053,
        [
          {
            leaveTypeId: 7,
            startDate: new Date('2053-01-05'),
            endDate: new Date('2053-01-05'),
            days: 1,
            status: 'APPROVED',
          },
        ],
        [],
        onDuty,
      );
      return { entitled, used, pending, remaining };
    };
    assert.deepEqual(balance('OOD'), {
      entitled: 12,
      used: 4,
      pending: 1,
      remaining: 7,
    });
    assert.deepEqual(balance('ODE'), {
      entitled: 12,
      used: 2,
      pending: 2,
      remaining: 8,
    });
    assert.equal(balance('CL').used, 1);
  });

  test('the balance a person reads shows them', async () => {
    const types = await t.prisma.leaveType.findMany({
      where: { code: { in: ['OOD', 'ODE'] } },
    });
    await t.prisma.leavePolicy.createMany({
      data: types.map(({ id, code }) => ({
        code,
        name: code,
        leaveTypeId: id,
        policyYear: '2053',
        employeeCategory: 'TEACHING' as const,
        annualEntitlement: 12,
        approvalStatus: 'APPROVED',
        effectiveFrom: new Date('2053-01-01'),
        effectiveTo: new Date('2053-12-31'),
      })),
    });
    const { status, data } = await t.request(
      'GET',
      '/leave/balances?year=2053',
      person.token,
    );
    assert.equal(status, 200);
    const shown = Object.fromEntries(
      (
        data as {
          leaveType: { code: string };
          used: number;
          pending: number;
          remaining: number;
        }[]
      ).map(({ leaveType, used, pending, remaining }) => [
        leaveType.code,
        { used, pending, remaining },
      ]),
    );
    assert.deepEqual(shown.OOD, { used: 3, pending: 1, remaining: 8 });
    assert.deepEqual(shown.ODE, { used: 1, pending: 2, remaining: 9 });

    // The year-end rollover closes on what is left after them.
    const rollover = await t.request(
      'GET',
      '/leave/rollover/preview?year=2053',
      hr.token,
    );
    assert.equal(rollover.status, 200);
    const mine = rollover.data.records.find(
      ({ employeeId }: { employeeId: string }) => employeeId === person.id,
    );
    assert.deepEqual(
      mine.balances
        .map((row: { leaveTypeCode: string; closingBalance: number }) => [
          row.leaveTypeCode,
          row.closingBalance,
        ])
        .sort(),
      [
        ['ODE', 11],
        ['OOD', 9],
      ],
    );
  });
});
