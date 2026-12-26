import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import express from 'express';
import { findMissingDays } from '../../src/modules/attendance/attendance-days.js';
import { createAttendanceRepository } from '../../src/modules/attendance/attendance.repository.js';
import { createAttendanceService } from '../../src/modules/attendance/attendance.service.js';
import { createEsslAdmsRouter } from '../../src/modules/attendance/essl-adms.routes.js';
import { createReportsRepository } from '../../src/modules/reports/reports.repository.js';
import { startTestApp } from './helpers.js';

// Attendance is counted from Monday 7 January 2019 in these tests.
const day = (date: number) =>
  new Date(`2019-01-${String(date).padStart(2, '0')}T00:00:00Z`);
const SERIAL = 'TEST-SN-1';

let t: Awaited<ReturnType<typeof startTestApp>>;
type Person = { id: string; token: string };
let hr: Person, admin: Person, hod: Person, early: Person, late: Person;
let departmentId: number;
let otherDepartmentId: number;
let yearId: string;
let settingsBefore: Awaited<
  ReturnType<typeof t.prisma.attendanceSettings.findFirst>
>;

before(async () => {
  t = await startTestApp({ ESSL_ALLOWED_SNS: `${SERIAL},test-sn-2` });
  const p = t.prisma;
  settingsBefore = await p.attendanceSettings.findFirst();
  await p.attendanceSettings.deleteMany();
  await p.attendanceSettings.create({
    data: { attendanceStartDate: day(7) },
  });
  departmentId = (
    await p.department.create({
      data: { code: 'ATD', name: 'Attendance days test' },
    })
  ).id;
  otherDepartmentId = (
    await p.department.create({
      data: { code: 'ATO', name: 'Attendance days other' },
    })
  ).id;
  const person = (key: string, role: string, department = 'ATD') =>
    t.person({
      key,
      role: role as never,
      code: `${department}-${key.toUpperCase()}`,
      department,
    });
  hr = await person('adhr', 'HR Admin', 'ATO');
  admin = await person('adadmin', 'Super Admin', 'ATO');
  hod = await person('adhod', 'HOD');
  early = await person('adearly', 'Faculty');
  late = await person('adlate', 'Faculty');
  // The HOD has not joined yet, so only the two faculty have days here.
  await p.employee.update({
    where: { id: early.id },
    data: { joiningDate: new Date('2018-06-01Z') },
  });
  await p.employee.update({
    where: { id: late.id },
    data: { joiningDate: day(10) },
  });
  await p.attendance.createMany({
    data: [
      // Recorded before attendance starts: shown, with no absences around it.
      { employeeId: early.id, date: day(2), status: 'ON_DUTY' },
      { employeeId: early.id, date: day(7), status: 'PRESENT' },
      { employeeId: early.id, date: day(9), status: 'ON_DUTY' },
    ],
  });
  const leaveTypeId = async (code: string) =>
    (await p.leaveType.findUniqueOrThrow({ where: { code } })).id;
  const leave = (code: string, date: number, status: 'APPROVED' | 'PENDING') =>
    leaveTypeId(code).then((id) =>
      p.leaveRequest.create({
        data: {
          employeeId: early.id,
          departmentId,
          leaveTypeId: id,
          startDate: day(date),
          endDate: day(date),
          days: 1,
          reason: 'Attendance days test',
          status,
          approverRoles: [],
        },
      }),
    );
  await leave('CL', 8, 'APPROVED');
  await leave('CL', 10, 'PENDING');
  await leave('OOD', 12, 'APPROVED');
  yearId = (
    await p.academicYear.create({
      data: {
        name: 'Attendance days test year',
        startDate: new Date('2018-08-01Z'),
        endDate: new Date('2019-07-31Z'),
      },
    })
  ).id;
  await p.calendarDay.createMany({
    data: [
      { date: day(11), departmentId: null },
      { date: day(14), departmentId: otherDepartmentId },
      { date: day(15), departmentId },
    ].map((entry) => ({
      ...entry,
      academicYearId: yearId,
      dayType: 'PUBLIC_HOLIDAY' as const,
      isWorkingDay: false,
      title: 'Holiday',
    })),
  });
});

