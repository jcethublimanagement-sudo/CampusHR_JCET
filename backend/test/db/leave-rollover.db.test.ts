// Runs only through `npm run test:db` (see test/db/run.ts).
// The year-end rollover against the balances each person sees one by one.
import assert from 'node:assert/strict';
import { after, before, describe, mock, test } from 'node:test';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PrismaClient,
  type Prisma,
} from '../../src/generated/prisma/client.js';
import { createPrismaClient } from '../../src/database/prisma.js';
import type { Access } from '../../src/modules/auth/auth.service.js';
import { createLeavePolicyRepository } from '../../src/modules/leave/leave-policy.repository.js';
import { createLeavePolicyService } from '../../src/modules/leave/leave-policy.service.js';
import { createLeaveRepository } from '../../src/modules/leave/leave.repository.js';
import type { EmployeeRolloverRecord } from '../../src/modules/leave/leave-rollover.js';
import { createLeaveService } from '../../src/modules/leave/leave.service.js';
import { startTestApp } from './helpers.js';

// No other test leaves policies or adjustments in 2044 or 2045.
const YEAR = 2044;
const NEXT = 2045;
const day = (value: string) => new Date(`${value}T00:00:00Z`);

function servicesFor(prisma: PrismaClient) {
  const leaveRepo = createLeaveRepository(prisma);
  const policies = createLeavePolicyService(
    createLeavePolicyRepository(prisma),
    leaveRepo,
  );
  return {
    leaveRepo,
    policies,
    leave: createLeaveService(leaveRepo, undefined, undefined, policies),
  };
}

