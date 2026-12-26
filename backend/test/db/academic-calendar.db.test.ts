// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, mock, test } from 'node:test';
import { password, startTestApp } from './helpers.js';

describe('academic calendar and leave (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let hr: Person, faculty: Person, clerk: Person;
  let yearId: string;
  const types: Record<string, number> = {};

  /** Moves the clock and signs in again, as the old sign-ins have expired. */
  const at = async (iso: string) => {
    mock.timers.setTime(new Date(iso).getTime());
    for (const [who, identifier] of [
      [hr, 'CALT-1'],
      [faculty, 'CALT-2'],
    ] as const) {
      const { accessToken } = (await t.request(
        'POST',
        '/auth/login',
        undefined,
        { identifier, password },
      )) as unknown as { accessToken: string };
      who.token = accessToken;
    }
  };
  const calendar = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${t.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${hr.token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return {
      status: response.status,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      body: (response.status === 204 ? null : await response.json()) as any,
    };
  };
  const apply = (
    who: Person,
    type: string,
    startDate: string,
    endDate = startDate,
  ) =>
    t.request('POST', '/leave/requests', who.token, {
      leaveTypeId: types[type],
      startDate,
      endDate,
      reason: 'Calendar test',
    });
  const preview = (who: Person, type: string, start: string, end = start) =>
    t.request(
      'GET',
      `/leave/preview?leaveTypeId=${types[type]}&startDate=${start}&endDate=${end}`,
      who.token,
    );

  before(async () => {
    // Tuesday 2 December 2031, 10:00 campus time.
    mock.timers.enable({
      apis: ['Date'],
      now: new Date('2031-12-02T10:00:00+05:30'),
    });
    t = await startTestApp();
    hr = await t.person({
      key: 'calhr',
      role: 'HR Admin',
      code: 'CALT-1',
      department: 'ADMIN',
      designation: 'Assistant Registrar / HR Officer',
    });
    faculty = await t.person({
      key: 'calfac',
      role: 'Faculty',
      code: 'CALT-2',
      department: 'ECE',
    });
    clerk = await t.person({
      key: 'calclerk',
      role: 'Non-Teaching Staff',
      code: 'CALT-3',
      department: 'ADMIN',
      designation: 'Office Assistant',
    });
    for (const { id, code } of await t.prisma.leaveType.findMany()) {
      types[code] = id;
    }
    // The seeded policies cover earlier years only.
    await t.prisma.leavePolicy.create({
      data: {
        leaveTypeId: types.CL,
        code: 'CL',
        name: 'Casual Leave',
        policyYear: '2031',
        employeeCategory: 'TEACHING',
        annualEntitlement: 12,
        minimumNoticeDays: 1,
        effectiveFrom: new Date('2031-01-01'),
        effectiveTo: new Date('2031-12-31'),
        active: true,
        approvalStatus: 'APPROVED',
      },
    });
    const year = await calendar('POST', '/academic-years', {
      name: '2031-32',
      startDate: '2031-08-01',
      endDate: '2032-07-31',
    });
    assert.equal(year.status, 201, JSON.stringify(year.body));
    yearId = year.body.id;
  });

  after(async () => {
    const people = [hr, faculty, clerk].map(({ id }) => id);
    await t.prisma.leaveRequest.deleteMany({
      where: { employeeId: { in: people } },
    });
    await t.prisma.leavePolicy.deleteMany({ where: { policyYear: '2031' } });
    await t.prisma.restrictedHoliday.deleteMany({
      where: { annualYear: { in: ['2031-32', '2032-33'] } },
    });
    await t.prisma.academicYear.deleteMany({
      where: { name: { in: ['2031-32', '2032-33'] } },
    });
    await t.prisma.employee.updateMany({
      where: { id: { in: people } },
      data: { status: 'ARCHIVED' },
    });
    mock.timers.reset();
    await t.stop();
  });

  test('a restricted holiday in January is found by its date, however HR added it', async () => {
    const asDay = await calendar('POST', '/academic-calendar', {
      date: '2032-01-14',
      dayType: 'RESTRICTED_HOLIDAY',
      title: 'Makara Sankranti',
      isWorkingDay: false,
    });
    assert.equal(asDay.status, 201, JSON.stringify(asDay.body));
    // Only people who take it are away.
    assert.equal(asDay.body.isWorkingDay, true);
    const asMaster = await calendar('POST', '/restricted-holidays', {
      name: 'Hazarat Ali Birthday',
      date: '2032-01-21',
      annualYear: '2032',
    });
    assert.equal(asMaster.status, 201, JSON.stringify(asMaster.body));
    assert.equal(asMaster.body.annualYear, '2031-32');

    const options = (await t.request('GET', '/leave/calendar', faculty.token))
      .data.restrictedHolidays;
    assert.deepEqual(
      options.map(({ date }: { date: string }) => date),
      ['2032-01-14', '2032-01-21'],
    );

    const other = await apply(faculty, 'RH', '2032-01-15');
    assert.equal(other.status, 400);
    assert.match(other.error!.message, /not a restricted holiday/);
    const two = await apply(faculty, 'RH', '2032-01-14', '2032-01-15');
    assert.equal(two.status, 400);
    for (const { id, date } of options) {
      const taken = await apply(faculty, 'RH', date);
      assert.equal(taken.status, 201, JSON.stringify(taken));
      assert.equal(taken.data.days, 1);
      const saved = await t.prisma.leaveRequest.findUniqueOrThrow({
        where: { id: taken.data.id },
      });
      assert.equal(saved.restrictedHolidayId, id);
    }
  });

  test('Vacation Leave counts only declared vacation days', async () => {
    const vacation = await calendar('POST', '/academic-calendar/range', {
      startDate: '2031-12-22',
      endDate: '2032-01-03',
      dayType: 'VACATION',
      title: 'Winter vacation',
    });
    assert.equal(vacation.status, 201, JSON.stringify(vacation.body));
    const christmas = await calendar('POST', '/academic-calendar', {
      date: '2031-12-25',
      dayType: 'PUBLIC_HOLIDAY',
      title: 'Christmas',
    });
    assert.equal(christmas.status, 201, JSON.stringify(christmas.body));

    const options = (await t.request('GET', '/leave/calendar', faculty.token))
      .data.vacations;
    assert.deepEqual(
      options.map(
        ({ startDate, endDate }: { startDate: string; endDate: string }) => [
          startDate,
          endDate,
        ],
      ),
      [
        ['2031-12-22', '2031-12-31'],
        ['2032-01-01', '2032-01-03'],
      ],
    );
    // A vacation is for teaching staff unless HR says otherwise.
    assert.deepEqual(
      (await t.request('GET', '/leave/calendar', clerk.token)).data.vacations,
      [],
    );

    // Ten dates without Sunday 28 and Christmas.
    const shown = await preview(faculty, 'VL', '2031-12-22', '2031-12-31');
    assert.equal(shown.data?.days, 8, JSON.stringify(shown));
    const outside = await apply(faculty, 'VL', '2031-12-20', '2031-12-23');
    assert.equal(outside.status, 400);
    assert.match(outside.error!.message, /2031-12-20 is not in one/);
    const taken = await apply(faculty, 'VL', '2031-12-22', '2031-12-31');
    assert.equal(taken.status, 201, JSON.stringify(taken));
    assert.equal(taken.data.days, 8);
  });

  test('notice is one working day before, by 5 pm', async () => {
    // Monday 8 December 2031.
    await at('2031-12-07T10:00:00+05:30');
    const sunday = await preview(faculty, 'CL', '2031-12-08');
    assert.equal(sunday.status, 400);
    assert.match(sunday.error!.message, /1 working day before, by 5 pm/);
    await at('2031-12-06T17:00:00+05:30');
    assert.equal((await preview(faculty, 'CL', '2031-12-08')).status, 400);
    await at('2031-12-06T16:59:00+05:30');
    assert.equal((await preview(faculty, 'CL', '2031-12-08')).data?.days, 1);

    // A holiday on Saturday moves the last day to Friday.
    const holiday = await calendar('POST', '/academic-calendar', {
      date: '2031-12-06',
      dayType: 'PUBLIC_HOLIDAY',
      title: 'Local holiday',
    });
    assert.equal((await preview(faculty, 'CL', '2031-12-08')).status, 400);
    await at('2031-12-05T16:00:00+05:30');
    assert.equal((await preview(faculty, 'CL', '2031-12-08')).data?.days, 1);
    await calendar('DELETE', `/academic-calendar/${holiday.body.id}`);
    await at('2031-12-02T10:00:00+05:30');
  });

  test('vacation days count as notice; Sundays still do not', async () => {
    // Wednesday 3 to Saturday 13 December 2031.
    const vacation = await calendar('POST', '/academic-calendar/range', {
      startDate: '2031-12-03',
      endDate: '2031-12-13',
      dayType: 'VACATION',
      title: 'Notice vacation',
    });
    assert.equal(vacation.status, 201, JSON.stringify(vacation.body));
    const policy = await t.prisma.leavePolicy.create({
      data: {
        leaveTypeId: types.VL,
        code: 'VL',
        name: 'Vacation Leave',
        policyYear: '2031',
        employeeCategory: 'TEACHING',
        annualEntitlement: 30,
        minimumNoticeDays: 7,
        effectiveFrom: new Date('2031-01-01'),
        effectiveTo: new Date('2031-12-31'),
        active: true,
        approvalStatus: 'APPROVED',
      },
    });
    const at10 = (day: string) => at(`${day}T10:00:00+05:30`);

    await at10('2031-12-03');
    const early = await preview(faculty, 'VL', '2031-12-10');
    assert.equal(early.status, 400);
    assert.match(early.error!.message, /7 working days before, by 5 pm/);
    // 3 to 10 December is eight dates, one of them a Sunday.
    const inTime = await preview(faculty, 'VL', '2031-12-11');
    assert.equal(inTime.data?.days, 1, JSON.stringify(inTime));

    // Monday 15 December is the first working day after the vacation.
    const monday = async () =>
      (await preview(faculty, 'CL', '2031-12-15')).status;
    assert.equal(await monday(), 200);
    await at('2031-12-13T16:59:00+05:30');
    assert.equal(await monday(), 200);
    await at('2031-12-13T17:00:00+05:30');
    assert.equal(await monday(), 400);
    await at10('2031-12-14');
    assert.equal(await monday(), 400);

    await at10('2031-12-02');
    await t.prisma.leavePolicy.delete({ where: { id: policy.id } });
    await t.prisma.calendarDay.deleteMany({
      where: { title: 'Notice vacation' },
    });
  });

  test('exams are working days, except Sundays inside them', async () => {
    const exams = await calendar('POST', '/academic-calendar/range', {
      startDate: '2032-02-02',
      endDate: '2032-02-14',
      dayType: 'EXAMINATION',
      title: 'Semester exams',
    });
    assert.equal(exams.body.count, 13);
    const { body } = await calendar(
      'GET',
      '/academic-calendar/integration/working-days?startDate=2032-02-02&endDate=2032-02-14',
    );
    assert.equal(body.workingDaysCount ?? body.workingDays, 12);
  });

  test('a range over existing entries is refused and lists them', async () => {
    const clash = await calendar('POST', '/academic-calendar/range', {
      startDate: '2032-02-13',
      endDate: '2032-02-20',
      dayType: 'VACATION',
      title: 'Spring break',
      appliesToEmployeeType: 'ALL',
    });
    assert.equal(clash.status, 409);
    assert.match(clash.body.error.message, /2032-02-13 "Semester exams"/);
    assert.match(clash.body.error.message, /2032-02-14/);
    assert.equal(
      await t.prisma.calendarDay.count({ where: { title: 'Spring break' } }),
      0,
    );
  });

  test('HR can edit an entry and remove a whole period', async () => {
    const { body } = await calendar(
      'GET',
      '/academic-calendar?startDate=2032-02-04&endDate=2032-02-04',
    );
    const [day] = body.data;
    const one = await calendar('GET', `/academic-calendar/${day.id}`);
    assert.deepEqual(one.body.period, {
      startDate: '2032-02-02',
      endDate: '2032-02-14',
      days: 13,
    });
    const removed = await calendar(
      'DELETE',
      `/academic-calendar/${day.id}/period`,
    );
    assert.equal(removed.body.days, 13);
    assert.equal(
      await t.prisma.calendarDay.count({ where: { title: 'Semester exams' } }),
      0,
    );
    const audit = await t.prisma.auditLog.findFirst({
      where: { action: 'calendar_period.delete', resourceId: day.id },
    });
    assert.ok(audit);

    // The calendar entry and its restricted holiday move together.
    const holiday = await t.prisma.restrictedHoliday.findFirstOrThrow({
      where: { name: 'Makara Sankranti' },
    });
    const moved = await calendar(
      'PATCH',
      `/academic-calendar/${holiday.calendarDayId}`,
      { date: '2032-01-15', title: 'Pongal' },
    );
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const after = await t.prisma.restrictedHoliday.findUniqueOrThrow({
      where: { id: holiday.id },
    });
    assert.equal(after.name, 'Pongal');
    assert.equal(after.date.toISOString().slice(0, 10), '2032-01-15');
    const back = await calendar('PATCH', `/restricted-holidays/${holiday.id}`, {
      date: '2032-01-14',
    });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    const day2 = await t.prisma.calendarDay.findUniqueOrThrow({
      where: { id: holiday.calendarDayId! },
    });
    assert.equal(day2.date.toISOString().slice(0, 10), '2032-01-14');
  });

  test('many holidays are saved together or not at all', async () => {
    const rows = [
      { date: '2032-01-26', name: 'Republic Day' },
      { date: '2032-02-30', name: 'No such date' },
      { date: '2032-03-05', name: '' },
      { date: '2032-01-26', name: 'Repeated' },
      { date: '2031-12-25', name: 'Christmas again' },
      { date: '2040-01-26', name: 'No academic year' },
    ];
    const count = () =>
      t.prisma.calendarDay.count({ where: { title: 'Republic Day' } });
    const refused = await calendar('POST', '/academic-calendar/holidays/bulk', {
      dryRun: false,
      rows,
    });
    assert.equal(refused.body.savedCount, 0);
    assert.deepEqual(
      refused.body.results.map(({ error }: { error: string | null }) =>
        Boolean(error),
      ),
      [false, true, true, true, true, true],
    );
    assert.equal(await count(), 0);

    const checked = await calendar('POST', '/academic-calendar/holidays/bulk', {
      rows: rows.slice(0, 1),
    });
    assert.equal(checked.body.savedCount, 0);
    assert.equal(checked.body.results[0].error, null);
    const saved = await calendar('POST', '/academic-calendar/holidays/bulk', {
      dryRun: false,
      rows: rows.slice(0, 1),
    });
    assert.equal(saved.body.savedCount, 1);
    assert.equal(await count(), 1);
    assert.equal(
      (
        await t.request(
          'POST',
          '/academic-calendar/holidays/bulk',
          faculty.token,
          { dryRun: false, rows: rows.slice(0, 1) },
        )
      ).status,
      403,
    );
  });

  test('a year or semester in use cannot be deleted', async () => {
    const used = await calendar('DELETE', `/academic-years/${yearId}`);
    assert.equal(used.status, 409);
    assert.match(used.body.error.message, /used by .*calendar date/);
    // Shrinking it past its entries is refused too.
    const shrunk = await calendar('PATCH', `/academic-years/${yearId}`, {
      endDate: '2031-12-31',
    });
    assert.equal(shrunk.status, 409);

    const next = await calendar('POST', '/academic-years', {
      name: '2032-33',
      startDate: '2032-08-01',
      endDate: '2033-07-31',
    });
    const semester = await calendar('POST', '/semesters', {
      academicYearId: next.body.id,
      name: 'Odd 2032',
      type: 'ODD',
      startDate: '2032-08-01',
      endDate: '2032-12-31',
    });
    assert.equal(semester.status, 201, JSON.stringify(semester.body));
    const outside = await calendar('PATCH', `/semesters/${semester.body.id}`, {
      endDate: '2033-08-31',
    });
    assert.equal(outside.status, 400);
    assert.equal(
      (await calendar('DELETE', `/academic-years/${next.body.id}`)).status,
      409,
    );
    assert.equal(
      (await calendar('DELETE', `/semesters/${semester.body.id}`)).status,
      204,
    );
    assert.equal(
      (await calendar('DELETE', `/academic-years/${next.body.id}`)).status,
      204,
    );
  });

  test('a restricted holiday in January 2027 can be taken, however HR added it', async () => {
    await at('2026-12-28T10:00:00+05:30');
    const inJanuary = {
      gte: new Date('2027-01-01'),
      lte: new Date('2027-01-31'),
    };
    const covered = await t.prisma.academicYear.findFirst({
      where: {
        startDate: { lte: inJanuary.gte },
        endDate: { gte: inJanuary.lte },
      },
    });
    let added: string | undefined;
    if (!covered) {
      const year = await calendar('POST', '/academic-years', {
        name: 'CALT 2026-27',
        startDate: '2026-08-01',
        endDate: '2027-07-31',
      });
      assert.equal(year.status, 201, JSON.stringify(year.body));
      added = year.body.id;
    }
    try {
      const asDay = await calendar('POST', '/academic-calendar', {
        date: '2027-01-13',
        dayType: 'RESTRICTED_HOLIDAY',
        title: 'CALT Bhogi',
      });
      assert.equal(asDay.status, 201, JSON.stringify(asDay.body));
      const asMaster = await calendar('POST', '/restricted-holidays', {
        name: 'CALT Makara Sankranti',
        date: '2027-01-14',
      });
      assert.equal(asMaster.status, 201, JSON.stringify(asMaster.body));

      const options = (await t.request('GET', '/leave/calendar', faculty.token))
        .data.restrictedHolidays as {
        id: string;
        name: string;
        date: string;
      }[];
      for (const [name, date] of [
        ['CALT Bhogi', '2027-01-13'],
        ['CALT Makara Sankranti', '2027-01-14'],
      ]) {
        const option = options.find((holiday) => holiday.name === name);
        assert.equal(option?.date, date);
        const taken = await t.request(
          'POST',
          '/leave/requests',
          faculty.token,
          {
            leaveTypeId: types.RH,
            startDate: date,
            endDate: date,
            reason: 'Calendar test',
            restrictedHolidayId: option!.id,
          },
        );
        assert.equal(taken.status, 201, JSON.stringify(taken.error));
      }
    } finally {
      await t.prisma.restrictedHoliday.deleteMany({
        where: { name: { startsWith: 'CALT ' }, date: inJanuary },
      });
      await t.prisma.calendarDay.deleteMany({
        where: { title: { startsWith: 'CALT ' }, date: inJanuary },
      });
      if (added) await t.prisma.academicYear.delete({ where: { id: added } });
    }
  });
});