after(async () => {
  const p = t.prisma;
  const ids = (
    await p.employee.findMany({
      where: { departmentId: { in: [departmentId, otherDepartmentId] } },
      select: { id: true },
    })
  ).map((row) => row.id);
  const mine = { employeeId: { in: ids } };
  const users = await p.user.findMany({ where: mine, select: { id: true } });
  await p.auditLog.deleteMany({
    where: { actorUserId: { in: users.map((user) => user.id) } },
  });
  await p.academicYear.delete({ where: { id: yearId } });
  await p.leaveRequest.deleteMany({ where: mine });
  await p.attendanceCorrection.deleteMany({ where: mine });
  await p.attendance.deleteMany({ where: mine });
  await p.user.deleteMany({ where: mine });
  await p.employee.deleteMany({ where: { id: { in: ids } } });
  await p.department.deleteMany({
    where: { id: { in: [departmentId, otherDepartmentId] } },
  });
  await p.biometricDevice.deleteMany({ where: { serialNumber: SERIAL } });
  await p.attendanceSettings.deleteMany();
  if (settingsBefore)
    await p.attendanceSettings.create({ data: settingsBefore });
  await t.stop();
});

const list = (query: string, token = hr.token) =>
  t.request('GET', `/attendance?workedOut=true&${query}`, token);
const RANGE = 'startDate=2019-01-01&endDate=2019-01-16&limit=200';
const statusesOf = (
  rows: { employeeId: string; date: string; status: string }[],
  id: string,
) =>
  Object.fromEntries(
    rows
      .filter((row) => row.employeeId === id)
      .map((row) => [Number(row.date.slice(8, 10)), row.status])
      .reverse(),
  );

test('people without a row are absent or on leave on working days only', async () => {
  const { status, data } = await list(`${RANGE}&departmentId=${departmentId}`);
  assert.equal(status, 200);
  assert.deepEqual(statusesOf(data, early.id), {
    2: 'ON_DUTY',
    7: 'PRESENT',
    8: 'ON_LEAVE',
    9: 'ON_DUTY',
    10: 'ABSENT',
    12: 'ON_DUTY',
    14: 'ABSENT',
    16: 'ABSENT',
  });
  assert.deepEqual(statusesOf(data, late.id), {
    10: 'ABSENT',
    12: 'ABSENT',
    14: 'ABSENT',
    16: 'ABSENT',
  });
  assert.equal(statusesOf(data, hod.id)[7], undefined);
  const absent = data.find(
    (row: { status: string }) => row.status === 'ABSENT',
  );
  assert.equal(absent.id, null);
  assert.equal(absent.source, null);
  assert.equal(absent.employee.department.code, 'ATD');
});

test('worked-out days follow scope, status filter and paging', async () => {
  const own = await list(`${RANGE}&employeeId=${early.id}`, late.token);
  assert.equal(own.data.length, 4);
  assert.ok(
    own.data.every((row: { employeeId: string }) => row.employeeId === late.id),
  );
  const department = await list(
    `${RANGE}&departmentId=${otherDepartmentId}`,
    hod.token,
  );
  assert.equal(department.data.length, 12);

  const absent = await list(
    `${RANGE}&departmentId=${departmentId}&status=ABSENT`,
  );
  assert.equal(absent.data.length, 7);

  const pages = await Promise.all(
    [1, 2, 3].map((page) =>
      list(
        `startDate=2019-01-01&endDate=2019-01-16&limit=5&page=${page}&departmentId=${departmentId}`,
      ),
    ),
  );
  const keys = pages.flatMap((page) =>
    page.data.map(
      (row: { employeeId: string; date: string }) =>
        `${row.employeeId}${row.date}`,
    ),
  );
  assert.equal(new Set(keys).size, 12);
  assert.equal(
    (pages[0] as unknown as { meta: { total: number } }).meta.total,
    12,
  );
  assert.equal(
    (await list('startDate=2019-01-01&endDate=2020-06-01')).status,
    400,
  );
});