describe('year-end rollover (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let hr: { id: string; token: string };
  let access: Access;
  let one: ReturnType<typeof servicesFor>;
  let two: ReturnType<typeof servicesFor>;
  let second: PrismaClient;
  let group: string;
  let teacher: number;
  let clerk: number;
  let vtu: number;
  const departments: number[] = [];
  const types: Record<string, number> = {};
  const staff: Record<string, string> = {};

  const employee = (
    key: string,
    departmentId: number,
    more: Partial<Prisma.EmployeeUncheckedCreateInput> = {},
  ): Prisma.EmployeeUncheckedCreateInput => ({
    employeeCode: `RO-${key}`,
    firstName: key,
    lastName: 'Rollover',
    email: `ro-${key}@jcet.test`,
    departmentId,
    designationId: teacher,
    employmentType: 'PERMANENT',
    joiningDate: day('2040-06-01'),
    ...more,
  });

  before(async () => {
    // A year can be rolled over only after it has ended.
    mock.timers.enable({ apis: ['Date'], now: new Date(`${NEXT}-01-05Z`) });
    t = await startTestApp();
    hr = await t.person({
      key: 'ro-hr',
      role: 'HR Admin',
      code: 'RO-HR',
      department: 'ADMIN',
    });
    access = {
      role: 'HR Admin',
      scope: 'all',
      employeeId: hr.id,
      departmentId: null,
      userId: (
        await t.prisma.user.findUniqueOrThrow({ where: { employeeId: hr.id } })
      ).id,
    };
    second = createPrismaClient(process.env.DATABASE_URL!);
    one = servicesFor(t.prisma);
    two = servicesFor(second);
    teacher = await t.designation('Assistant Professor');
    clerk = await t.designation('Office Assistant');
    for (const code of ['ROA', 'ROB', 'ROC']) {
      departments.push(
        (await t.prisma.department.create({ data: { code, name: code } })).id,
      );
    }
    [, vtu] = departments as [number, number];
    for (const { code, id } of await t.prisma.leaveType.findMany()) {
      types[code] = id;
    }
    group = (
      await t.prisma.employeePolicyGroup.create({
        data: { name: 'Rollover group', employeeCategory: 'TEACHING' },
      })
    ).id;

    const policy = (
      code: string,
      year: number,
      more: Partial<Prisma.LeavePolicyUncheckedCreateInput> = {},
    ): Prisma.LeavePolicyUncheckedCreateInput => ({
      code,
      name: `${code} ${year}`,
      policyYear: String(year),
      employeeCategory: 'TEACHING',
      leaveTypeId: types[code],
      annualEntitlement: 10,
      approvalStatus: 'APPROVED',
      effectiveFrom: day(`${year}-01-01`),
      ...more,
    });
    const carries = (limit: number | null) => ({
      carryForwardAllowed: true,
      carryForwardLimit: limit,
    });
    await t.prisma.leavePolicy.createMany({
      data: [
        // General, then department, then group, then both.
        policy('CL', YEAR, { version: 4, annualEntitlement: 12 }),
        policy('CL', YEAR, { departmentId: vtu, annualEntitlement: 14 }),
        policy('CL', YEAR, { policyGroupId: group, annualEntitlement: 16 }),
        policy('CL', YEAR, {
          policyGroupId: group,
          departmentId: vtu,
          annualEntitlement: 18,
        }),
        policy('CL', NEXT, { annualEntitlement: 13 }),
        policy('EL', YEAR, carries(8)),
        policy('EL', YEAR, { policyGroupId: group, ...carries(20) }),
        // Next year's policy decides how much is carried.
        policy('EL', NEXT, {
          version: 3,
          annualEntitlement: 11,
          ...carries(6),
        }),
        policy('EL', NEXT, {
          departmentId: vtu,
          annualEntitlement: 9,
          ...carries(30),
        }),
        policy('EL', YEAR, { employeeCategory: 'NON_TEACHING', ...carries(5) }),
        // Carries nothing; nothing lapses; no policy next year.
        policy('RH', YEAR, { annualEntitlement: 2, ...carries(0) }),
        policy('OOD', YEAR, { annualEntitlement: 12, lapseAtYearEnd: false }),
        policy('OOD', NEXT, { annualEntitlement: 12, lapseAtYearEnd: false }),
        policy('SPL_ML', YEAR, { annualEntitlement: null }),
        // For everyone, and only for one kind of appointment.
        policy('ODE', YEAR, { appliesToAllCategories: true }),
        policy('ODE', YEAR, {
          employeeCategory: 'NON_TEACHING',
          annualEntitlement: 7,
        }),
        policy('VL', YEAR, { employmentType: 'CONTRACT', ...carries(3) }),
        policy('COMP_OFF', YEAR, { annualEntitlement: 0, ...carries(1) }),
        policy('COMP_OFF', NEXT, { annualEntitlement: 0, ...carries(1) }),
        policy('MATERNITY', YEAR, { annualEntitlement: 180, ...carries(100) }),
        policy('PATERNITY', YEAR, { annualEntitlement: 15, ...carries(10) }),
        policy('MATERNITY', NEXT, { annualEntitlement: 180, ...carries(100) }),
        policy('CL', YEAR, {
          version: 9,
          annualEntitlement: 99,
          active: false,
        }),
      ],
    });

    const [a, b, c] = departments as [number, number, number];
    for (const [key, departmentId, more] of [
      ['plain', a, {}],
      ['grouped', a, { policyGroupId: group }],
      ['joiner', a, { joiningDate: day('2044-11-10') }],
      ['clerk', a, { designationId: clerk }],
      ['left', a, { status: 'ARCHIVED' }],
      ['dept', b, {}],
      ['both', b, { policyGroupId: group }],
      ['contract', b, { employmentType: 'CONTRACT' }],
      ['third', c, {}],
      ['nothing', c, { designationId: clerk }],
    ] as [string, number, Partial<Prisma.EmployeeUncheckedCreateInput>][]) {
      staff[key] = (
        await t.prisma.employee.create({
          data: employee(key, departmentId, more),
        })
      ).id;
    }

    const leave = (
      key: string,
      code: string,
      start: string,
      days: number,
      status: 'APPROVED' | 'PENDING' | 'REJECTED' = 'APPROVED',
    ) => ({
      employeeId: staff[key]!,
      departmentId: a,
      leaveTypeId: types[code]!,
      startDate: day(start),
      endDate: day(start),
      days,
      reason: 'Test',
      status,
      approverRoles: ['HOD'],
    });
    await t.prisma.leaveRequest.createMany({
      data: [
        leave('plain', 'CL', '2044-03-01', 2.5),
        leave('plain', 'CL', '2044-04-01', 3, 'PENDING'),
        leave('plain', 'CL', '2044-05-02', 4, 'REJECTED'),
        leave('plain', 'EL', '2043-03-02', 9),
        leave('plain', 'EL', '2044-03-03', 7),
        leave('plain', 'EL', '2045-01-05', 1),
        leave('plain', 'MATERNITY', '2044-08-01', 30),
        leave('grouped', 'EL', '2042-03-02', 4),
        leave('grouped', 'CL', '2044-06-01', 1),
        leave('dept', 'CL', '2044-06-01', 14),
        leave('dept', 'EL', '2044-06-02', 12, 'PENDING'),
        leave('both', 'CL', '2044-06-01', 0.5),
        leave('contract', 'VL', '2044-06-01', 2),
        leave('third', 'COMP_OFF', '2044-06-01', 0.5),
        leave('clerk', 'ODE', '2044-06-01', 3),
        // More than the year gives: closes at 0, never below.
        leave('third', 'RH', '2044-06-03', 50),
        // Nothing left of the only two types this person has.
        leave('nothing', 'EL', '2043-06-01', 60),
        leave('nothing', 'EL', '2044-06-01', 60),
        leave('nothing', 'ODE', '2044-06-01', 10),
      ],
    });

    const adjustment = (
      key: string,
      leaveCode: string,
      adjustmentType: Prisma.LeaveBalanceAdjustmentUncheckedCreateInput['adjustmentType'],
      days: number,
      more: Partial<Prisma.LeaveBalanceAdjustmentUncheckedCreateInput> = {},
    ) => ({
      employeeId: staff[key]!,
      leaveCode,
      policyYear: String(YEAR),
      adjustmentType,
      days,
      reason: 'Test',
      actorUserId: access.userId,
      ...more,
    });
    await t.prisma.leaveBalanceAdjustment.createMany({
      data: [
        adjustment('plain', 'CL', 'CREDIT', 2),
        adjustment('plain', 'CL', 'DEBIT', 0.5),
        adjustment('grouped', 'CL', 'LAPSE', 1),
        adjustment('dept', 'CL', 'OPENING_CORRECTION', 3),
        adjustment('third', 'COMP_OFF', 'CREDIT', 2.5),
        // Written by hand for next year: not a rollover, so it blocks nobody.
        adjustment('third', 'EL', 'CREDIT', 1, { policyYear: String(NEXT) }),
        // Last year's rollover replaces the counted carry-over.
        adjustment('both', 'EL', 'CARRY_FORWARD_CORRECTION', 4, {
          rolloverFromYear: YEAR - 1,
        }),
        adjustment('both', 'EL', 'LAPSE', 9, { rolloverFromYear: YEAR - 1 }),
        adjustment('contract', 'EL', 'CARRY_FORWARD_CORRECTION', 3, {
          reason: '[ANNUAL_ROLLOVER_2043_2044] before the year had a column',
        }),
      ],
    });
  });

  after(async () => {
    const mine = { departmentId: { in: departments } };
    const years = { in: [String(YEAR), String(NEXT)] };
    await t.prisma.leaveBalanceAdjustment.deleteMany({
      where: { policyYear: years },
    });
    await t.prisma.leaveRequest.deleteMany({ where: { employee: mine } });
    await t.prisma.leavePolicy.deleteMany({ where: { policyYear: years } });
    await t.prisma.employee.deleteMany({ where: mine });
    await t.prisma.employeePolicyGroup.delete({ where: { id: group } });
    await t.prisma.department.deleteMany({
      where: { id: { in: departments } },
    });
    await t.prisma.user.delete({ where: { id: access.userId } });
    await t.prisma.employee.delete({ where: { id: hr.id } });
    await second.$disconnect();
    await t.stop();
    mock.timers.reset();
  });

  const preview = (departmentId?: number) =>
    one.leave.previewRollover(access, {
      year: YEAR,
      targetYear: NEXT,
      departmentId,
    });
  const rolledRows = (where: Prisma.LeaveBalanceAdjustmentWhereInput = {}) =>
    t.prisma.leaveBalanceAdjustment.findMany({
      where: { policyYear: String(NEXT), rolloverFromYear: YEAR, ...where },
    });
  const undo = () =>
    t.prisma.leaveBalanceAdjustment.deleteMany({
      where: { policyYear: String(NEXT), rolloverFromYear: YEAR },
    });
  const execute = (services = one, departmentId?: number) =>
    services.leave.executeRollover(access, {
      fromYear: YEAR,
      toYear: NEXT,
      departmentId,
    });
  const refusal = { status: 409, code: 'ROLLOVER_ALREADY_EXECUTED' };

  /** The sums done person by person, with a query for every figure. */
  async function onePersonAtATime(departmentId?: number) {
    const allTypes = await one.leaveRepo.types();
    const people = await one.leaveRepo.activeEmployees(departmentId);
    const records: EmployeeRolloverRecord[] = [];
    for (const person of people) {
      const [from, to] = [
        await one.policies.getApplicablePolicies(
          access,
          person.id,
          String(YEAR),
        ),
        await one.policies.getApplicablePolicies(
          access,
          person.id,
          String(NEXT),
        ),
      ];
      const balances: EmployeeRolloverRecord['balances'] = [];
      for (const policy of from) {
        if (['MATERNITY', 'PATERNITY'].includes(policy.code)) continue;
        const next = to.find((item) => item.code === policy.code);
        const rules = next ?? policy;
        const row: EmployeeRolloverRecord['balances'][number] = {
          leaveTypeId: allTypes.find((x) => x.code === policy.code)?.id ?? 0,
          leaveTypeCode: policy.code,
          leaveTypeName: policy.name,
          yearlyQuota: policy.annualEntitlement,
          carryForwardMax: policy.carryForwardLimit ?? 0,
          closingBalance: null,
          carriedForward: 0,
          lapsed: 0,
          nextYearOpening: null,
        };
        if (policy.annualEntitlement !== null) {
          const balance = await one.policies.calculateEmployeeBalance(
            access,
            person.id,
            policy.code,
            String(YEAR),
          );
          const closing = Math.max(0, (balance.entitled ?? 0) - balance.used);
          row.closingBalance = closing;
          row.carriedForward = rules.carryForwardAllowed
            ? Math.min(rules.carryForwardLimit ?? 0, closing)
            : 0;
          row.lapsed =
            rules.lapseAtYearEnd || rules.carryForwardAllowed
              ? closing - row.carriedForward
              : 0;
          row.nextYearOpening =
            (next?.annualEntitlement ?? policy.annualEntitlement) +
            row.carriedForward;
        }
        balances.push(row);
      }
      records.push({
        employeeId: person.id,
        employeeCode: person.employeeCode,
        name: `${person.firstName} ${person.lastName}`,
        department: person.department,
        joiningDate: person.joiningDate.toISOString().slice(0, 10),
        balances,
      });
    }
    return records;
  }

  test('the preview equals the balances worked out person by person', async () => {
    for (const departmentId of [undefined, ...departments]) {
      const expected = await onePersonAtATime(departmentId);
      const summary = await preview(departmentId);
      assert.deepEqual(summary.records, expected);
      const sum = (key: 'carriedForward' | 'lapsed') =>
        expected
          .flatMap((row) => row.balances)
          .reduce((total, row) => total + row[key], 0);
      assert.equal(summary.totalEmployees, expected.length);
      assert.equal(summary.totalDaysCarriedForward, sum('carriedForward'));
      assert.equal(summary.totalDaysLapsed, sum('lapsed'));
    }
  });

  test('the preview gives the figures worked out by hand', async () => {
    const { records } = await preview();
    const row = (key: string, code: string) => {
      const found = records
        .find((record) => record.employeeId === staff[key])
        ?.balances.find((balance) => balance.leaveTypeCode === code);
      return (
        found && [
          found.yearlyQuota,
          found.closingBalance,
          found.carriedForward,
          found.lapsed,
          found.nextYearOpening,
        ]
      );
    };
    // 12 + 2 - 0.5 - 2.5 used; the 3 pending days are not used yet.
    assert.deepEqual(row('plain', 'CL'), [12, 11, 0, 11, 13]);
    // 10 + 8 - 9 leaves 9 in 2043, of which 8 come in: 10 + 8 - 7.
    assert.deepEqual(row('plain', 'EL'), [10, 11, 6, 5, 17]);
    // The group policy wins although the general one has a higher version.
    assert.deepEqual(row('grouped', 'CL'), [16, 14, 0, 14, 13]);
    assert.deepEqual(row('dept', 'CL'), [14, 3, 0, 3, 13]);
    assert.deepEqual(row('both', 'CL'), [18, 17.5, 0, 17.5, 13]);
    // Carried in by last year's rollover: 10 + 4, all within the limit of 30.
    assert.deepEqual(row('both', 'EL'), [10, 14, 14, 0, 23]);
    assert.deepEqual(row('contract', 'EL'), [10, 13, 13, 0, 22]);
    assert.deepEqual(row('joiner', 'EL'), [10, 10, 6, 4, 17]);
    assert.deepEqual(row('third', 'COMP_OFF'), [0, 2, 1, 1, 1]);
    assert.deepEqual(row('third', 'RH'), [2, 0, 0, 0, 2]);
    assert.deepEqual(row('plain', 'OOD'), [12, 12, 0, 0, 12]);
    assert.deepEqual(row('plain', 'SPL_ML'), [null, null, 0, 0, null]);
    assert.deepEqual(row('contract', 'VL'), [10, 11, 3, 8, 13]);
    // The policy for their own category wins over the one for everyone.
    assert.deepEqual(row('clerk', 'ODE'), [7, 4, 0, 4, 7]);
    assert.equal(row('plain', 'VL'), undefined);
    assert.equal(row('plain', 'MATERNITY'), undefined);
    assert.equal(row('plain', 'PATERNITY'), undefined);
    assert.ok(!records.some((record) => record.employeeId === staff.left));
  });

  test('an HOD login without a department sees nobody', async () => {
    await assert.rejects(
      one.leave.previewRollover(
        { ...access, role: 'HOD', scope: 'department', departmentId: null },
        { year: YEAR },
      ),
      { status: 403 },
    );
  });

  test('the number of queries does not grow with the staff', async () => {
    let queries = 0;
    const counted = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: process.env.DATABASE_URL!,
        max: 1,
      }),
      log: [{ emit: 'event', level: 'query' }],
    });
    counted.$on('query', () => (queries += 1));
    const services = servicesFor(counted);
    const count = async (work: () => Promise<unknown>) => {
      queries = 0;
      await work();
      return queries;
    };
    const query = { year: YEAR, targetYear: NEXT, departmentId: vtu };
    const measure = async () => {
      const seen = [
        await count(() => services.leave.previewRollover(access, query)),
        await count(() => services.leave.exportRolloverCsv(access, query)),
        await count(() => execute(services, vtu)),
      ];
      await undo();
      return seen;
    };
    try {
      const few = await measure();
      await t.prisma.employee.createMany({
        data: Array.from({ length: 300 }, (_, index) =>
          employee(`many-${index}`, vtu, {
            policyGroupId: index % 2 ? group : null,
          }),
        ),
      });
      assert.deepEqual(await measure(), few);
      assert.ok(Math.max(...few) <= 40, `queries: ${few.join(', ')}`);
    } finally {
      await undo();
      await t.prisma.employee.deleteMany({
        where: { employeeCode: { startsWith: 'RO-many-' } },
      });
      await counted.$disconnect();
    }
  });

  test('the ledger gets the same rows as the preview shows', async () => {
    const summary = await preview(vtu);
    const result = await execute(one, vtu);
    assert.deepEqual(result.summary, summary);
    const expected = [];
    for (const record of summary.records) {
      for (const item of record.balances) {
        const person = await t.prisma.employee.findUniqueOrThrow({
          where: { id: record.employeeId },
          include: { designation: true },
        });
        const next = await createLeavePolicyRepository(
          t.prisma,
        ).findPolicyByCodeAndContext(
          item.leaveTypeCode,
          String(NEXT),
          person.designation.category,
          person.departmentId,
          person.policyGroupId,
        );
        for (const [type, days, text] of [
          [
            'CARRY_FORWARD_CORRECTION',
            item.carriedForward,
            `Carried forward ${item.carriedForward} days from ${YEAR}`,
          ],
          [
            'LAPSE',
            item.lapsed,
            `Lapsed ${item.lapsed} unused days from ${YEAR}`,
          ],
        ] as const) {
          if (days === 0) continue;
          expected.push({
            employeeId: record.employeeId,
            leaveTypeId: next?.leaveTypeId ?? null,
            policyId: next?.id ?? null,
            leaveCode: item.leaveTypeCode,
            policyYear: String(NEXT),
            rolloverFromYear: YEAR,
            adjustmentType: type,
            days,
            reason: `[ANNUAL_ROLLOVER_${YEAR}_${NEXT}] ${text}`,
            actorUserId: access.userId,
          });
        }
      }
    }
    const saved = (await rolledRows()).map(({ id, createdAt, ...row }) => {
      void id;
      void createdAt;
      return row;
    });
    const order = (rows: { employeeId: string; reason: string }[]) =>
      rows.map((row) => JSON.stringify(Object.entries(row).sort())).sort();
    assert.ok(saved.length > 0);
    assert.deepEqual(order(saved), order(expected));
    await undo();
  });

  test('after one department, the others and the college can still run', async () => {
    const [a, b, c] = departments as [number, number, number];
    try {
      await execute(one, a);
      const first = await rolledRows();
      await assert.rejects(execute(one, a), refusal);
      await execute(one, b);
      await assert.rejects(execute(one, b), refusal);

      // Someone who moves to another department is not done again there.
      await t.prisma.employee.update({
        where: { id: staff.plain! },
        data: { departmentId: c },
      });
      const rest = await execute();
      const done = rest.summary.records.map((record) => record.employeeId);
      assert.ok(done.includes(staff.third!));
      for (const key of ['plain', 'grouped', 'joiner', 'clerk', 'dept', 'both'])
        assert.ok(!done.includes(staff[key]!), key);
      assert.equal(rest.summary.totalEmployees, done.length);
      await assert.rejects(execute(), refusal);

      const rows = await rolledRows();
      const keys = rows.map((row) =>
        [row.employeeId, row.leaveCode, row.adjustmentType].join(),
      );
      assert.equal(new Set(keys).size, keys.length);
      for (const row of first) {
        assert.deepEqual(
          rows.find((item) => item.id === row.id),
          row,
        );
      }
      // The year after counts on the ledger once: 13 and 11 + 6.
      const [{ data }] = [
        await t.request(
          'GET',
          `/leave/balances?year=${NEXT}&employeeId=${staff.third}`,
          hr.token,
        ),
      ];
      const earned = data.find(
        (row: { leaveType: { code: string } }) => row.leaveType.code === 'EL',
      );
      assert.deepEqual([earned.carriedIn, earned.entitled], [6, 18]);
    } finally {
      await undo();
      await t.prisma.employee.update({
        where: { id: staff.plain! },
        data: { departmentId: a },
      });
    }
  });

  test('the preview counts only the people the next run will do', async () => {
    const [a, b, c] = departments as [number, number, number];
    const figures = (summary: Awaited<ReturnType<typeof preview>>) => ({
      people: summary.totalEmployees,
      carried: summary.totalDaysCarriedForward,
      lapsed: summary.totalDaysLapsed,
      departments: summary.departmentSummaries,
      rolledOverIds: summary.rolledOverIds,
      nothingLeft: summary.nothingLeft,
    });
    const statement = () =>
      one.leave.exportRolloverCsv(access, { year: YEAR, targetYear: NEXT });
    try {
      const before = await preview();
      const csv = await statement();
      assert.deepEqual(before.rolledOverIds, []);
      assert.equal(before.nothingLeft, false);

      const first = await execute(one, a);
      const after = await preview();
      assert.deepEqual(
        after.rolledOverIds,
        first.summary.records.map((record) => record.employeeId),
      );
      assert.equal(
        after.totalEmployees,
        before.totalEmployees - first.summary.totalEmployees,
      );
      assert.equal(
        after.totalDaysLapsed,
        before.totalDaysLapsed - first.summary.totalDaysLapsed,
      );
      assert.ok(
        !after.departmentSummaries.some((row) => row.departmentCode === 'ROA'),
      );
      // The statement still lists everyone.
      assert.deepEqual(after.records, before.records);
      assert.equal(await statement(), csv);

      assert.equal((await preview(a)).nothingLeft, true);
      assert.equal((await preview(b)).nothingLeft, false);
      await execute(one, b);
      const expected = figures(await preview());
      assert.deepEqual(figures((await execute()).summary), expected);

      // One person has nothing to carry or lapse, so no ledger entry either.
      const done = await preview();
      assert.equal(done.nothingLeft, true);
      assert.ok(!done.rolledOverIds.includes(staff.nothing!));
      assert.deepEqual(
        [done.totalDaysCarriedForward, done.totalDaysLapsed],
        [0, 0],
      );
      assert.equal((await preview(c)).nothingLeft, true);
      await assert.rejects(execute(), refusal);
    } finally {
      await undo();
    }
  });

  test('runs started together never do anyone twice', async () => {
    const [a, b] = departments as [number, number];
    for (const [left, right] of [
      [undefined, undefined],
      [a, undefined],
      [a, a],
    ]) {
      const results = await Promise.allSettled([
        execute(one, left),
        execute(two, right),
      ]);
      for (const result of results) {
        if (result.status === 'rejected') {
          assert.equal(result.reason.code, refusal.code, `${result.reason}`);
        }
      }
      assert.ok(results.some((result) => result.status === 'fulfilled'));
      const rows = await rolledRows({ employeeId: staff.plain! });
      const keys = rows.map((row) => row.leaveCode + row.adjustmentType);
      assert.ok(keys.length > 0);
      assert.equal(new Set(keys).size, keys.length);
      await undo();
    }
    // Different departments do not get in each other's way.
    await Promise.all([execute(one, a), execute(two, b)]);
    await undo();
  });

  test('the check is repeated when the rows are written', async () => {
    // Both runs worked out their entries before either had saved any.
    const entries = [
      {
        employeeId: staff.plain!,
        leaveCode: 'EL',
        policyYear: String(NEXT),
        adjustmentType: 'CARRY_FORWARD_CORRECTION' as const,
        days: 6,
        reason: `[ANNUAL_ROLLOVER_${YEAR}_${NEXT}] first`,
      },
    ];
    await one.policies.executeRolloverLedger(access, YEAR, NEXT, entries);
    // Another leave type, so the unique index alone would let it in.
    await assert.rejects(
      two.policies.executeRolloverLedger(access, YEAR, NEXT, [
        { ...entries[0]!, employeeId: staff.dept!, leaveCode: 'EL' },
        { ...entries[0]!, leaveCode: 'CL' },
      ]),
      refusal,
    );
    assert.equal((await rolledRows()).length, 1);
    await undo();
  });

  test('a policy that carries forward with no maximum stops the run', async () => {
    const where = {
      code: 'EL',
      policyYear: String(NEXT),
      departmentId: null,
      carryForwardLimit: 6,
    };
    const { id } = await t.prisma.leavePolicy.findFirstOrThrow({ where });
    const setLimit = (carryForwardLimit: number | null) =>
      t.prisma.leavePolicy.update({
        where: { id },
        data: { carryForwardLimit },
      });
    assert.deepEqual((await preview()).policiesWithoutLimit, []);
    await setLimit(null);
    try {
      assert.deepEqual((await preview()).policiesWithoutLimit, [
        `EL ${NEXT} (EL ${NEXT}, teaching)`,
      ]);
      await assert.rejects(execute(), {
        status: 409,
        code: 'CARRY_FORWARD_LIMIT_MISSING',
      });
      assert.equal((await rolledRows()).length, 0);
      // This department has its own policy, with a maximum.
      assert.deepEqual((await preview(vtu)).policiesWithoutLimit, []);
    } finally {
      await setLimit(6);
    }
  });

  test('names in the CSV cannot run as spreadsheet formulas', async () => {
    const name = '=HYPERLINK("http://x.test","a"),b';
    await t.prisma.employee.update({
      where: { id: staff.third! },
      data: { firstName: name },
    });
    const csv = await (
      await fetch(
        `${t.base}/leave/rollover/export?year=${YEAR}&departmentId=${departments[2]}`,
        { headers: { Authorization: `Bearer ${hr.token}` } },
      )
    ).text();
    const [header, ...lines] = csv.split('\r\n');
    assert.match(header!, /^Employee Code,Faculty Name,Department,/);
    const mine = lines.filter((line) => line.startsWith('RO-third,'));
    assert.ok(mine.length > 0);
    for (const line of mine) {
      assert.ok(
        line.startsWith(
          `RO-third,"'${name.replaceAll('"', '""')} Rollover",ROC,`,
        ),
        line,
      );
    }
  });
});
