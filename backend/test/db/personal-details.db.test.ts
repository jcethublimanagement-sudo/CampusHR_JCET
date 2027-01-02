// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import type { RoleName } from '../../src/modules/auth/permissions.js';
import { createPersonalDetailsRepository } from '../../src/modules/employees/personal-details.repository.js';
import { startTestApp } from './helpers.js';

const DAY_MS = 86_400_000;
const tomorrow = () =>
  new Date(campusDay().getTime() + DAY_MS).toISOString().slice(0, 10);

// Distinctive on purpose: the leak test looks for these exact values.
const SECRETS = {
  gender: 'TRANSGENDER',
  dateOfBirth: '1971-02-13',
  socialCategory: 'OBC',
  religiousCommunity: 'BUDDHIST',
  hasDisability: true,
  teachingSince: '1996-03-17',
  highestQualificationLevel: 'POST_DOCTORATE',
  teachingEligibility: 'PG_DIPLOMA',
  disciplineCategory: 'Zz-discipline-category',
  disciplineGroup: 'Zz-discipline-group',
  nonTeachingYears: 37,
  aicteId: 'Zz-aicte-id',
  vtuId: 'Zz-vtu-id',
  orcidId: '0000-0002-1825-009X',
  scopusId: 'Zz-scopus-id',
  address: 'Zz-house 9, Tilakwadi, Belagavi',
  emergencyContactName: 'Zz-contact-name',
  emergencyContactRelation: 'Zz-relation',
  emergencyContactPhone: '+91 77777 13579',
  bloodGroup: 'AB-',
};
/** The values that can't appear anywhere by chance. */
const LEAKS = Object.values(SECRETS).filter(
  (value): value is string => typeof value === 'string' && value.length > 4,
);

