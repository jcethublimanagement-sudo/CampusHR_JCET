// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startTestApp } from './helpers.js';

// 2041-01-07 is a Monday. No other test uses this year.
describe('a holiday added after leave (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let hr: { id: string; token: string };
  let faculty: { id: string; token: string };
  let yearId: string;
  const date = (day: number) => `2041-01-${String(day).padStart(2, '0')}`;

  const leave = async (
    start: number,
    end: number,
    days: number,
    more: {
      code?: string;
      halfDay?: 'FIRST';
      status?: 'PENDING' | 'APPROVED' | 'REJECTED';
      policySnapshot?: object;
    } = {},
  ) => {
    const { code = 'CL', status = 'APPROVED', ...rest } = more;
    const type = await t.prisma.leaveType.findUniqueOrThrow({
      where: { code },
    });
    return t.prisma.leaveRequest.create({
      data: {
        employeeId: faculty.id,
        departmentId: await t.department('CSE'),
        leaveTypeId: type.id,
        startDate: new Date(date(start)),
        endDate: new Date(date(end)),
        days,
        reason: 'Recount test',
        status,
        approverRoles: [],
        ...rest,
      },
    });
  };
  const daysOf = async ({ id }: { id: string }) =>
    (await t.prisma.leaveRequest.findUniqueOrThrow({ where: { id } })).days;
  const add = async (path: string, body?: object, method = 'POST') => {
    const response = await fetch(`${t.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${hr.token}`,
        'Content-Type': 'application/json',
      },
      body: body && JSON.stringify(body),
    });
    assert.ok(
      response.ok,
      `${response.status} ${await response.clone().text()}`,
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (response.status === 204 ? null : await response.json()) as any;
  };
  const remove = async (day: number, period = false) => {
    const { id } = await t.prisma.calendarDay.findFirstOrThrow({
      where: { academicYearId: yearId, date: new Date(date(day)) },
    });
    await add(
      `/academic-calendar/${id}${period ? '/period' : ''}`,
      undefined,
      'DELETE',
    );
  };
  const holiday = (day: number, more: object = {}) =>
    add('/academic-calendar', {
      date: date(day),
      dayType: 'PUBLIC_HOLIDAY',
      title: 'New holiday',
      ...more,
    });
  const alerts = () =>
    t.prisma.notification.findMany({
      where: { user: { employeeId: faculty.id }, kind: 'leave.recounted' },
      orderBy: { createdAt: 'asc' },
    });
  const audits = ({ id }: { id: string }) =>
    t.prisma.auditLog.findMany({
      where: { resourceId: id },
      orderBy: { createdAt: 'asc' },
    });

  before(async () => {
    t = await startTestApp();
    hr = await t.person({
      key: 'hrc-hr',
      role: 'HR Admin',
      code: 'HRC-1',
      department: 'ADMIN',
    });
    faculty = await t.person({
      key: 'hrc-fac',
      role: 'Faculty',
      code: 'HRC-2',
      department: 'CSE',
    });
    ({ id: yearId } = await t.prisma.academicYear.create({
      data: {
        name: '2040-41 recount',
        startDate: new Date('2040-08-01'),
        endDate: new Date('2041-07-31'),
      },
    }));
  });
  beforeEach(async () => {
    await t.prisma.calendarDay.deleteMany({
      where: { academicYearId: yearId },
    });
    await t.prisma.leaveRequest.deleteMany({
      where: { employeeId: faculty.id },
    });
    await t.prisma.notification.deleteMany({
      where: { user: { employeeId: faculty.id } },
    });
  });
  after(async () => {
    const people = { in: [hr.id, faculty.id] };
    await t.prisma.leaveRequest.deleteMany({ where: { employeeId: people } });
    const users = await t.prisma.user.findMany({
      where: { employeeId: people },
    });
    await t.prisma.auditLog.deleteMany({
      where: { actorUserId: { in: users.map(({ id }) => id) } },
    });
    await t.prisma.academicYear.delete({ where: { id: yearId } });
    await t.prisma.user.deleteMany({ where: { employeeId: people } });
    await t.prisma.employee.deleteMany({ where: { id: people } });
    await t.stop();
  });

  test('one holiday gives the day back, once, with a record and a notice', async () => {
    const approved = await leave(8, 10, 3);
    const waiting = await leave(14, 16, 3, { status: 'PENDING' });
    const rejected = await leave(9, 9, 1, { status: 'REJECTED' });
    await holiday(9);
    assert.equal(await daysOf(approved), 2);
    assert.equal(await daysOf(waiting), 3);
    assert.equal(await daysOf(rejected), 1);
    const [record] = await audits(approved);
    assert.equal(record?.action, 'leave.recount');
    assert.deepEqual(record?.beforeJson, { days: 3 });
    const [alert, ...others] = await alerts();
    assert.equal(others.length, 0);
    assert.match(alert!.body, /now counts as 2 days instead of 3 days/);

    await holiday(15);
    assert.equal(await daysOf(waiting), 2);
  });

  test('a period, an import and an edit do the same', async () => {
    const whole = await leave(7, 19, 12);
    await add('/academic-calendar/range', {
      startDate: date(8),
      endDate: date(9),
      dayType: 'PUBLIC_HOLIDAY',
      title: 'Festival',
    });
    assert.equal(await daysOf(whole), 10);
    await add('/academic-calendar/holidays/bulk', {
      dryRun: true,
      rows: [{ date: date(11), name: 'Eleventh' }],
    });
    assert.equal(await daysOf(whole), 10);
    await add('/academic-calendar/holidays/bulk', {
      dryRun: false,
      rows: [
        { date: date(11), name: 'Eleventh' },
        { date: date(13), name: 'A Sunday' },
      ],
    });
    assert.equal(await daysOf(whole), 9);
    const entry = await t.prisma.calendarDay.create({
      data: {
        academicYearId: yearId,
        date: new Date(date(28)),
        dayType: 'PUBLIC_HOLIDAY',
        isWorkingDay: false,
        title: 'Moves',
        appliesToEmployeeType: 'ALL',
      },
    });
    const later = await leave(28, 30, 2);
    // Moving it to another day of the leave changes nothing.
    await add(`/academic-calendar/${entry.id}`, { date: date(29) }, 'PATCH');
    assert.equal(await daysOf(later), 2);
    // Moving it away would add a day that was never charged.
    await add(`/academic-calendar/${entry.id}`, { date: date(16) }, 'PATCH');
    assert.equal(await daysOf(later), 2);
    assert.equal(await daysOf(whole), 8);
  });

  test('leave the holiday does not concern keeps its days', async () => {
    const calendarDays = await leave(8, 10, 3, {
      policySnapshot: { entitlementUnit: 'CALENDAR_DAYS' },
    });
    // Taken before any vacation was declared, so counted in working days.
    const vacation = await leave(14, 16, 3, { code: 'VL' });
    await holiday(9);
    await holiday(15, { appliesToEmployeeType: 'NON_TEACHING' });
    assert.equal(await daysOf(calendarDays), 3);
    assert.equal(await daysOf(vacation), 3);
    await holiday(16);
    assert.equal(await daysOf(vacation), 2);
  });

  test('leave with no working day left is charged 0 days, and said once', async () => {
    const whole = await leave(9, 9, 1);
    const half = await leave(10, 10, 0.5, {
      halfDay: 'FIRST',
      status: 'PENDING',
    });
    await holiday(9);
    await holiday(10);
    assert.equal(await daysOf(whole), 0);
    assert.equal(await daysOf(half), 0);
    // A holiday may sit inside a vacation, so the same dates change again.
    await add('/academic-calendar/range', {
      startDate: date(8),
      endDate: date(12),
      dayType: 'VACATION',
      title: 'Vacation',
    });
    assert.deepEqual(
      (await audits(whole)).map(({ action }) => action),
      ['leave.recount'],
    );
    const said = (await alerts()).map(({ body }) => body);
    assert.equal(said.length, 2);
    assert.match(said[0]!, /1 day is back in your leave balance/);
    assert.match(said[1]!, /0\.5 days are back in your leave balance/);
  });

  test('removing a mistaken entry charges the days again, and no more', async () => {
    const short = await leave(9, 9, 1);
    const half = await leave(10, 10, 0.5, { halfDay: 'FIRST' });
    // Charged 5 of its 6 working days, which it never exceeds.
    const whole = await leave(7, 12, 5);
    await holiday(9);
    await holiday(10);
    assert.deepEqual(
      [await daysOf(short), await daysOf(half), await daysOf(whole)],
      [0, 0, 4],
    );
    await t.prisma.notification.deleteMany({
      where: { user: { employeeId: faculty.id } },
    });
    await remove(9);
    assert.equal(await daysOf(short), 1);
    assert.equal(await daysOf(whole), 5);
    const bodies = (await alerts()).map(({ body }) => body).join('\n');
    assert.match(bodies, /now counts as 1 day instead of 0 days/);
    assert.match(bodies, /1 more day is taken from your leave balance/);
    await remove(10);
    assert.equal(await daysOf(half), 0.5);
    assert.equal(await daysOf(whole), 5);
    assert.deepEqual(
      (await audits(short)).map(({ afterJson }) => afterJson).at(-1),
      { days: 1 },
    );
  });

  test('removing a whole period, or moving an entry away, does the same', async () => {
    const whole = await leave(14, 19, 6);
    await add('/academic-calendar/range', {
      startDate: date(14),
      endDate: date(18),
      dayType: 'VACATION',
      title: 'Mistake',
    });
    assert.equal(await daysOf(whole), 1);
    await remove(15, true);
    assert.equal(await daysOf(whole), 6);
    // Again, so the first of several records decides.
    await holiday(16);
    assert.equal(await daysOf(whole), 5);
    const { id } = await t.prisma.calendarDay.findFirstOrThrow({
      where: { academicYearId: yearId },
    });
    await add(`/academic-calendar/${id}`, { date: date(23) }, 'PATCH');
    assert.equal(await daysOf(whole), 6);
  });

  test('installed apps, which refuse 0 days, can still read the list', async () => {
    const waiting = await leave(9, 9, 1, { status: 'PENDING' });
    await holiday(9);
    const read = async (userAgent: string, path: string, method = 'GET') => {
      const response = await fetch(`${t.base}/leave/requests${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${faculty.token}`,
          'User-Agent': userAgent,
        },
      });
      assert.equal(response.status, 200);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return ((await response.json()) as any).data;
    };
    const [site] = await read('Mozilla/5.0 (Windows NT 10.0)', '');
    assert.equal(site.days, 0);
    const [app] = await read('okhttp/4.12.0', '');
    assert.equal(app.days, 0.01);
    assert.equal((await read('okhttp/4.12.0', `/${waiting.id}`)).days, 0.01);
    const cancelled = await read(
      'okhttp/4.12.0',
      `/${waiting.id}/cancel`,
      'PATCH',
    );
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(cancelled.days, 0.01);
  });

  test('a new request for a day off is still refused', async () => {
    await holiday(9);
    const { id: leaveTypeId } = await t.prisma.leaveType.findUniqueOrThrow({
      where: { code: 'CL' },
    });
    for (const halfDay of [null, 'FIRST']) {
      const refused = await t.request(
        'POST',
        '/leave/requests',
        faculty.token,
        {
          leaveTypeId,
          startDate: date(9),
          endDate: date(9),
          halfDay,
          reason: 'Recount test',
        },
      );
      assert.equal(refused.status, 400);
      assert.match(refused.error!.message, /non-working days/);
    }
  });
});
