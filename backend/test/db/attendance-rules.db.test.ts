// Who decides an HOD's requests, the attendance start date, scans that arrive
// together, file imports, half days, and what older apps receive.
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { z } from 'zod';
import { campusDay } from '../../src/common/campus-time.js';
import { createPrismaClient } from '../../src/database/prisma.js';
import {
  findMissingDays,
  lockAttendance,
} from '../../src/modules/attendance/attendance-days.js';
import { createReportsRepository } from '../../src/modules/reports/reports.repository.js';
import { startTestApp } from './helpers.js';

type App = Awaited<ReturnType<typeof startTestApp>>;
type Person = Awaited<ReturnType<App['person']>>;

const DAY_MS = 86_400_000;
const today = campusDay();
const iso = (date: Date) => date.toISOString().slice(0, 10);
const fromToday = (days: number) => new Date(today.getTime() + days * DAY_MS);
// 4 March 2019 is a Monday.
const march = (date: number) =>
  new Date(`2019-03-${String(date).padStart(2, '0')}T00:00:00Z`);
const at = (date: number, time: string) =>
  `${iso(march(date))}T${time}:00+05:30`;
const utc = (value: string) => new Date(value).toISOString();
const TIMINGS = {
  workDayStart: '09:00',
  workDayEnd: '17:00',
  gracePeriodMinutes: 15,
  halfDayHours: 4,
  fullDayHours: 7,
};

/** What the mobile app installed before worked-out days accepts for a row. */
const oldAppRow = z.object({
  id: z.uuid(),
  employeeId: z.uuid(),
  date: z.iso.datetime({ offset: true }),
  checkIn: z.iso.datetime({ offset: true }).nullable(),
  checkOut: z.iso.datetime({ offset: true }).nullable(),
  status: z.enum(['PRESENT', 'ABSENT', 'HALF_DAY', 'ON_LEAVE', 'LATE']),
  source: z.enum(['WEB', 'MOBILE', 'BIOMETRIC', 'MANUAL']),
  notes: z.string().nullable(),
});

