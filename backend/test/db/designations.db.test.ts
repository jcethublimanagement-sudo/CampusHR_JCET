import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp } from './helpers.js';

type App = Awaited<ReturnType<typeof startTestApp>>;
type Person = Awaited<ReturnType<App['person']>>;

describe('job titles (PostgreSQL)', () => {
  let t: App;
  let hr: Person;
  let hod: Person;
  let titleId: number;

  before(async () => {
    t = await startTestApp();
    const add = (key: string, role: Parameters<App['person']>[0]['role']) =>
      t.person({
        key: `dg${key}`,
        role,
        code: `DG-${key.toUpperCase()}`,
        department: 'ADMIN',
        designation: 'Office Assistant',
      });
    hr = await add('hr', 'HR Admin');
    hod = await add('hod', 'HOD');
  });

  after(async () => {
    const people = { employeeCode: { startsWith: 'DG-' } };
    await t.prisma.employee.updateMany({
      where: people,
      data: {
        status: 'ARCHIVED',
        designationId: await t.designation('Office Assistant'),
      },
    });
    const titles = { name: { startsWith: 'DG ' } };
    await t.prisma.employeeServiceEvent.deleteMany({
      where: { designation: titles },
    });
    await t.prisma.designation.deleteMany({ where: titles });
    await t.stop();
  });

  const create = (who: Person, body: Record<string, unknown>) =>
    t.request('POST', '/designations', who.token, body);
  const change = (id: number, body: Record<string, unknown>, who = hr) =>
    t.request('PATCH', `/designations/${id}`, who.token, body);

  test('HR adds a title once, whatever the capitals, and it is audited', async () => {
    const body = {
      name: 'DG  Lab  Helper',
      category: 'NON_TEACHING',
      level: 5,
    };
    assert.equal((await create(hod, body)).status, 403);
    const added = await create(hr, body);
    assert.equal(added.status, 201, added.error?.message);
    assert.equal(added.data.name, 'DG Lab Helper');
    titleId = added.data.id;
    const again = await create(hr, { ...body, name: 'dg lab helper' });
    assert.equal(again.status, 409);
    assert.equal(
      again.error?.message,
      'The job title “DG Lab Helper” already exists.',
    );
    assert.equal((await create(hr, { ...body, level: 0 })).status, 400);
    const audit = await t.prisma.auditLog.findFirst({
      where: { resource: 'designation', resourceId: String(titleId) },
    });
    assert.equal(audit?.action, 'designation.create');
  });

  test('two people adding one title at once make it once', async () => {
    const add = (name: string) =>
      create(hr, { name, category: 'TEACHING', level: 4 });
    const results = await Promise.all([add('DG Tutor'), add('DG TUTOR')]);
    assert.deepEqual(results.map((row) => row.status).sort(), [201, 409]);
  });

  test('bulk import accepts a title added in the app', async () => {
    const imported = await t.request(
      'POST',
      '/employees/bulk-import',
      hr.token,
      {
        dryRun: false,
        rows: [
          {
            employeeCode: 'DG-IMPORT',
            firstName: 'Import',
            lastName: 'Test',
            email: 'dgimport@jcet.test',
            departmentCode: 'ADMIN',
            designationName: 'dg lab helper',
            joiningDate: '2024-06-01',
          },
        ],
      },
    );
    assert.ok([200, 201].includes(imported.status), imported.error?.message);
    const employee = await t.prisma.employee.findUniqueOrThrow({
      where: { employeeCode: 'DG-IMPORT' },
    });
    assert.equal(employee.designationId, titleId);
  });

  test('a title in use can be renamed but not switched to teaching', async () => {
    const renamed = await change(titleId, { name: 'DG Lab Assistant' });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.data.name, 'DG Lab Assistant');
    assert.equal((await change(titleId, { name: 'dg tutor' })).status, 409);
    const switched = await change(titleId, { category: 'TEACHING' });
    assert.equal(switched.status, 409);
    assert.match(switched.error?.message ?? '', /in use/);
    assert.equal((await change(titleId, { level: 6 })).data.level, 6);
    assert.equal((await change(titleId, { level: 6 }, hod)).status, 403);
    assert.equal((await change(999999, { level: 6 })).status, 404);
  });

  test('an unused title can switch, and built-in names stay', async () => {
    const { id } = await t.prisma.designation.findFirstOrThrow({
      where: { name: { equals: 'DG Tutor', mode: 'insensitive' } },
    });
    const switched = await change(id, { category: 'NON_TEACHING' });
    assert.equal(switched.data.category, 'NON_TEACHING');

    const builtIn = await t.designation('Professor');
    const refused = await change(builtIn, { name: 'DG Professor' });
    assert.equal(refused.status, 409);
    assert.equal(
      (await change(builtIn, { category: 'NON_TEACHING' })).status,
      409,
    );
  });
});
