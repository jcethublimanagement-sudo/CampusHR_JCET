// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp } from './helpers.js';

// 2036-01-07 is a Monday. No other test uses this year.
describe('OOD and ODE semester limit (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let faculty: { id: string; token: string };
  let office: { id: string; token: string };
  let yearId: string;
  let ood: number;

  const duty = (token: string, startDate: string, endDate = startDate) =>
    t.request('POST', '/on-duty', token, {
      category: 'CONFERENCE_SEMINAR',
      title: 'Seminar',
      description: 'Presenting a paper',
      venue: 'VTU Belagavi',
      startDate,
      endDate,
    });
  const leave = (startDate: string, endDate = startDate) =>
    t.request('POST', '/leave/requests', faculty.token, {
      leaveTypeId: ood,
      startDate,
      endDate,
      reason: 'University work',
    });

  before(async () => {
    t = await startTestApp();
    faculty = await t.person({
      key: 'sl-faculty',
      role: 'Faculty',
      code: 'SL-CSE-001',
      department: 'CSE',
    });
    office = await t.person({
      key: 'sl-office',
      role: 'Non-Teaching Staff',
      code: 'SL-ADM-001',
      department: 'ADMIN',
      designation: 'Office Assistant',
    });
    ({ id: ood } = await t.prisma.leaveType.findUniqueOrThrow({
      where: { code: 'OOD' },
    }));
    ({ id: yearId } = await t.prisma.academicYear.create({
      data: {
        name: '2035-36 semester limit',
        startDate: new Date('2035-08-01'),
        endDate: new Date('2036-07-31'),
      },
    }));
  });
  after(async () => {
    const people = { in: [faculty.id, office.id] };
    await t.prisma.leaveRequest.deleteMany({ where: { employeeId: people } });
    await t.prisma.onDutyRequest.deleteMany({ where: { employeeId: people } });
    await t.prisma.academicYear.delete({ where: { id: yearId } });
    await t.prisma.user.deleteMany({ where: { employeeId: people } });
    await t.prisma.employee.deleteMany({ where: { id: people } });
    await t.stop();
  });

  test('without a semester the request is refused with what HR must do', async () => {
    // No semester anywhere starts on or before 2001.
    const refused = await duty(faculty.token, '2001-01-08');
    assert.equal(refused.error?.code, 'SEMESTER_NOT_SET');
  });

  test('leave and On Duty share 6 days a semester', async () => {
    await t.prisma.semester.createMany({
      data: [
        ['Even 2036', '2036-01-01', '2036-06-30'],
        ['Odd 2036', '2036-08-01', '2036-12-31'],
      ].map(([name, start, end]) => ({
        academicYearId: yearId,
        name: name!,
        startDate: new Date(start!),
        endDate: new Date(end!),
      })),
    });
    await t.prisma.onDutyRequest.deleteMany({
      where: { employeeId: faculty.id },
    });

    // Monday to Wednesday as On Duty, Monday to Wednesday as leave.
    assert.equal(
      (await duty(faculty.token, '2036-02-04', '2036-02-06')).status,
      201,
    );
    assert.equal((await leave('2036-02-11', '2036-02-13')).status, 201);

    // Valuation after teaching ends still counts in this semester.
    for (const attempt of [
      duty(faculty.token, '2036-07-14'),
      leave('2036-07-15'),
    ]) {
      const refused = await attempt;
      assert.equal(
        refused.error?.code,
        'SEMESTER_LIMIT',
        JSON.stringify(refused),
      );
    }
    assert.equal((await duty(faculty.token, '2036-08-04')).status, 201);

    // Past the last semester's end there is nothing to count against.
    const late = await duty(faculty.token, '2037-01-05');
    assert.equal(late.error?.code, 'SEMESTER_NOT_SET');
  });

  test('one date is used once, and one request stays in one semester', async () => {
    await t.prisma.leaveRequest.deleteMany({
      where: { employeeId: faculty.id },
    });
    await t.prisma.onDutyRequest.deleteMany({
      where: { employeeId: faculty.id },
    });
    assert.equal(
      (await duty(faculty.token, '2036-02-04', '2036-02-06')).status,
      201,
    );
    for (const attempt of [
      duty(faculty.token, '2036-02-06', '2036-02-07'),
      leave('2036-02-04'),
    ])
      assert.equal((await attempt).error?.code, 'OVERLAP');
    const split = await duty(faculty.token, '2036-07-31', '2036-08-01');
    assert.equal(split.error?.code, 'SEMESTER_SPLIT');
  });

  test('a mapping HR switched off is ignored', async () => {
    const where = { dutyCategory: 'CONFERENCE_SEMINAR' as const };
    const before = await t.prisma.onDutyDutyMapping.findUnique({ where });
    const off = { targetLeaveCode: 'ODE', active: false };
    await t.prisma.onDutyDutyMapping.upsert({
      where,
      create: { ...where, ...off, title: 'Seminar' },
      update: off,
    });
    try {
      // 3 OOD days are used, so 4 more pass the limit only if counted as ODE.
      const refused = await duty(faculty.token, '2036-03-03', '2036-03-06');
      assert.equal(refused.error?.code, 'SEMESTER_LIMIT');
      assert.match(refused.error!.message, /^OOD/);
    } finally {
      if (before)
        await t.prisma.onDutyDutyMapping.update({
          where,
          data: {
            targetLeaveCode: before.targetLeaveCode,
            active: before.active,
          },
        });
      else await t.prisma.onDutyDutyMapping.delete({ where });
    }
  });

  test('two requests at once never answer 500 or pass the limit', async () => {
    const answers = await Promise.all([
      duty(faculty.token, '2036-03-10', '2036-03-12'),
      duty(faculty.token, '2036-03-17', '2036-03-19'),
    ]);
    for (const { status } of answers)
      assert.ok([201, 400, 409].includes(status), String(status));
    assert.ok(answers.filter(({ status }) => status === 201).length <= 1);
  });

  test('non-teaching staff cannot apply for On Duty', async () => {
    assert.equal((await duty(office.token, '2036-08-05')).status, 403);
    const asLeave = await t.request('POST', '/leave/requests', office.token, {
      leaveTypeId: ood,
      startDate: '2036-08-05',
      endDate: '2036-08-05',
      reason: 'University work',
    });
    assert.equal(asLeave.status, 400);
    assert.match(asLeave.error!.message, /teaching staff/);
  });
});
