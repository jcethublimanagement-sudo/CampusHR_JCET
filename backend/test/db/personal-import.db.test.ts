// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { RoleName } from '../../src/modules/auth/permissions.js';
import { startTestApp } from './helpers.js';

type Person = { id: string; token: string };
type Row = Record<string, string>;
type Result = { rowNumber: number; status: string; message: string };

describe('personal details import (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  const people = {} as Record<
    'admin' | 'hr' | 'principal' | 'hod' | 'asha' | 'ravi' | 'gone',
    Person
  >;
  const mine = { employeeCode: { startsWith: 'PIT-' } };
  const audited = { resource: 'employee_personal_details' };

  before(async () => {
    t = await startTestApp();
    const roles: Record<keyof typeof people, RoleName> = {
      admin: 'Super Admin',
      hr: 'HR Admin',
      principal: 'Principal',
      hod: 'HOD',
      asha: 'Faculty',
      ravi: 'Faculty',
      gone: 'Faculty',
    };
    for (const [key, role] of Object.entries(roles)) {
      people[key as keyof typeof people] = await t.person({
        key: `pit${key}`,
        role,
        code: `PIT-${key}`.toUpperCase(),
        department: 'CSE',
      });
    }
    await t.prisma.employee.update({
      where: { id: people.gone.id },
      data: { status: 'ARCHIVED' },
    });
  });
  const clear = async () => {
    await t.prisma.employeePersonalDetails.deleteMany({
      where: { employee: mine },
    });
    await t.prisma.auditLog.deleteMany({ where: audited });
  };
  beforeEach(clear);
  after(async () => {
    await clear();
    await t.prisma.user.deleteMany({ where: { employee: mine } });
    await t.prisma.employee.deleteMany({ where: mine });
    await t.stop();
  });

  const send = (rows: unknown, options: object = {}, person = people.hr) =>
    t.request('POST', '/employees/personal-import', person.token, {
      rows,
      ...options,
    });
  const save = (rows: Row[]) => send(rows, { dryRun: false });
  const stored = (person: Person) =>
    t.prisma.employeePersonalDetails.findUnique({
      where: { employeeId: person.id },
    });
  const audits = () =>
    t.prisma.auditLog.findMany({
      where: audited,
      orderBy: { createdAt: 'asc' },
    });

  const FULL = {
    employeeCode: ' pit-asha ',
    gender: 'Female',
    dateOfBirth: '1985-09-05',
    socialCategory: 'general',
    religiousCommunity: 'Jain',
    hasDisability: 'no',
    teachingSince: '2010-06-01',
    highestQualificationLevel: 'Post Doctorate',
    teachingEligibility: 'PG diploma',
    disciplineCategory: 'Engineering',
    disciplineGroup: 'Civil',
    nonTeachingYears: '0',
    aicteId: '1-234',
    vtuId: 'V-1',
    orcidId: '0000-0002-1825-009x',
    scopusId: '57200000001',
    address: '12, College Road',
    emergencyContactName: 'Sunita',
    emergencyContactRelation: 'Sister',
    emergencyContactPhone: '98450 11221',
    bloodGroup: 'Bombay (Oh)',
  };

  test('HR, Principal and Super Admin only', async () => {
    const rows = [{ employeeCode: 'PIT-ASHA', address: 'x' }];
    for (const person of [people.hod, people.asha]) {
      assert.equal((await send(rows, {}, person)).status, 403);
    }
    const signedOut = await t.request(
      'POST',
      '/employees/personal-import',
      undefined,
      { rows },
    );
    assert.equal(signedOut.status, 401);
    assert.deepEqual(await audits(), []);
    for (const person of [people.admin, people.hr]) {
      assert.equal((await send(rows, {}, person)).status, 200);
    }
  });

  test('checks first by default, then saves every column', async () => {
    const check = await send([FULL]);
    assert.equal(check.status, 200);
    assert.deepEqual(check.data, {
      dryRun: true,
      totalRows: 1,
      validOrSavedCount: 1,
      errorCount: 0,
      results: [
        {
          rowNumber: 2,
          employeeCode: 'PIT-ASHA',
          status: 'VALID',
          message: 'Ready to save.',
        },
      ],
    });
    assert.equal(await stored(people.asha), null);

    const saved = await save([FULL]);
    assert.equal(saved.data.results[0].status, 'SAVED');
    const { employeeId, createdAt, updatedAt, ...row } = (await stored(
      people.asha,
    ))!;
    assert.ok(employeeId && createdAt && updatedAt);
    assert.deepEqual(row, {
      gender: 'FEMALE',
      dateOfBirth: new Date('1985-09-05T00:00:00Z'),
      socialCategory: 'GENERAL',
      religiousCommunity: 'JAIN',
      hasDisability: false,
      teachingSince: new Date('2010-06-01T00:00:00Z'),
      highestQualificationLevel: 'POST_DOCTORATE',
      teachingEligibility: 'PG_DIPLOMA',
      disciplineCategory: 'Engineering',
      disciplineGroup: 'Civil',
      nonTeachingYears: 0,
      aicteId: '1-234',
      vtuId: 'V-1',
      orcidId: '0000-0002-1825-009X',
      scopusId: '57200000001',
      address: '12, College Road',
      emergencyContactName: 'Sunita',
      emergencyContactRelation: 'Sister',
      emergencyContactPhone: '98450 11221',
      bloodGroup: 'Bombay (Oh)',
    });
  });

  test('blank cells change nothing, and good rows save beside bad ones', async () => {
    await save([FULL]);
    const reply = await save([
      {
        employeeCode: 'PIT-ASHA',
        address: 'New house',
        vtuId: '',
        gender: ' ',
      },
      { employeeCode: 'PIT-RAVI', address: '', vtuId: 'V-2', gender: 'Zz' },
      { employeeCode: 'PIT-HOD', address: '', vtuId: 'V-3', gender: '' },
    ]);
    assert.deepEqual(
      reply.data.results.map(({ status }: Result) => status),
      ['SAVED', 'ERROR', 'SAVED'],
    );
    assert.equal(reply.data.validOrSavedCount, 2);
    assert.equal(reply.data.errorCount, 1);
    const asha = (await stored(people.asha))!;
    assert.equal(asha.address, 'New house');
    assert.equal(asha.vtuId, 'V-1');
    assert.equal(asha.gender, 'FEMALE');
    assert.equal(await stored(people.ravi), null);
    assert.equal((await stored(people.hod))!.vtuId, 'V-3');
  });

  test('includes archived staff', async () => {
    const reply = await save([{ employeeCode: 'PIT-GONE', gender: 'Female' }]);
    assert.equal(reply.data.results[0].status, 'SAVED');
    assert.equal((await stored(people.gone))!.gender, 'FEMALE');
    assert.partialDeepStrictEqual((await audits())[0], {
      action: 'employee.personal_details.update',
      resourceId: people.gone.id,
    });
  });

  test('finds a code stored in small letters, but never guesses', async () => {
    const { id } = people.ravi;
    const store = (employeeCode: string) =>
      t.prisma.employee.update({ where: { id }, data: { employeeCode } });
    const first = async (employeeCode: string, dryRun: boolean) =>
      (await send([{ employeeCode, address: 'x' }], { dryRun })).data
        .results[0] as Result;
    try {
      await store('pit-r_vi');
      for (const code of ['pit-r_vi', 'PIT-R_VI']) {
        assert.equal((await first(code, true)).status, 'VALID');
        assert.equal((await first(code, false)).status, 'SAVED');
      }
      assert.equal((await stored(people.ravi))!.address, 'x');
      assert.match((await first('PIT-RAVI', true)).message, /No employee/);

      // Two people whose codes differ only in capitals.
      await store('pit-asha');
      for (const dryRun of [true, false]) {
        const result = await first('PIT-ASHA', dryRun);
        assert.equal(result.status, 'ERROR');
        assert.match(result.message, /More than one/);
      }
      assert.equal(await stored(people.asha), null);
    } finally {
      await store('PIT-RAVI');
    }
  });

  test('new staff imported with a code in small letters can be found', async () => {
    const created = await t.request(
      'POST',
      '/employees/bulk-import',
      people.hr.token,
      {
        dryRun: false,
        rows: [
          {
            employeeCode: 'pit-new',
            firstName: 'New',
            lastName: 'Test',
            email: 'pitnew@jcet.test',
            departmentCode: 'CSE',
            designationName: 'Professor',
            joiningDate: '2024-07-01',
          },
        ],
      },
    );
    assert.equal(created.status, 201);
    assert.equal(created.data.results[0].employeeCode, 'pit-new', 'as typed');
    await t.prisma.employee.findUniqueOrThrow({
      where: { employeeCode: 'PIT-NEW' },
    });
  });

  test('refuses the whole file for an unknown or missing column', async () => {
    const good = { employeeCode: 'PIT-ASHA', address: 'x' };
    for (const [rows, message] of [
      // Even if every cell in it is empty, or only one row has it.
      [[good, { ...good, salary: '' }], /salary/],
      [[{ ...good, Gender: 'Female' }], /Gender/],
      [[{ address: 'x' }], /employeeCode/],
      [[], /rows/],
      [Array.from({ length: 301 }, () => good), /300/],
      [[{ ...good, nonTeachingYears: 4 }], /rows/],
    ] as const) {
      const reply = await send(rows, { dryRun: false });
      assert.equal(reply.status, 400);
      assert.match(reply.error!.message, message);
    }
    assert.equal(await stored(people.asha), null);
    assert.equal((await send(Array(300).fill(good))).status, 200);
  });

  test('says what is wrong with a row without repeating it', async () => {
    const cases: [Row, RegExp][] = [
      [{ employeeCode: '' }, /employee code/i],
      [{ employeeCode: 'Zz-nobody', address: 'x' }, /No employee/],
      [{ gender: '', address: ' ' }, /No details/],
      [{ gender: 'Zz-value' }, /gender.*FEMALE/],
      [{ bloodGroup: 'Zz-value' }, /bloodGroup.*AB-/],
      [{ dateOfBirth: '05/09/1985' }, /dateOfBirth.*YYYY-MM-DD/],
      [{ teachingSince: '2010-02-30' }, /teachingSince.*YYYY-MM-DD/],
      [{ hasDisability: 'Zz-value' }, /hasDisability.*Yes or No/],
      [{ nonTeachingYears: '4.5' }, /nonTeachingYears.*0.*60/],
      [{ nonTeachingYears: '61' }, /nonTeachingYears.*0.*60/],
      [{ orcidId: 'Zz-value' }, /orcidId.*0000/],
      [{ emergencyContactPhone: 'Zz-value' }, /emergencyContactPhone.*phone/],
      [{ address: 'Zz'.repeat(300) }, /address.*500/],
      [{ dateOfBirth: '1990-01-01', teachingSince: '1989-01-01' }, /after/],
      [{ dateOfBirth: '2020-06-01' }, /before the joining date/],
    ];
    for (const [cells, message] of cases) {
      const reply = await send([{ employeeCode: 'PIT-ASHA', ...cells }]);
      const [result] = reply.data.results as Result[];
      assert.equal(result!.status, 'ERROR', JSON.stringify(cells));
      assert.match(result!.message, message);
      assert.doesNotMatch(result!.message, /Zz|1990|05\/09|61/);
    }
    // The second row for one person is refused.
    const twice = await save([
      { employeeCode: 'PIT-ASHA', address: 'First' },
      { employeeCode: 'pit-asha', address: 'Second' },
    ]);
    assert.match(twice.data.results[1].message, /more than once/);
    assert.equal((await stored(people.asha))!.address, 'First');
  });

  test('only a real save compares with saved details, and records refusals', async () => {
    const reply = async (cells: Row, dryRun = true) =>
      (await send([{ employeeCode: 'PIT-RAVI', ...cells }], { dryRun })).data;
    const cells: Row[] = [
      { teachingSince: '1981-04-06' },
      { teachingSince: '1981-04-08' },
      { emergencyContactPhone: '98450 11221' },
      { emergencyContactRelation: 'Sister' },
    ];
    // The same answers whether or not anything is saved.
    const checks = () => Promise.all(cells.map((row) => reply(row)));
    const before = await checks();
    assert.ok(before.every((data) => data.results[0].status === 'VALID'));
    await save([{ employeeCode: 'PIT-RAVI', dateOfBirth: '1981-04-07' }]);
    assert.deepEqual(await checks(), before);

    await t.prisma.auditLog.deleteMany({ where: audited });
    for (const [row, message] of [
      [cells[0]!, /after the date of birth/],
      [cells[2]!, /name and phone/],
    ] as const) {
      const [result] = (await reply(row, false)).results as Result[];
      assert.equal(result!.status, 'ERROR');
      assert.match(result!.message, message);
      assert.doesNotMatch(result!.message, /1981/);
    }
    for (const { action, afterJson } of await audits()) {
      assert.equal(action, 'employee.personal_details.import');
      assert.deepEqual(afterJson, {
        dryRun: false,
        totalRows: 1,
        savedRows: 0,
        refusedEmployeeIds: [people.ravi.id],
      });
    }
    // The other cells fit what is saved.
    const saved = await reply(cells[1]!, false);
    assert.equal(saved.results[0].status, 'SAVED');
  });

  test('a check can’t be used to test guesses, and everything is recorded', async () => {
    await save([FULL]);
    await t.prisma.auditLog.deleteMany({ where: audited });
    const guess = (gender: string) =>
      send([{ employeeCode: 'PIT-ASHA', gender }]);
    // The right and the wrong guess look the same.
    assert.deepEqual((await guess('Female')).data, (await guess('Male')).data);
    const rows = await audits();
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.equal(row.action, 'employee.personal_details.import');
      assert.deepEqual(row.afterJson, { dryRun: true, totalRows: 1 });
      assert.ok(row.actorUserId);
    }

    await t.prisma.auditLog.deleteMany({ where: audited });
    await save([
      { employeeCode: 'PIT-ASHA', vtuId: 'Zz-secret' },
      { employeeCode: 'PIT-RAVI', address: 'Zz-secret', aicteId: 'Zz-secret' },
      { employeeCode: 'PIT-NOBODY', address: 'Zz-secret' },
    ]);
    const saved = await audits();
    assert.ok(!JSON.stringify(saved).includes('Zz-secret'));
    const people_ = saved.filter(({ action }) => action.endsWith('.update'));
    assert.deepEqual(
      Object.fromEntries(
        people_.map(({ resourceId, afterJson }) => [resourceId, afterJson]),
      ),
      {
        [people.asha.id]: { fields: ['vtuId'] },
        [people.ravi.id]: { fields: ['address', 'aicteId'] },
      },
    );
    const batch = saved.filter(({ action }) => action.endsWith('.import'));
    assert.deepEqual(
      batch.map(({ afterJson }) => afterJson),
      [{ dryRun: false, totalRows: 3, savedRows: 2, refusedEmployeeIds: [] }],
    );
  });
});
