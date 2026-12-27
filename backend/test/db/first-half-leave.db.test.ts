// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, mock, test } from 'node:test';
import { createAttendanceRepository } from '../../src/modules/attendance/attendance.repository.js';
import { createAttendanceService } from '../../src/modules/attendance/attendance.service.js';
import { createFirstHalfLeaveLookup } from '../../src/modules/attendance/first-half-leave.js';
import type { Access } from '../../src/modules/auth/auth.service.js';
import { startTestApp } from './helpers.js';

// Attendance hours here are the usual 09:00 to 17:00, 15 minutes of grace and
// 4 hours for a full record.
describe('arriving after approved first-half leave (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let hrToken: string;
  let service: ReturnType<typeof createAttendanceService>;
  let settingsBefore: Awaited<
    ReturnType<typeof t.prisma.attendanceSettings.findFirst>
  >;
  const people: Record<'first' | 'second' | 'waiting' | 'none' | 'hr', string> =
    {
      hr: '',
      first: '',
      second: '',
      waiting: '',
      none: '',
    };
  const DAY = '2019-03-12';
  const at = (clock: string, day = DAY) => `${day}T${clock}:00+05:30`;
  const codeOf = (key: string) => `FHL-${key.toUpperCase()}`;
  const statusOf = async (key: keyof typeof people, day = DAY) =>
    (
      await t.prisma.attendance.findUniqueOrThrow({
        where: {
          employeeId_date: { employeeId: people[key], date: new Date(day) },
        },
      })
    ).status;
  const scan = (key: string, clock: string, day = DAY) => ({
    employeeCode: codeOf(key),
    timestamp: at(clock, day),
    punchType: 'AUTO' as const,
    verificationType: 'FINGERPRINT' as const,
  });

  before(async () => {
    t = await startTestApp();
    settingsBefore = await t.prisma.attendanceSettings.findFirst();
    await t.prisma.attendanceSettings.deleteMany();
    service = createAttendanceService(
      createAttendanceRepository(t.prisma),
      undefined,
      createFirstHalfLeaveLookup(t.prisma),
    );
    ({ id: people.hr, token: hrToken } = await t.person({
      key: 'fhl-hr',
      role: 'HR Admin',
      code: codeOf('hr'),
      department: 'ADMIN',
    }));
    const { id: leaveTypeId } = await t.prisma.leaveType.findUniqueOrThrow({
      where: { code: 'CL' },
    });
    for (const key of ['first', 'second', 'waiting', 'none'] as const) {
      ({ id: people[key] } = await t.person({
        key: `fhl-${key}`,
        role: 'Faculty',
        code: codeOf(key),
        department: 'CSE',
      }));
      if (key === 'none') continue;
      for (const day of [DAY, '2019-03-13', '2019-03-14']) {
        await t.prisma.leaveRequest.create({
          data: {
            employeeId: people[key],
            departmentId: await t.department('CSE'),
            leaveTypeId,
            startDate: new Date(day),
            endDate: new Date(day),
            halfDay: key === 'second' ? 'SECOND' : 'FIRST',
            days: 0.5,
            reason: 'First half test',
            status: key === 'waiting' ? 'PENDING' : 'APPROVED',
            approverRoles: [],
          },
        });
      }
    }
  });

  after(async () => {
    const mine = { employeeId: { in: Object.values(people) } };
    mock.timers.reset();
    const users = await t.prisma.user.findMany({ where: mine });
    await t.prisma.auditLog.deleteMany({
      where: { actorUserId: { in: users.map(({ id }) => id) } },
    });
    await t.prisma.leaveRequest.deleteMany({ where: mine });
    await t.prisma.attendance.deleteMany({ where: mine });
    if (settingsBefore)
      await t.prisma.attendanceSettings.create({ data: settingsBefore });
    await t.prisma.user.deleteMany({ where: mine });
    await t.prisma.employee.deleteMany({
      where: { id: { in: Object.values(people) } },
    });
    await t.stop();
  });

  test('a machine scan at 12:55 is late only without that leave', async () => {
    await service.syncBiometricPunches({
      deviceId: 'TEST',
      punches: ['first', 'second', 'waiting', 'none'].flatMap((key) => [
        scan(key, '12:55'),
        scan(key, '17:00'),
      ]),
    });
    assert.equal(await statusOf('first'), 'PRESENT');
    assert.equal(await statusOf('second'), 'LATE');
    assert.equal(await statusOf('waiting'), 'LATE');
    assert.equal(await statusOf('none'), 'LATE');
  });

  test('the running app applies it to a scan sent by a machine', async () => {
    const day = '2019-03-15';
    await t.prisma.leaveRequest.updateMany({
      where: { employeeId: people.first, startDate: new Date(DAY) },
      data: { startDate: new Date(day), endDate: new Date(day) },
    });
    const { status } = await t.request(
      'POST',
      '/attendance/biometric/sync',
      hrToken,
      {
        deviceId: 'TEST',
        punches: ['first', 'none'].map((key) => scan(key, '12:55', day)),
      },
    );
    assert.equal(status, 200);
    assert.equal(await statusOf('first', day), 'PRESENT');
    assert.equal(await statusOf('none', day), 'LATE');
  });

  test('an imported file follows the same rule', async () => {
    const day = '2019-03-13';
    const { id: userId } = await t.prisma.user.findUniqueOrThrow({
      where: { employeeId: people.waiting },
    });
    await service.importBiometricRows(
      { userId, scope: 'all', employeeId: null, departmentId: null },
      {
        deviceId: 'TEST',
        rows: ['first', 'none'].map((key) => ({
          employeeCode: codeOf(key),
          date: day,
          checkIn: at('13:10', day),
          checkOut: at('17:30', day),
        })),
      },
    );
    assert.equal(await statusOf('first', day), 'PRESENT');
    assert.equal(await statusOf('none', day), 'LATE');
  });

  test('a punch in the app counts lateness from 13:00', async () => {
    mock.timers.enable({ apis: ['Date'] });
    const punch = async (key: keyof typeof people, clock: string) => {
      mock.timers.setTime(new Date(at(clock, '2019-03-14')).getTime());
      const saved = await service.punch(
        {
          userId: 'x',
          scope: 'own',
          employeeId: people[key],
          departmentId: null,
        } satisfies Access,
        { source: 'MOBILE' },
      );
      return saved.status;
    };
    assert.equal(await punch('first', '13:10'), 'PRESENT');
    assert.equal(await punch('none', '13:10'), 'LATE');
    // Later than the grace period after 13:00 is late, with leave or not.
    await t.prisma.attendance.deleteMany({
      where: { employeeId: people.first, date: new Date('2019-03-14') },
    });
    assert.equal(await punch('first', '13:20'), 'LATE');
  });
});