describe('attendance rules (PostgreSQL)', () => {
  let t: App;
  // AR1 has an HOD; AR2 has none.
  let headed: number;
  let headless: number;
  let hod: Person;
  let deputy: Person;
  let teacher: Person;
  let lone: Person;
  let hr: Person;
  let principal: Person;
  let yearId: string;
  let settingsBefore: Awaited<
    ReturnType<App['prisma']['attendanceSettings']['findFirst']>
  >;

  const mine = () => ({ departmentId: { in: [headed, headless] } });
  const setStart = (attendanceStartDate: string | null) =>
    t.request('PUT', '/attendance/settings', hr.token, {
      ...TIMINGS,
      attendanceStartDate,
    });
  const alerts = (who: Person, kind: string) =>
    t.prisma.notification.count({
      where: { kind, user: { employeeId: who.id } },
    });
  const list = (query: string, who = hr) =>
    t.request('GET', `/attendance?${query}`, who.token) as Promise<{
      status: number;
      data: {
        id: string | null;
        employeeId: string;
        date: string;
        status: string;
      }[];
      meta: { total: number; totalPages: number };
    }>;
  const stored = (who: Person, date: Date) =>
    t.prisma.attendance.findFirst({ where: { employeeId: who.id, date } });
  const importRows = (rows: object[], who = hr) =>
    t.request('POST', '/attendance/biometric/import', who.token, { rows });
  const sync = (punches: [string, string][], who = hr) =>
    t.request('POST', '/attendance/biometric/sync', who.token, {
      punches: punches.map(([employeeCode, timestamp]) => ({
        employeeCode,
        timestamp,
      })),
    });
  const leave = async (
    who: Person,
    code: string,
    date: Date,
    halfDay: 'FIRST' | 'SECOND' | null,
  ) =>
    t.prisma.leaveRequest.create({
      data: {
        employeeId: who.id,
        departmentId: headed,
        leaveTypeId: (
          await t.prisma.leaveType.findUniqueOrThrow({ where: { code } })
        ).id,
        startDate: date,
        endDate: date,
        halfDay,
        days: halfDay ? 0.5 : 1,
        reason: 'Attendance rules test',
        status: 'APPROVED',
        approverRoles: [],
      },
    });
  const delegate = async () =>
    t.prisma.actingHodDelegation.create({
      data: {
        departmentId: headed,
        hodEmployeeId: hod.id,
        actingEmployeeId: deputy.id,
        startDate: today,
        endDate: today,
        createdById: (
          await t.prisma.user.findUniqueOrThrow({
            where: { employeeId: principal.id },
          })
        ).id,
      },
    });
  const correct = (who: Person, date: string) =>
    t.request('POST', '/attendance/corrections', who.token, {
      date,
      requestedCheckIn: `${date}T03:30:00.000Z`,
      requestedStatus: 'PRESENT',
      reason: 'The machine did not record my scan',
    });

  before(async () => {
    t = await startTestApp();
    const department = async (code: string) =>
      (
        await t.prisma.department.create({
          data: { code, name: `${code} attendance rules` },
        })
      ).id;
    headed = await department('AR1');
    headless = await department('AR2');
    const person = (
      key: string,
      role: Parameters<App['person']>[0]['role'],
      dept = 'AR1',
    ) =>
      t.person({
        key: `ar-${key}`,
        role,
        code: `AR-${key.toUpperCase()}`,
        department: dept,
      });
    hod = await person('hod', 'HOD');
    deputy = await person('deputy', 'Faculty');
    teacher = await person('teacher', 'Faculty');
    lone = await person('lone', 'Faculty', 'AR2');
    hr = await person('hr', 'HR Admin', 'AR2');
    principal = await person('principal', 'Principal', 'AR2');
    // Before March 2019, so that they are expected on those days.
    await t.prisma.employee.updateMany({
      where: mine(),
      data: { joiningDate: new Date('2018-06-01Z') },
    });
    settingsBefore = await t.prisma.attendanceSettings.findFirst();
    yearId = (
      await t.prisma.academicYear.create({
        data: {
          name: 'attendance-rules',
          startDate: fromToday(-30),
          endDate: fromToday(400),
          semesters: {
            create: {
              name: 'attendance-rules semester',
              startDate: fromToday(-30),
              endDate: fromToday(400),
            },
          },
        },
      })
    ).id;
  });

  beforeEach(async () => {
    const p = t.prisma;
    await p.actingHodDelegation.deleteMany({ where: mine() });
    await p.attendanceCorrection.deleteMany({ where: { employee: mine() } });
    await p.attendance.deleteMany({ where: { employee: mine() } });
    await p.leaveRequest.deleteMany({ where: mine() });
    assert.equal((await setStart('2019-03-04')).status, 200);
  });

  after(async () => {
    const p = t.prisma;
    const users = await p.user.findMany({
      where: { employee: mine() },
      select: { id: true },
    });
    await p.actingHodDelegation.deleteMany({ where: mine() });
    await p.attendanceCorrection.deleteMany({ where: { employee: mine() } });
    await p.attendance.deleteMany({ where: { employee: mine() } });
    await p.onDutyRequest.deleteMany({ where: { employee: mine() } });
    await p.leaveRequest.deleteMany({ where: mine() });
    await p.auditLog.deleteMany({
      where: { actorUserId: { in: users.map(({ id }) => id) } },
    });
    await p.user.deleteMany({ where: { employee: mine() } });
    await p.employee.deleteMany({ where: mine() });
    await p.department.deleteMany({ where: { id: mine().departmentId } });
    await p.academicYear.delete({ where: { id: yearId } });
    await p.attendanceSettings.deleteMany();
    if (settingsBefore)
      await p.attendanceSettings.create({ data: settingsBefore });
    await t.stop();
  });

  test('an Acting HOD has no part in the On-Duty of the HOD who appointed them', async () => {
    await delegate();
    const before = {
      deputy: await alerts(deputy, 'on_duty_applied'),
      principal: await alerts(principal, 'on_duty_applied'),
    };
    // Skip Sunday.
    const day = iso(fromToday(fromToday(10).getUTCDay() === 0 ? 11 : 10));
    const applied = await t.request('POST', '/on-duty', hod.token, {
      category: 'EXTERNAL_EXAMINER',
      title: 'Practical examination',
      description: 'External examiner for practical examinations',
      venue: 'KLE Tech, Hubballi',
      startDate: day,
      endDate: day,
    });
    assert.equal(applied.status, 201, applied.error?.message);
    assert.equal(applied.data.status, 'RECOMMENDED');
    assert.equal(await alerts(deputy, 'on_duty_applied'), before.deputy);
    assert.equal(
      await alerts(principal, 'on_duty_applied'),
      before.principal + 1,
    );

    const { id } = applied.data;
    const review = (who: Person, decision: string) =>
      t.request('POST', `/on-duty/${id}/review`, who.token, {
        decision,
        note: 'Checked',
      });
    const queueOf = async (who: Person) =>
      (
        await t.request(
          'GET',
          '/on-duty?view=approvals-queue&pageSize=100',
          who.token,
        )
      ).data.map((row: { id: string }) => row.id) as string[];
    assert.equal((await review(deputy, 'REJECT')).status, 403);

    // Saved as waiting for the HOD step before this rule existed.
    await t.prisma.onDutyRequest.update({
      where: { id },
      data: { status: 'PENDING' },
    });
    assert.equal((await review(deputy, 'RECOMMEND')).status, 403);
    assert.ok(!(await queueOf(deputy)).includes(id));
    assert.ok((await queueOf(hr)).includes(id));
    for (const [who, reviewAs] of [
      [deputy, null],
      [hr, 'APPROVE'],
    ] as const)
      assert.equal(
        (await t.request('GET', `/on-duty/${id}`, who.token)).data.reviewAs,
        reviewAs,
      );
    assert.equal((await review(hr, 'APPROVE')).status, 200);
  });

  test('an HOD’s correction goes to HR Admin, not to their Acting HOD', async () => {
    await delegate();
    const kind = 'attendance.correction.requested';
    const before = {
      deputy: await alerts(deputy, kind),
      hr: await alerts(hr, kind),
    };
    const asked = await correct(hod, iso(fromToday(-3)));
    assert.equal(asked.status, 201, asked.error?.message);
    assert.equal(await alerts(deputy, kind), before.deputy);
    assert.equal(await alerts(hr, kind), before.hr + 1);

    const decide = (who: Person) =>
      t.request(
        'PATCH',
        `/attendance/corrections/${asked.data.id}`,
        who.token,
        { status: 'APPROVED' },
      );
    const seen = await t.request(
      'GET',
      '/attendance/corrections',
      deputy.token,
    );
    assert.deepEqual(seen.data, []);
    assert.equal((await decide(deputy)).status, 403);
    assert.equal((await decide(hr)).status, 200);

    // A login that is not "HOD" is still the HOD when the department says so.
    await t.prisma.department.update({
      where: { id: headed },
      data: { hodEmployeeId: teacher.id },
    });
    const other = await correct(teacher, iso(fromToday(-3)));
    const refused = await t.request(
      'PATCH',
      `/attendance/corrections/${other.data.id}`,
      deputy.token,
      { status: 'APPROVED' },
    );
    await t.prisma.department.update({
      where: { id: headed },
      data: { hodEmployeeId: null },
    });
    assert.equal(refused.status, 403);
  });

  test('an Acting HOD sees the stored day of a correction that waits for them', async () => {
    await delegate();
    const date = fromToday(-3);
    const day = iso(date);
    await t.prisma.attendance.createMany({
      data: [teacher, deputy, hod, lone].map((who) => ({
        employeeId: who.id,
        date,
        status: 'LATE' as const,
      })),
    });
    // What the mobile review card asks for.
    const seen = async (who: Person) =>
      (
        await list(
          `employeeId=${who.id}&date=${day}&limit=1&workedOut=true`,
          deputy,
        )
      ).data.map((row) => row.employeeId);
    const own = [deputy.id];
    assert.deepEqual(await seen(teacher), own, 'nothing is waiting yet');
    for (const who of [teacher, hod, lone])
      assert.equal((await correct(who, day)).status, 201);
    assert.deepEqual(await seen(teacher), [teacher.id]);
    assert.deepEqual(await seen(hod), own, 'not the HOD');
    assert.deepEqual(await seen(lone), own, 'not another department');
    const month = await list(
      `employeeId=${teacher.id}&startDate=${day}&endDate=${day}`,
      deputy,
    );
    assert.deepEqual(
      month.data.map((row) => row.employeeId),
      own,
      'only the day under review',
    );
  });

  test('each correction says whether the caller can decide it', async () => {
    const day = iso(fromToday(-3));
    const second = await t.person({
      key: 'ar-hod2',
      role: 'HOD',
      code: 'AR-HOD2',
      department: 'AR1',
    });
    for (const who of [teacher, hod, second, hr])
      assert.equal((await correct(who, day)).status, 201);
    const decidable = async (who: Person) =>
      (await t.request('GET', '/attendance/corrections', who.token)).data
        .filter((row: { canDecide: boolean }) => row.canDecide)
        .map((row: { employeeId: string }) => row.employeeId)
        .sort();
    assert.deepEqual(await decidable(hod), [teacher.id]);
    assert.deepEqual(await decidable(teacher), []);
    assert.deepEqual(await decidable(deputy), []);
    assert.deepEqual(
      await decidable(hr),
      [teacher.id, hod.id, second.id].sort(),
    );
    await delegate();
    assert.deepEqual(await decidable(deputy), [teacher.id]);
    await t.prisma.attendanceCorrection.updateMany({
      where: { employeeId: teacher.id },
      data: { status: 'REJECTED' },
    });
    assert.deepEqual(await decidable(hod), []);
  });

  test('staff cannot mark their own punch as a machine scan or HR entry', async () => {
    for (const source of ['MANUAL', 'BIOMETRIC'])
      assert.equal(
        (
          await t.request('POST', '/attendance/punch', teacher.token, {
            source,
          })
        ).status,
        400,
      );
    assert.equal(await stored(teacher, today), null);
  });

  test('HR Admin is alerted when the department has nobody to decide', async () => {
    const kind = 'attendance.correction.requested';
    const before = await alerts(hr, kind);
    assert.equal((await correct(lone, iso(fromToday(-3)))).status, 201);
    assert.equal(await alerts(hr, kind), before + 1);
    // The department's HOD still gets the others.
    const hodBefore = await alerts(hod, kind);
    assert.equal((await correct(teacher, iso(fromToday(-3)))).status, 201);
    assert.equal(await alerts(hod, kind), hodBefore + 1);
    assert.equal(await alerts(hr, kind), before + 1);
    // HR Admin's own request goes to the Principal.
    const principalBefore = await alerts(principal, kind);
    assert.equal((await correct(hr, iso(fromToday(-3)))).status, 201);
    assert.equal(await alerts(principal, kind), principalBefore + 1);
  });

  test('older apps get stored rows they can read; newer ones ask for every day', async () => {
    await t.prisma.attendance.createMany({
      data: [
        { employeeId: teacher.id, date: march(4), status: 'PRESENT' },
        { employeeId: teacher.id, date: march(5), status: 'ON_DUTY' },
        { employeeId: teacher.id, date: march(6), status: 'LATE' },
      ],
    });
    const range = `startDate=2019-03-04&endDate=2019-03-09&employeeId=${teacher.id}`;
    const old = await list(`${range}&page=1&limit=50`, teacher);
    assert.equal(z.array(oldAppRow).parse(old.data).length, 3);
    assert.equal(old.meta.total, 3);
    assert.equal(old.data[1]!.status, 'PRESENT');
    assert.equal((await list(`${range}&status=PRESENT`)).meta.total, 2);
    assert.equal((await list(`${range}&status=NOT_PUNCHED`)).meta.total, 0);
    // One day, as the correction review asks for it.
    const oneDay = await list(
      `date=2019-03-05&employeeId=${teacher.id}&limit=1`,
    );
    assert.deepEqual(
      oneDay.data.map((row) => row.date.slice(0, 10)),
      ['2019-03-05'],
    );
    assert.equal(oneDay.meta.total, 1);
    const oldPage = await list(`${range}&limit=2&page=2`);
    assert.equal(oldPage.data.length, 1);
    assert.equal(oldPage.meta.totalPages, 2);

    const full = await list(`${range}&workedOut=true`, teacher);
    assert.deepEqual(
      full.data.map((row) => row.status),
      ['ABSENT', 'ABSENT', 'ABSENT', 'LATE', 'ON_DUTY', 'PRESENT'],
    );
    assert.equal(full.meta.total, 6);
    const page = await list(`${range}&workedOut=true&limit=4&page=2`);
    assert.equal(page.data.length, 2);
    assert.equal(page.meta.totalPages, 2);

    // Today's own record, which the old Home screen also reads.
    await t.prisma.attendance.create({
      data: { employeeId: teacher.id, date: today, status: 'ON_DUTY' },
    });
    const own = async (query = '') =>
      (await t.request('GET', `/attendance/today${query}`, teacher.token)).data;
    assert.equal(oldAppRow.parse(await own()).status, 'PRESENT');
    assert.equal((await own('?workedOut=true')).status, 'ON_DUTY');
    const punched = await t.request(
      'POST',
      '/attendance/punch',
      teacher.token,
      { action: 'CHECK_IN', source: 'MOBILE' },
    );
    assert.equal(oldAppRow.parse(punched.data).status, 'PRESENT');
    assert.equal((await stored(teacher, today))?.status, 'ON_DUTY');
  });

  test('nobody is absent until the start date is set, or before it', async () => {
    const absences = async () =>
      (
        await list(
          `startDate=2019-03-04&endDate=2019-03-09&employeeId=${teacher.id}&workedOut=true`,
        )
      ).data.map((row) => Number(row.date.slice(8, 10)));
    // One wrongly dated row must not move the start for everyone.
    await t.prisma.attendance.create({
      data: { employeeId: lone.id, date: march(1), status: 'PRESENT' },
    });
    assert.equal((await setStart('2019-03-07')).status, 200);
    assert.deepEqual(await absences(), [9, 8, 7]);

    assert.equal((await setStart(null)).status, 200);
    assert.deepEqual(await absences(), []);
    const report = await createReportsRepository(t.prisma).getAttendanceReport({
      from: '2019-03-04',
      to: '2019-03-09',
      departmentId: headed,
    });
    assert.ok(report.records.every((row) => row.absent === 0));

    // Timings saved by an open page that does not know the date keep it.
    await setStart('2019-03-07');
    const saved = await t.request(
      'PUT',
      '/attendance/settings',
      hr.token,
      TIMINGS,
    );
    assert.equal(saved.data.attendanceStartDate, '2019-03-07');
    const wrong = await setStart('7 March');
    assert.equal(wrong.status, 400);
    // A mistyped year would throw away every scan until then.
    assert.equal((await setStart(iso(fromToday(60)))).status, 200);
    const far = await setStart(iso(fromToday(61)));
    assert.equal(far.status, 400);
    assert.match(far.error!.message, /within the next 60 days/);
  });

  test('scans, imports and corrections outside the dates are refused and reported', async () => {
    await setStart('2019-03-05');
    const tomorrow = iso(fromToday(1));
    const scans = await sync([
      ['AR-TEACHER', '2000-01-01T09:00:00+05:30'],
      ['AR-TEACHER', `${tomorrow}T09:00:00+05:30`],
      ['AR-TEACHER', at(5, '09:00')],
    ]);
    assert.equal(scans.status, 200);
    assert.equal(scans.data.outsideDatesCount, 2);
    assert.equal(scans.data.recordsCreatedOrUpdated, 1);

    const imported = await importRows([
      { employeeCode: 'AR-TEACHER', date: '2019-03-04' },
      { employeeCode: 'AR-TEACHER', date: tomorrow },
      { employeeCode: 'AR-TEACHER', date: '2019-03-06' },
    ]);
    assert.equal(imported.data.outsideDatesCount, 2);
    assert.equal(imported.data.recordsCreatedOrUpdated, 1);
    assert.equal(
      await t.prisma.attendance.count({ where: { employeeId: teacher.id } }),
      2,
    );

    assert.equal((await correct(teacher, '2019-03-04')).status, 400);
    assert.equal((await correct(teacher, tomorrow)).status, 400);
    // Asked before HR set the start date: it can be rejected, not approved.
    await setStart(null);
    const early = await correct(teacher, '2019-03-04');
    assert.equal(early.status, 201);
    await setStart('2019-03-05');
    const decide = (status: string) =>
      t.request('PATCH', `/attendance/corrections/${early.data.id}`, hr.token, {
        status,
      });
    assert.equal((await decide('APPROVED')).status, 409);
    assert.equal((await decide('REJECTED')).status, 200);
  });

  test('machines that upload together keep every scan', async () => {
    for (const date of [4, 5, 6, 7, 8]) {
      const answers = await Promise.all(
        ['13:00', '17:00', '09:00', '11:00'].map((time) =>
          sync([
            ['AR-TEACHER', at(date, time)],
            ['AR-DEPUTY', at(date, time)],
          ]),
        ),
      );
      assert.ok(answers.every(({ status }) => status === 200));
      for (const who of [teacher, deputy]) {
        const day = await stored(who, march(date));
        assert.equal(day?.checkIn?.toISOString(), utc(at(date, '09:00')));
        assert.equal(day?.checkOut?.toISOString(), utc(at(date, '17:00')));
        assert.equal(day?.status, 'PRESENT');
      }
    }
  });

  test('an upload or a punch waits for the change before it, then adds to it', async (context) => {
    // Another machine's 09:00 scan is written but not committed yet when each
    // of these arrives, so without the lock they would not see it. It needs its
    // own connection: the app has only one in tests.
    const machine = createPrismaClient(process.env.DATABASE_URL!);
    context.after(() => machine.$disconnect());
    const during = async (date: Date, first: string, send: () => unknown) => {
      let sent: unknown;
      await machine.$transaction(
        async (tx) => {
          await lockAttendance(tx, [teacher.id]);
          await tx.attendance.create({
            data: {
              employeeId: teacher.id,
              date,
              checkIn: new Date(first),
              status: 'PRESENT',
              source: 'BIOMETRIC',
            },
          });
          sent = send();
          await new Promise((resolve) => setTimeout(resolve, 300));
        },
        { timeout: 10_000 },
      );
      await sent;
      const day = await stored(teacher, date);
      assert.equal(day?.checkIn?.toISOString(), utc(first));
      return day;
    };
    const synced = await during(march(4), at(4, '09:00'), () =>
      sync([['AR-TEACHER', at(4, '17:00')]]),
    );
    assert.equal(synced?.checkOut?.toISOString(), utc(at(4, '17:00')));
    const imported = await during(march(5), at(5, '09:00'), () =>
      importRows([
        {
          employeeCode: 'AR-TEACHER',
          date: '2019-03-05',
          checkIn: at(5, '17:00'),
        },
      ]),
    );
    assert.equal(imported?.checkOut?.toISOString(), utc(at(5, '17:00')));
    const punched = await during(today, `${iso(today)}T00:00:01+05:30`, () =>
      t.request('POST', '/attendance/punch', teacher.token, { source: 'WEB' }),
    );
    assert.ok(punched?.checkOut);
  });

  test('a web punch and a machine scan at the same moment are both kept', async () => {
    // Sent by the web app without an action, by the mobile app with one.
    for (const [who, code, body] of [
      [teacher, 'AR-TEACHER', { source: 'WEB' }],
      [deputy, 'AR-DEPUTY', { source: 'MOBILE', action: 'CHECK_IN' }],
    ] as const) {
      const scan = `${iso(today)}T00:00:01+05:30`;
      const [punch] = await Promise.all([
        t.request('POST', '/attendance/punch', who.token, body),
        sync([[code, scan]]),
      ]);
      const day = await stored(who, today);
      assert.equal(day?.checkIn?.toISOString(), utc(scan));
      // Refused only with a message that asks the person to refresh.
      if (punch.status !== 200)
        assert.equal(punch.error?.code, 'PUNCH_CHANGED');
      else {
        const time = punch.data.checkOut ?? punch.data.checkIn;
        // Within five minutes it counts as the same arrival.
        if (Date.parse(time) - Date.parse(scan) >= 5 * 60_000)
          assert.equal(day?.checkOut?.toISOString(), time);
      }
    }
  });

  test('a file adds to stored punches and never erases them', async () => {
    const day = {
      employeeId: teacher.id,
      checkIn: new Date(at(4, '08:55')),
      checkOut: new Date(at(4, '17:05')),
      source: 'WEB' as const,
    };
    await t.prisma.attendance.createMany({
      data: [
        { ...day, date: march(4) },
        {
          ...day,
          date: march(5),
          checkIn: new Date(at(5, '09:30')),
          checkOut: null,
          status: 'LATE',
        },
        {
          ...day,
          date: march(6),
          checkIn: new Date(at(6, '09:30')),
          checkOut: new Date(at(6, '16:00')),
          status: 'LATE',
        },
      ],
    });
    const row = (date: number, rest: object) => ({
      employeeCode: 'AR-TEACHER',
      date: iso(march(date)),
      ...rest,
    });
    const absent = await importRows([
      row(4, { status: 'ABSENT' }),
      // No times at all: the stored check-in is not replaced by 09:00.
      row(5, { status: 'PRESENT' }),
      row(6, { checkIn: at(6, '09:05'), status: 'PRESENT' }),
    ]);
    assert.equal(absent.data.recordsCreatedOrUpdated, 1);
    assert.equal(absent.data.skippedCount, 2);
    const times = async (date: number) => {
      const saved = await stored(teacher, march(date));
      return [
        saved?.checkIn?.toISOString(),
        saved?.checkOut?.toISOString(),
        saved?.status,
      ];
    };
    assert.deepEqual(await times(4), [
      utc(at(4, '08:55')),
      utc(at(4, '17:05')),
      'PRESENT',
    ]);
    assert.deepEqual(await times(5), [utc(at(5, '09:30')), undefined, 'LATE']);
    // Earliest in, latest out, and the status those times give.
    assert.deepEqual(await times(6), [
      utc(at(6, '09:05')),
      utc(at(6, '16:00')),
      'PRESENT',
    ]);
    // A day with no punches yet takes the file as it is.
    await importRows([row(7, { status: 'ABSENT' })]);
    assert.deepEqual(await times(7), [undefined, undefined, 'ABSENT']);
    await importRows([row(7, { checkIn: at(7, '09:00') })]);
    assert.deepEqual(await times(7), [
      utc(at(7, '09:00')),
      undefined,
      'PRESENT',
    ]);
  });

  test('nobody imports or syncs their own attendance', async () => {
    const imported = await importRows([
      { employeeCode: 'AR-HR', date: '2019-03-05', status: 'PRESENT' },
      { employeeCode: 'AR-TEACHER', date: '2019-03-05', status: 'PRESENT' },
    ]);
    assert.equal(imported.data.ownCount, 1);
    assert.equal(imported.data.recordsCreatedOrUpdated, 1);
    const synced = await sync([['AR-HR', at(6, '09:00')]]);
    assert.equal(synced.status, 200);
    assert.equal(synced.data.ownCount, 1);
    assert.equal(synced.data.recordsCreatedOrUpdated, 0);
    assert.equal(
      await t.prisma.attendance.count({ where: { employeeId: hr.id } }),
      0,
    );
  });

  test('the half of a half-day leave nobody worked is not hidden', async () => {
    await leave(teacher, 'CL', march(5), 'FIRST');
    await leave(teacher, 'OOD', march(6), 'SECOND');
    await leave(teacher, 'CL', march(7), null);
    await leave(teacher, 'CL', march(8), 'FIRST');
    await leave(teacher, 'CL', march(8), 'SECOND');
    await leave(teacher, 'CL', march(9), 'FIRST');
    await leave(teacher, 'OOD', march(9), 'SECOND');
    const people = await t.prisma.employee.findMany({
      where: { id: teacher.id },
      select: {
        id: true,
        departmentId: true,
        joiningDate: true,
        designation: { select: { category: true } },
      },
    });
    const missing = (now: number) =>
      findMissingDays(t.prisma, {
        from: march(5),
        to: march(9),
        people,
        recorded: [],
        today: march(now),
      });
    assert.deepEqual(
      (await missing(11)).map(({ date, status }) => [
        date.getUTCDate(),
        status,
      ]),
      [
        // Leave is not attendance, so half credit would be wrong here.
        [5, 'ABSENT'],
        [6, 'HALF_DAY'],
        [7, 'ON_LEAVE'],
        [8, 'ON_LEAVE'],
        [9, 'HALF_DAY'],
      ],
    );
    for (const date of [5, 6])
      assert.equal((await missing(date)).at(-1)?.status, 'NOT_PUNCHED');

    const report = await createReportsRepository(t.prisma).getAttendanceReport({
      from: '2019-03-05',
      to: '2019-03-09',
      departmentId: headed,
    });
    const row = report.records.find((item) => item.employeeId === teacher.id)!;
    assert.equal(row.totalRecorded, 5);
    assert.equal(row.attendanceRate, 20);
  });
});