describe('personal details (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  const people = {} as Record<
    'admin' | 'hr' | 'principal' | 'hod' | 'faculty' | 'staff' | 'colleague',
    Person
  >;

  const mine = {
    email: { startsWith: 'pdt' },
    lastName: 'Test',
  };

  before(async () => {
    t = await startTestApp();
    const roles: Record<keyof typeof people, [RoleName, string]> = {
      admin: ['Super Admin', 'ADMIN'],
      hr: ['HR Admin', 'ADMIN'],
      principal: ['Principal', 'ADMIN'],
      hod: ['HOD', 'CSE'],
      faculty: ['Faculty', 'CSE'],
      staff: ['Non-Teaching Staff', 'CSE'],
      colleague: ['Faculty', 'CSE'],
    };
    for (const [key, [role, department]] of Object.entries(roles)) {
      people[key as keyof typeof people] = await t.person({
        key: `pdt${key}`,
        role,
        code: `PDT-${key}`.toUpperCase(),
        department,
      });
    }
  });
  beforeEach(async () => {
    await t.prisma.employeePersonalDetails.deleteMany({
      where: { employee: mine },
    });
    await t.prisma.auditLog.deleteMany({
      where: { resource: 'employee_personal_details' },
    });
  });
  after(async () => {
    await t.prisma.auditLog.deleteMany({
      where: { resource: 'employee_personal_details' },
    });
    await t.prisma.user.deleteMany({ where: { employee: mine } });
    await t.prisma.employee.deleteMany({ where: mine });
    await t.stop();
  });

  const view = (person: Person, id: string) =>
    t.request('GET', `/employees/${id}/personal`, person.token);
  const save = (person: Person, id: string, body: object) =>
    t.request('PATCH', `/employees/${id}/personal`, person.token, body);
  const audits = () =>
    t.prisma.auditLog.findMany({
      where: { resource: 'employee_personal_details' },
      orderBy: { createdAt: 'asc' },
    });
  const fails = async (
    reply: ReturnType<typeof t.request>,
    status: number,
    message?: RegExp,
  ) => {
    const { status: actual, error } = await reply;
    assert.equal(actual, status, error?.message);
    if (message) assert.match(error!.message, message);
    return error!;
  };

  describe('who can see and change what', () => {
    test('everyone opens their own record without an audit row', async () => {
      for (const person of Object.values(people)) {
        const own = await view(person, person.id);
        assert.equal(own.status, 200);
        assert.equal(own.data.updatedAt, null);
        assert.equal(own.data.gender, null);
        assert.equal(own.data.employeeId, undefined);
      }
      assert.deepEqual(await audits(), []);
    });

    test('only HR, the Principal and Super Admin open someone else’s, and each view is recorded', async () => {
      const { admin, hr, principal, hod, faculty, staff, colleague } = people;
      for (const person of [hod, faculty, staff]) {
        await fails(view(person, colleague.id), 404);
        await fails(
          save(person, colleague.id, { updatedAt: null, address: 'x' }),
          404,
        );
      }
      assert.deepEqual(await audits(), []);

      for (const person of [admin, hr, principal]) {
        assert.equal((await view(person, colleague.id)).status, 200);
      }
      const rows = await audits();
      assert.deepEqual(
        rows.map(({ action, resourceId, beforeJson, afterJson }) => ({
          action,
          resourceId,
          beforeJson,
          afterJson,
        })),
        [admin, hr, principal].map(() => ({
          action: 'employee.personal_details.view',
          resourceId: colleague.id,
          beforeJson: null,
          afterJson: null,
        })),
      );
      const { id: hrUser } = await t.prisma.user.findUniqueOrThrow({
        where: { employeeId: hr.id },
      });
      assert.equal(rows[1]!.actorUserId, hrUser);
    });

    test('people change only their contact details and research IDs', async () => {
      const own = {
        address: '12 College Road',
        emergencyContactName: 'Sunita',
        emergencyContactRelation: 'Sister',
        emergencyContactPhone: '98450 11221',
        bloodGroup: 'O+',
        orcidId: '0000-0002-1825-0097',
        scopusId: '57200000001',
      };
      const { hod, faculty, staff } = people;
      for (const person of [hod, faculty, staff]) {
        const saved = await save(person, person.id, {
          updatedAt: null,
          ...own,
        });
        assert.equal(saved.status, 200);
        const shown = (await view(person, person.id)).data;
        assert.equal(shown.updatedAt, saved.data.updatedAt);
        assert.equal(shown.address, own.address);
        for (const field of Object.keys(SECRETS)) {
          if (field in own) continue;
          const error = await fails(
            save(person, person.id, {
              updatedAt: shown.updatedAt,
              address: 'Changed',
              [field]: SECRETS[field as keyof typeof SECRETS],
            }),
            403,
          );
          assert.equal(error.code, 'FORBIDDEN');
        }
        assert.equal((await view(person, person.id)).data.address, own.address);
      }
    });

    test('HR saves every field and gets back no values', async () => {
      const { hr, faculty } = people;
      const saved = await save(hr, faculty.id, { updatedAt: null, ...SECRETS });
      assert.equal(saved.status, 200);
      assert.deepEqual(Object.keys(saved.data).sort(), [
        'changed',
        'updatedAt',
      ]);
      assert.deepEqual(
        [...saved.data.changed].sort(),
        Object.keys(SECRETS).sort(),
      );
      const { updatedAt, ...shown } = (await view(hr, faculty.id)).data;
      assert.deepEqual(shown, SECRETS);
      assert.equal(updatedAt, saved.data.updatedAt);
      // The person sees what HR recorded about them.
      assert.equal(
        (await view(faculty, faculty.id)).data.religiousCommunity,
        'BUDDHIST',
      );
      // An empty value clears a field; the others stay.
      const cleared = await save(hr, faculty.id, {
        updatedAt,
        vtuId: '',
        hasDisability: null,
      });
      assert.equal(cleared.status, 200);
      const after = (await view(hr, faculty.id)).data;
      assert.equal(after.vtuId, null);
      assert.equal(after.hasDisability, null);
      assert.equal(after.aicteId, SECRETS.aicteId);
    });

    test('changing needs both the private-details and the edit permission', async () => {
      const { hr, faculty } = people;
      for (const key of [
        'employee.update.all',
        'employee.read_sensitive.all',
      ]) {
        const grant = await t.prisma.rolePermission.findFirstOrThrow({
          where: {
            role: { name: 'HR Admin' },
            permission: { key },
          },
        });
        const where = {
          roleId_permissionId: {
            roleId: grant.roleId,
            permissionId: grant.permissionId,
          },
        };
        await t.prisma.rolePermission.delete({ where });
        try {
          await fails(
            save(hr, faculty.id, { updatedAt: null, address: 'x' }),
            403,
          );
        } finally {
          await t.prisma.rolePermission.create({ data: grant });
        }
      }
    });

    test('only HR changes the details of archived staff', async () => {
      const { hr, colleague } = people;
      await t.prisma.employee.update({
        where: { id: colleague.id },
        data: { status: 'ARCHIVED' },
      });
      try {
        assert.equal((await view(hr, colleague.id)).status, 200);
        const own = { updatedAt: null, address: 'x' };
        // Archived staff are signed out, even when their login was left on.
        await fails(save(colleague, colleague.id, own), 401);
        const saved = await save(hr, colleague.id, {
          updatedAt: null,
          gender: SECRETS.gender,
        });
        assert.equal(saved.status, 200);
        assert.partialDeepStrictEqual((await audits()).at(-1), {
          action: 'employee.personal_details.update',
          resourceId: colleague.id,
          afterJson: { fields: ['gender'] },
        });
      } finally {
        await t.prisma.employee.update({
          where: { id: colleague.id },
          data: { status: 'ACTIVE' },
        });
      }
    });

    test('unknown staff, signed-out callers and caching', async () => {
      const { hr, faculty } = people;
      await fails(view(hr, '00000000-0000-4000-8000-000000000000'), 404);
      await fails(view(hr, 'not-an-id'), 404);
      const url = `${t.base}/employees/${faculty.id}/personal`;
      const headers = { Authorization: `Bearer ${hr.token}` };
      for (const [init, status] of [
        [{ headers }, 200],
        [{}, 401],
        [{ method: 'PATCH', headers }, 400],
      ] as const) {
        const reply = await fetch(url, init);
        assert.equal(reply.status, status);
        assert.equal(reply.headers.get('cache-control'), 'no-store');
      }
    });
  });

  test('two people saving at once: the second is told to load the latest', async () => {
    const { hr, faculty } = people;
    // Both opened an empty record.
    const [first, second] = await Promise.all([
      save(hr, faculty.id, { updatedAt: null, address: 'From HR' }),
      save(faculty, faculty.id, { updatedAt: null, address: 'From me' }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    const loser = first.status === 409 ? first : second;
    assert.equal(loser.error!.code, 'RECORD_CHANGED');

    const opened = (await view(hr, faculty.id)).data;
    const saved = await save(faculty, faculty.id, {
      updatedAt: opened.updatedAt,
      address: 'Newer',
    });
    assert.equal(saved.status, 200);
    for (const updatedAt of [opened.updatedAt, null]) {
      const stale = await fails(
        save(hr, faculty.id, { updatedAt, address: 'Older' }),
        409,
      );
      assert.equal(stale.code, 'RECORD_CHANGED');
    }
    assert.equal((await view(hr, faculty.id)).data.address, 'Newer');
    // A save that skips the check is refused.
    await fails(save(hr, faculty.id, { address: 'Older' }), 400);
  });

  test('checks each value without repeating it', async () => {
    const { hr, faculty } = people; // Joined on 1 June 2020.
    const cases: [object, RegExp][] = [
      [{ dateOfBirth: '2020-06-01' }, /before the joining date/],
      [{ dateOfBirth: '13-02-1971' }, /dateOfBirth/],
      [
        { dateOfBirth: '1980-01-01', teachingSince: '1980-01-01' },
        /after the date of birth/,
      ],
      [{ teachingSince: tomorrow() }, /future/],
      [{ emergencyContactName: 'Zz-name' }, /name and phone/],
      [{ emergencyContactPhone: '98450 11221' }, /name and phone/],
      [{ emergencyContactRelation: 'Zz-relation' }, /name and phone/],
      [
        { emergencyContactName: 'Zz-name', emergencyContactPhone: 'Zz-12' },
        /phone/i,
      ],
      [{ orcidId: '0000-0002-1825-00971' }, /ORCID/],
      [{ orcidId: '0000-0002-1825-009A' }, /ORCID/],
      [{ nonTeachingYears: 61 }, /0.*60/],
      [{ nonTeachingYears: -1 }, /0.*60/],
      [{ gender: 'Zz-gender' }, /gender/],
      [{ bloodGroup: 'Zz-blood' }, /bloodGroup/],
      [{ address: 'Zz'.repeat(300) }, /address/],
      [{ salary: 98765 }, /salary/],
      [{}, /change/],
    ];
    for (const [body, message] of cases) {
      const error = await fails(
        save(hr, faculty.id, { updatedAt: null, ...body }),
        400,
        message,
      );
      for (const value of Object.values(body)) {
        assert.ok(!error.message.includes(String(value)), error.message);
      }
    }
    assert.equal(await t.prisma.employeePersonalDetails.count(), 0);
    assert.deepEqual(await audits(), []);

    const good = await save(hr, faculty.id, {
      updatedAt: null,
      dateOfBirth: '1980-01-01',
      teachingSince: '1980-01-02',
      nonTeachingYears: 60,
      orcidId: '0000-0002-1825-009x',
      emergencyContactName: 'Sunita',
      emergencyContactPhone: '98450 11221',
    });
    assert.equal(good.status, 200);
    let { updatedAt } = good.data;
    // The checks use the saved values too, and do not reveal them.
    for (const body of [
      { dateOfBirth: '1990-05-05' },
      { teachingSince: '1979-12-31' },
      { emergencyContactPhone: '' },
    ]) {
      const { message } = await fails(
        save(hr, faculty.id, { updatedAt, ...body }),
        400,
      );
      assert.doesNotMatch(message, /1980|1990|1979|Sunita|98450/);
    }
    const shown = (await view(hr, faculty.id)).data;
    assert.equal(shown.orcidId, '0000-0002-1825-009X');

    // A later change of joining date must not block unrelated edits.
    const joiningDate = new Date('1979-01-01T00:00:00Z');
    const { joiningDate: original } = await t.prisma.employee.findUniqueOrThrow(
      { where: { id: faculty.id } },
    );
    await t.prisma.employee.update({
      where: { id: faculty.id },
      data: { joiningDate },
    });
    const address = await save(faculty, faculty.id, {
      updatedAt,
      address: 'x',
    });
    await t.prisma.employee.update({
      where: { id: faculty.id },
      data: { joiningDate: original },
    });
    assert.equal(address.status, 200);
    ({ updatedAt } = address.data);
    const cleared = await save(hr, faculty.id, {
      updatedAt,
      emergencyContactName: null,
      emergencyContactPhone: null,
    });
    assert.equal(cleared.status, 200);
  });

  test('private values appear in no list, detail, audit row, report or CSV', async () => {
    const { admin, hr, hod, faculty } = people;
    // No updatedAt from a view: the refusals below must not reveal anything.
    const saved = await save(hr, faculty.id, { updatedAt: null, ...SECRETS });
    assert.equal(saved.status, 200);
    const stale = await save(hr, faculty.id, { updatedAt: null, address: 'x' });
    assert.equal(stale.status, 409);
    await view(hr, faculty.id);
    // An ordinary edit audits the whole employee record.
    const phone = await t.request(
      'PATCH',
      `/employees/${faculty.id}`,
      hr.token,
      { phone: '98450 11221' },
    );
    assert.equal(phone.status, 200);

    const range = '?from=2026-01-01&to=2026-06-30';
    const reports = [
      ...['attendance', 'leave', 'workload', 'continuity'].map(
        (name) => `/reports/${name}${range}`,
      ),
      '/accreditation/summary?',
    ];
    const paths = [
      '/employees?pageSize=100',
      ...LEAKS.map((value) => `/employees?search=${encodeURIComponent(value)}`),
      `/employees/${faculty.id}`,
      `/employees/${faculty.id}/service-history`,
      '/reports/summary',
      ...reports,
      ...reports.map((path) => `${path}&format=csv`),
    ];
    const outputs = [JSON.stringify([saved, stale, phone])];
    const read = async (token: string, path: string) => {
      const reply = await fetch(`${t.base}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(reply.status, 200, path);
      const text = await reply.text();
      outputs.push(text);
      return text;
    };
    for (const { token } of [hr, hod]) {
      for (const path of paths) {
        const text = await read(token, path);
        // Searching for a private value finds nobody.
        if (path.includes('search=')) {
          assert.equal(JSON.parse(text).meta.total, 0, path);
        }
      }
    }
    await read(admin.token, '/audit-logs?limit=100');
    await read(admin.token, '/audit-logs?format=csv');
    // Every audit row there is, not only the first page.
    outputs.push(JSON.stringify(await t.prisma.auditLog.findMany()));

    for (const output of outputs) {
      for (const value of LEAKS) {
        assert.ok(!output.includes(value), `${value} leaked`);
      }
    }
    const [update] = (await audits()).filter(
      (row) => row.action === 'employee.personal_details.update',
    );
    assert.deepEqual(
      (update!.afterJson as { fields: string[] }).fields.sort(),
      Object.keys(SECRETS).sort(),
    );
  });

  test('without its audit row, nothing is shown or saved', async () => {
    const { faculty } = people;
    const failing = t.prisma.$extends({
      query: {
        auditLog: {
          create() {
            throw new Error('audit unavailable');
          },
        },
      },
    }) as unknown as PrismaClient;
    const repo = createPersonalDetailsRepository(failing);
    const actor = { actorUserId: null };
    await assert.rejects(
      repo.view(faculty.id, { ...actor, isOwn: false }),
      /audit unavailable/,
    );
    await assert.rejects(
      repo.save(faculty.id, null, { address: 'x' }, { ...actor, isHr: true }),
      /audit unavailable/,
    );
    assert.equal(await t.prisma.employeePersonalDetails.count(), 0);
  });
});
