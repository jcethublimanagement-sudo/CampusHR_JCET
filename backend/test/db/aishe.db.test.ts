// Runs only through `npm run test:db` (see test/db/run.ts). The mapping rules
// are in test/aishe.test.ts; this covers access, history and the audit row.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import {
  AISHE_HEADERS,
  defaultAisheDate,
} from '../../src/modules/employees/aishe.routes.js';
import type { RoleName } from '../../src/modules/auth/permissions.js';
import { startTestApp } from './helpers.js';

type Person = { id: string; token: string };
type Teacher = {
  employeeId: string;
  employeeCode: string;
  missing: string[];
};

const iso = (date: Date) => date.toISOString().slice(0, 10);
const day = (date: string) => new Date(`${date}T00:00:00Z`);

describe('AISHE worksheet (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  const people = {} as Record<
    | 'admin'
    | 'hr'
    | 'principal'
    | 'hod'
    | 'teacher'
    | 'office'
    | 'gone'
    | 'old',
    Person
  >;
  const mine = { employeeCode: { startsWith: 'AIT-' } };
  // The year that ended on this date is over, so nothing here is in the future.
  const year = campusDay().getUTCFullYear() - 1;
  const asOf = `${year}-12-31`;

  before(async () => {
    t = await startTestApp();
    const roles: Record<keyof typeof people, [RoleName, string]> = {
      admin: ['Super Admin', 'Accountant'],
      hr: ['HR Admin', 'Accountant'],
      principal: ['Principal', 'Principal'],
      hod: ['HOD', 'Professor'],
      teacher: ['Faculty', 'Assistant Professor'],
      office: ['Non-Teaching Staff', 'Accountant'],
      gone: ['Faculty', 'Professor'],
      old: ['Faculty', 'Professor'],
    };
    for (const [key, [role, designation]] of Object.entries(roles)) {
      people[key as keyof typeof people] = await t.person({
        key: `ait${key}`,
        role,
        code: `AIT-${key}`.toUpperCase(),
        department: 'CSE',
        designation,
      });
    }
    const post = {
      departmentId: await t.department('CSE'),
      employmentType: 'PERMANENT' as const,
    };
    const professor = await t.designation('Professor');
    await t.prisma.employeeServiceEvent.createMany({
      data: [
        {
          ...post,
          employeeId: people.teacher.id,
          kind: 'JOINED',
          effectiveDate: day('2020-06-01'),
          designationId: await t.designation('Assistant Professor'),
        },
        {
          ...post,
          employeeId: people.gone.id,
          kind: 'JOINED',
          effectiveDate: day('2020-06-01'),
          designationId: professor,
        },
        {
          ...post,
          employeeId: people.gone.id,
          kind: 'LEFT',
          effectiveDate: day(`${year}-05-31`),
          designationId: professor,
        },
      ],
    });
    await t.prisma.exitRequest.createMany({
      data: (['RETIREMENT', 'DEATH'] as const).map((type) => ({
        employeeId: people.gone.id,
        type,
        reason: 'Zz-reason',
        noticeDate: day(`${year}-03-01`),
        lastWorkingDay: day(`${year}-05-31`),
        // Only the completed one counts.
        status: type === 'RETIREMENT' ? 'COMPLETED' : 'WITHDRAWN',
        approver: 'PRINCIPAL',
      })),
    });
    await t.prisma.employee.updateMany({
      where: { id: { in: [people.gone.id, people.old.id] } },
      data: { status: 'ARCHIVED' },
    });
    await t.prisma.employeePersonalDetails.create({
      data: {
        employeeId: people.teacher.id,
        gender: 'TRANSGENDER',
        dateOfBirth: day('1971-02-13'),
        religiousCommunity: 'BUDDHIST',
        disciplineGroup: '=Zz-discipline, group',
      },
    });
  });
  after(async () => {
    await t.prisma.employeePersonalDetails.deleteMany({
      where: { employee: mine },
    });
    await t.prisma.exitRequest.deleteMany({ where: { employee: mine } });
    await t.prisma.auditLog.deleteMany({
      where: {
        OR: [
          { resource: 'aishe' },
          { resourceId: { in: Object.values(people).map(({ id }) => id) } },
        ],
      },
    });
    await t.prisma.user.deleteMany({ where: { employee: mine } });
    await t.prisma.employee.deleteMany({ where: mine });
    await t.stop();
  });

  const read = async (person: Person, query = '') => {
    const reply = await fetch(`${t.base}/aishe/teachers${query}`, {
      headers: { Authorization: `Bearer ${person.token}` },
    });
    return { reply, text: await reply.text() };
  };
  const worksheet = async (query = `?asOf=${asOf}`) => {
    const { reply, text } = await read(people.hr, query);
    assert.equal(reply.status, 200, text);
    return JSON.parse(text).data as {
      asOf: string;
      teachers: Teacher[];
      leavingDateUnknown: Teacher[];
    };
  };
  const exports = () =>
    t.prisma.auditLog.findMany({ where: { resource: 'aishe' } });
  /** Our rows of the CSV by employee code; none has a line break in a cell. */
  const download = async () => {
    const { reply, text } = await read(people.hr, `?asOf=${asOf}&format=csv`);
    const [header, ...lines] = text.split('\r\n');
    assert.equal(header, AISHE_HEADERS.join(','));
    return {
      reply,
      line: (code: string) => lines.find((row) => row.startsWith(`${code},`)),
    };
  };

  test('HR, Principal and Super Admin only, in both formats', async () => {
    for (const person of [people.hod, people.teacher, people.office]) {
      for (const query of ['', '?format=csv']) {
        assert.equal((await read(person, query)).reply.status, 403);
      }
    }
    assert.equal((await t.request('GET', '/aishe/teachers')).status, 401);
    assert.deepEqual(await exports(), []);
    for (const person of [people.admin, people.hr]) {
      assert.equal((await read(person)).reply.status, 200);
    }
  });

  test('lists the teachers and what is missing, with no private values', async () => {
    const { reply, text } = await read(people.hr, `?asOf=${asOf}`);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(
      text,
      /transgender|buddhist|1971|Zz-|retire|death|reason/i,
    );
    const { teachers, leavingDateUnknown } = await worksheet();
    const codes = (rows: Teacher[]) =>
      rows
        .map(({ employeeCode }) => employeeCode)
        .filter((code) => code.startsWith('AIT-'));
    assert.deepEqual(codes(teachers), [
      'AIT-GONE',
      'AIT-HOD',
      'AIT-PRINCIPAL',
      'AIT-TEACHER',
    ]);
    assert.deepEqual(codes(leavingDateUnknown), ['AIT-OLD']);
    assert.deepEqual(
      teachers.find(({ employeeCode }) => employeeCode === 'AIT-TEACHER'),
      {
        employeeId: people.teacher.id,
        employeeCode: 'AIT-TEACHER',
        name: 'aitteacher Test',
        department: 'Computer Science & Engineering',
        missing: [
          'Mobile number',
          'Social category',
          'Person with disability',
          'Teaching since',
          'Highest qualification level',
          'Discipline category',
          'Highest qualification',
          'Eligibility qualification',
          'Years in other jobs',
        ],
      },
    );
    assert.deepEqual(await exports(), []);
  });

  test('checks the date and has a default', async () => {
    assert.equal(
      (await worksheet('')).asOf,
      iso(defaultAisheDate(campusDay())),
    );
    assert.equal((await worksheet(`?asOf=${year + 1}-12-31`)).asOf.length, 10);
    for (const query of [
      '?asOf=31-12-2025',
      `?asOf=${year + 2}-01-01`,
      '?format=xlsx',
    ]) {
      assert.equal((await read(people.hr, query)).reply.status, 400, query);
    }
  });

  test('each download is recorded without any values', async () => {
    const { reply, line } = await download();
    assert.equal(reply.status, 200);
    assert.match(reply.headers.get('content-type')!, /^text\/csv/);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal(
      reply.headers.get('content-disposition'),
      `attachment; filename="aishe-teachers-${asOf}.csv"`,
    );
    const teacher = line('AIT-TEACHER')!;
    assert.match(teacher, /,Transgender,Assistant Professor,,13-Feb-1971,/);
    // Text a spreadsheet would run as a formula stays text.
    assert.ok(teacher.includes(`"'=Zz-discipline, group"`));
    assert.ok(line('AIT-GONE')!.endsWith(`,Retired,31-May-${year}`));
    assert.equal(line('AIT-OLD'), undefined);

    const [row, ...others] = await exports();
    assert.deepEqual(others, []);
    assert.equal(row!.action, 'aishe.export');
    assert.equal(row!.resourceId, asOf);
    assert.ok(row!.actorUserId);
    assert.deepEqual(Object.keys(row!.afterJson as object), ['teachers']);
  });

  test('a corrected designation is not a promotion, a new posting is', async () => {
    const senior = await t.designation('Associate Professor');
    const edit = async (body: object) => {
      const reply = await t.request(
        'PATCH',
        `/employees/${people.teacher.id}`,
        people.hr.token,
        body,
      );
      assert.equal(reply.status, 200, reply.error?.message);
    };
    await edit({ designationId: senior, correction: true });
    let line = (await download()).line('AIT-TEACHER')!;
    assert.match(line, /,Associate Professor,/);
    assert.ok(line.endsWith(',Continue,'));

    await edit({
      designationId: await t.designation('Professor'),
      effectiveDate: `${year}-08-01`,
    });
    line = (await download()).line('AIT-TEACHER')!;
    assert.match(line, /,Professor,/);
    assert.ok(line.endsWith(`,Promoted,01-Aug-${year}`));
  });
});