test('today shows who has not punched yet, and nothing later', async () => {
  const people = await t.prisma.employee.findMany({
    where: { id: early.id },
    select: {
      id: true,
      departmentId: true,
      joiningDate: true,
      designation: { select: { category: true } },
    },
  });
  const missing = await findMissingDays(t.prisma, {
    from: day(12),
    to: day(31),
    people,
    recorded: [],
    today: day(14),
  });
  assert.deepEqual(
    missing.map((row) => [row.date.getUTCDate(), row.status]),
    [
      [12, 'ON_DUTY'],
      [14, 'NOT_PUNCHED'],
    ],
  );
});

test('the attendance report counts absence, leave and duty', async () => {
  const report = await createReportsRepository(t.prisma).getAttendanceReport({
    from: '2019-01-01',
    to: '2019-01-16',
    departmentId,
  });
  const row = report.records.find((item) => item.employeeId === early.id)!;
  assert.equal(row.present, 1);
  assert.equal(row.onDuty, 3);
  assert.equal(row.onLeave, 1);
  assert.equal(row.absent, 3);
  assert.equal(row.totalRecorded, 8);
  assert.equal(row.attendanceRate, 50);
});

const auditOf = async (action: string) =>
  t.prisma.auditLog.findFirstOrThrow({
    where: { action },
    orderBy: { createdAt: 'desc' },
  });
const userOf = async (person: Person) =>
  (
    await t.prisma.user.findUniqueOrThrow({
      where: { employeeId: person.id },
    })
  ).id;

test('manual entry, correction decision, timings and file import are audited', async () => {
  const entered = await t.request('POST', '/attendance/record', hr.token, {
    employeeId: early.id,
    date: '2019-01-07',
    status: 'LATE',
    notes: 'Register checked',
  });
  assert.equal(entered.status, 201);
  let log = await auditOf('attendance.manual_entry');
  assert.equal(log.actorUserId, await userOf(hr));
  assert.equal(log.resourceId, entered.data.id);
  assert.equal((log.beforeJson as { status: string }).status, 'PRESENT');
  assert.equal((log.afterJson as { status: string }).status, 'LATE');

  const asked = await t.request(
    'POST',
    '/attendance/corrections',
    early.token,
    {
      date: '2019-01-10',
      requestedCheckIn: '2019-01-10T03:30:00.000Z',
      requestedStatus: 'PRESENT',
      reason: 'Machine was offline',
    },
  );
  assert.equal(asked.status, 201);
  const decide = () =>
    t.request('PATCH', `/attendance/corrections/${asked.data.id}`, hod.token, {
      status: 'APPROVED',
    });
  const decisions = await Promise.all([decide(), decide()]);
  assert.deepEqual(decisions.map((item) => item.status).sort(), [200, 400]);
  log = await auditOf('attendance.correction.approve');
  assert.equal(log.actorUserId, await userOf(hod));
  const change = log as unknown as {
    beforeJson: { attendance: null };
    afterJson: { attendance: { status: string; source: string } };
  };
  assert.equal(change.beforeJson.attendance, null);
  assert.equal(change.afterJson.attendance.status, 'PRESENT');
  assert.equal(change.afterJson.attendance.source, 'MANUAL');

  const timings = {
    workDayStart: '09:00',
    workDayEnd: '16:30',
    gracePeriodMinutes: 10,
    halfDayHours: 4,
    fullDayHours: 7,
  };
  for (const wrong of [{ workDayEnd: '08:00' }, { halfDayHours: 8 }])
    assert.equal(
      (
        await t.request('PUT', '/attendance/settings', admin.token, {
          ...timings,
          ...wrong,
        })
      ).status,
      400,
    );
  assert.equal(
    (await t.request('PUT', '/attendance/settings', admin.token, timings))
      .status,
    200,
  );
  log = await auditOf('attendance.settings.update');
  assert.equal(log.actorUserId, await userOf(admin));
  // HR Admin has the timings but not the other settings; teachers have neither.
  for (const [who, status] of [
    [hr, 200],
    [early, 403],
  ] as const)
    assert.equal(
      (await t.request('PUT', '/attendance/settings', who.token, timings))
        .status,
      status,
    );
  assert.equal((log.afterJson as { workDayEnd: string }).workDayEnd, '16:30');

  const imported = await t.request(
    'POST',
    '/attendance/biometric/import',
    hr.token,
    {
      rows: [
        // Entered by hand above, so it stays as HR wrote it.
        { employeeCode: 'ATD-ADEARLY', date: '2019-01-07', status: 'ABSENT' },
        {
          employeeCode: 'atd-adlate',
          date: '2019-01-12',
          checkIn: '2019-01-12T09:00:00+05:30',
          checkOut: '2019-01-12T16:00:00+05:30',
        },
      ],
    },
  );
  assert.equal(imported.status, 200);
  assert.equal(imported.data.recordsCreatedOrUpdated, 1);
  assert.equal(imported.data.skippedCount, 1);
  const rows = (await list(`${RANGE}&departmentId=${departmentId}`)).data;
  assert.equal(statusesOf(rows, early.id)[7], 'LATE');
  assert.equal(statusesOf(rows, late.id)[12], 'PRESENT');
  log = await auditOf('attendance.import');
  assert.equal(log.actorUserId, await userOf(hr));
  assert.deepEqual(log.beforeJson, []);
  assert.equal(
    (log.afterJson as { checkIn: string }[])[0]!.checkIn,
    '2019-01-12T03:30:00.000Z',
  );
});

test('punches sent by a signed-in person are audited', async () => {
  const sent = await t.request('POST', '/attendance/biometric/sync', hr.token, {
    punches: [
      { employeeCode: 'ATD-ADLATE', timestamp: '2019-01-14T09:00:00+05:30' },
    ],
  });
  assert.equal(sent.status, 200);
  assert.equal(sent.data.recordsCreatedOrUpdated, 1);
  const log = await auditOf('attendance.import');
  assert.equal(log.actorUserId, await userOf(hr));
  assert.equal(
    (log.afterJson as { checkIn: string }[])[0]!.checkIn,
    '2019-01-14T03:30:00.000Z',
  );
});

test('the database refuses a machine write over a day HR just corrected', async () => {
  const repo = createAttendanceRepository(t.prisma);
  // As if the merge had not looked at what is stored.
  const machineDay = {
    employeeId: early.id,
    date: day(7),
    checkIn: new Date('2019-01-07T03:30:00Z'),
    checkOut: null,
    status: 'PRESENT' as const,
    notes: 'Machine',
  };
  const saved = await repo.saveMachineDays([machineDay], () => [machineDay]);
  assert.equal(saved, 0);
  assert.equal(
    (await repo.findByEmployeeAndDate(early.id, day(7)))?.status,
    'LATE',
  );
});

test('a machine is heard from, and its evening upload becomes check-out', async () => {
  const service = createAttendanceService(createAttendanceRepository(t.prisma));
  const app = express().use(
    '/iclock',
    createEsslAdmsRouter(service, t.prisma, SERIAL),
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const send = (time: string) =>
    fetch(`http://127.0.0.1:${port}/iclock/cdata?SN=${SERIAL}&table=ATTLOG`, {
      method: 'POST',
      body: `ATD-ADLATE\t2019-01-16 ${time}\t0\t1\n`,
    });
  try {
    assert.equal((await send('09:00:00')).status, 200);
    assert.equal((await send('17:00:00')).status, 200);
    assert.equal((await send('09:00:00')).status, 200);
  } finally {
    server.close();
  }
  const saved = await t.prisma.attendance.findFirstOrThrow({
    where: { employeeId: late.id, date: day(16) },
  });
  assert.equal(saved.checkIn?.toISOString(), '2019-01-16T03:30:00.000Z');
  assert.equal(saved.checkOut?.toISOString(), '2019-01-16T11:30:00.000Z');
  assert.equal(saved.status, 'PRESENT');

  const devices = await t.request(
    'GET',
    '/attendance/biometric/devices',
    hr.token,
  );
  assert.equal(devices.data.length, 2);
  assert.equal(devices.data[0].serialNumber, SERIAL);
  assert.ok(Date.now() - Date.parse(devices.data[0].lastContactAt) < 60_000);
  assert.deepEqual(devices.data[1], {
    serialNumber: 'TEST-SN-2',
    lastContactAt: null,
  });
  for (const path of ['devices', 'stats'])
    assert.equal(
      (await t.request('GET', `/attendance/biometric/${path}`, early.token))
        .status,
      403,
    );
});
