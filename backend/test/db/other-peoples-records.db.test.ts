// The API as the wrong person would use it: another department's records, a
// decision that is not theirs, and a login that should be off.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import type { RoleName } from '../../src/modules/auth/permissions.js';
import { password, startTestApp } from './helpers.js';

const DAY_MS = 86_400_000;
const today = campusDay();
const fromToday = (days: number) => new Date(today.getTime() + days * DAY_MS);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const NEW_PASSWORD = 'Another-Strong-Pass-42';

describe('other people’s records (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let hr: Person, principal: Person, hod: Person, otherHod: Person;
  let asha: Person, bala: Person, dev: Person;
  let here: number, there: number;
  let yearId: string;

  const person = (key: string, role: RoleName, department = 'OP1') =>
    t.person({
      key: `op${key}`,
      role,
      code: `OP-${key.toUpperCase()}`,
      department,
    });
  const userId = async (who: Person) =>
    (await t.prisma.user.findUniqueOrThrow({ where: { employeeId: who.id } }))
      .id;
  const leaveOf = async (who: Person, extra = {}) =>
    t.prisma.leaveRequest.create({
      data: {
        employeeId: who.id,
        departmentId: here,
        leaveTypeId: (
          await t.prisma.leaveType.findUniqueOrThrow({ where: { code: 'CL' } })
        ).id,
        startDate: fromToday(20),
        endDate: fromToday(20),
        days: 1,
        reason: 'Family function',
        approverRoles: ['HOD', 'HR Admin'],
        pendingRole: 'HOD',
        ...extra,
      },
    });
  const onDutyOf = (who: Person, extra = {}) =>
    t.prisma.onDutyRequest.create({
      data: {
        employeeId: who.id,
        title: 'Valuation',
        description: 'University valuation',
        venue: 'VTU',
        startDate: fromToday(-4),
        endDate: fromToday(-4),
        totalDays: 1,
        ...extra,
      },
    });

  before(async () => {
    t = await startTestApp();
    const departments = await Promise.all(
      ['OP1', 'OP2'].map((code) =>
        t.prisma.department.create({ data: { code, name: `${code} dept` } }),
      ),
    );
    here = departments[0]!.id;
    there = departments[1]!.id;
    hr = await person('hr', 'HR Admin');
    principal = await person('principal', 'Principal');
    hod = await person('hod', 'HOD');
    otherHod = await person('otherhod', 'HOD', 'OP2');
    asha = await person('asha', 'Faculty');
    bala = await person('bala', 'Faculty');
    dev = await person('dev', 'Faculty', 'OP2');
    yearId = (
      await t.prisma.academicYear.create({
        data: {
          name: 'OP year',
          startDate: new Date('2031-01-01'),
          endDate: new Date('2031-12-31'),
        },
      })
    ).id;
  });
  // The files share one database, and others count every person.
  after(async () => {
    try {
      const mine = { employeeCode: { startsWith: 'OP-' } };
      const employee = mine;
      const inMine = { departmentId: { in: [here, there] } };
      await t.prisma.examDuty.deleteMany({ where: { faculty: mine } });
      await t.prisma.examSession.deleteMany({ where: { name: 'OP exam' } });
      await t.prisma.timetableEntry.deleteMany({ where: inMine });
      await t.prisma.subject.deleteMany({ where: inMine });
      await t.prisma.room.deleteMany({ where: { name: 'OP room' } });
      await t.prisma.leavePolicy.deleteMany({ where: inMine });
      await t.prisma.academicYear.deleteMany({ where: { id: yearId } });
      await t.prisma.leaveRequest.deleteMany({ where: { employee } });
      await t.prisma.leaveType.deleteMany({ where: { code: 'OPL' } });
      await t.prisma.onDutyRequest.deleteMany({ where: { employee } });
      await t.prisma.attendanceCorrection.deleteMany({ where: { employee } });
      await t.prisma.attendance.deleteMany({ where: { employee } });
      await t.prisma.actingHodDelegation.deleteMany({ where: inMine });
      await t.prisma.department.updateMany({
        where: { id: { in: [here, there] } },
        data: { hodEmployeeId: null },
      });
      await t.prisma.user.deleteMany({ where: { employee } });
      await t.prisma.employee.deleteMany({ where: mine });
      await t.prisma.department.deleteMany({
        where: { id: { in: [here, there] } },
      });
    } finally {
      await t.stop();
    }
  });

  test('your own password cannot be set without the current one', async () => {
    const own = await t.request(
      'PATCH',
      `/users/${await userId(hr)}`,
      hr.token,
      { password: NEW_PASSWORD },
    );
    assert.equal(own.status, 403);
    // HR still sets a new one for somebody else.
    const other = await t.request(
      'PATCH',
      `/users/${await userId(await person('reset', 'Faculty'))}`,
      hr.token,
      { password: NEW_PASSWORD },
    );
    assert.equal(other.status, 200, other.error?.message);
  });

  test('your own sign-in email is changed by somebody else', async () => {
    // A borrowed session could otherwise send the reset mail elsewhere.
    const clerk = await person('clerk', 'HR Admin');
    const edit = (who: Person, body: object) =>
      t.request('PATCH', `/employees/${clerk.id}`, who.token, body);
    const email = 'opclerk-new@jcet.test';
    assert.equal((await edit(clerk, { email })).status, 403);
    // The form always sends the email, so other changes still save.
    const same = await edit(clerk, {
      email: 'opclerk@jcet.test',
      phone: '98450 11223',
    });
    assert.equal(same.status, 200, same.error?.message);
    assert.equal((await edit(principal, { email })).status, 200);
  });

  test('an archived person cannot sign in, whatever their login says', async () => {
    const left = await person('left', 'Faculty');
    await t.prisma.employee.update({
      where: { id: left.id },
      data: { status: 'ARCHIVED' },
    });
    const signIn = await t.request('POST', '/auth/login', undefined, {
      identifier: 'OP-LEFT',
      password,
    });
    assert.notEqual(signIn.status, 200);
    assert.equal((await t.request('GET', '/auth/me', left.token)).status, 401);
  });

  test('an Acting HOD never decides leave of the HOD they stand in for', async () => {
    await t.prisma.department.update({
      where: { id: here },
      data: { hodEmployeeId: asha.id },
    });
    const delegation = await t.prisma.actingHodDelegation.create({
      data: {
        departmentId: here,
        hodEmployeeId: asha.id,
        actingEmployeeId: bala.id,
        startDate: today,
        endDate: today,
        createdById: await userId(principal),
      },
    });
    try {
      // Asked for now: it goes to the Principal, like any HOD's leave. Two
      // days in one year, so one is not a Sunday.
      const offset = fromToday(30).getUTCMonth() === 11 ? 62 : 30;
      const first = fromToday(offset);
      const asked = await t.request('POST', '/leave/requests', asha.token, {
        leaveTypeId: (
          await t.prisma.leaveType.create({
            data: { code: 'OPL', name: 'OP leave' },
          })
        ).id,
        startDate: iso(first),
        endDate: iso(fromToday(offset + 1)),
        reason: 'Family function',
      });
      assert.equal(asked.status, 201, asked.error?.message);
      const saved = await t.prisma.leaveRequest.findUniqueOrThrow({
        where: { id: asked.data.id },
      });
      assert.deepEqual(saved.approverRoles, ['Principal']);

      // Already waiting at the HOD step when this rule came in.
      const waiting = await leaveOf(asha);
      const decide = (who: Person, step: string) =>
        t.request('PATCH', `/leave/requests/${waiting.id}/${step}`, who.token, {
          note: 'not now',
        });
      const list = await t.request(
        'GET',
        '/leave/requests?awaitingMe=true',
        bala.token,
      );
      assert.ok(
        !list.data.some((row: { id: string }) => row.id === waiting.id),
        'not in their list to decide',
      );
      assert.equal((await decide(bala, 'reject')).status, 403);
      assert.equal((await decide(bala, 'approve')).status, 403);
      const mine = await t.request(
        'GET',
        '/leave/requests?awaitingMe=true',
        principal.token,
      );
      assert.ok(
        mine.data.some((row: { id: string }) => row.id === waiting.id),
        'the Principal is shown it',
      );
      assert.equal((await decide(principal, 'approve')).status, 200);
    } finally {
      await t.prisma.actingHodDelegation.delete({
        where: { id: delegation.id },
      });
      await t.prisma.department.update({
        where: { id: here },
        data: { hodEmployeeId: null },
      });
    }
  });

  test('a former HOD does not see the new classes of someone who moved', async () => {
    const mover = await person('mover', 'Faculty');
    const old = await leaveOf(mover, { status: 'APPROVED', pendingRole: null });
    const [subject, room] = await Promise.all([
      t.prisma.subject.create({
        data: {
          code: 'OP501',
          name: 'OP subject',
          departmentId: there,
          semester: 5,
          kind: 'THEORY',
        },
      }),
      t.prisma.room.create({ data: { name: 'OP room', kind: 'CLASSROOM' } }),
    ]);
    const teach = (departmentId: number, startPeriod: number) =>
      t.prisma.timetableEntry.create({
        data: {
          departmentId,
          semester: 5,
          section: 'A',
          subjectId: subject.id,
          facultyId: mover.id,
          roomId: room.id,
          day: 'MON',
          startPeriod,
          endPeriod: startPeriod,
        },
      });
    await teach(there, 1);
    const classes = async (who: Person) =>
      (await t.request('GET', `/leave/requests/${old.id}/classes`, who.token))
        .data?.length;
    assert.equal(await classes(hod), 1, 'their own HOD sees the classes');
    await t.prisma.employee.update({
      where: { id: mover.id },
      data: { departmentId: there },
    });
    assert.equal(await classes(hod), 0);
    await teach(here, 2);
    assert.equal(await classes(hod), 1, 'the class still in their department');
    assert.equal(await classes(mover), 2);
    assert.equal(await classes(principal), 2);
  });

  test('approving a correction does not undo on-duty approved since', async () => {
    const date = fromToday(-4);
    const correction = (who: Person) =>
      t.prisma.attendanceCorrection.create({
        data: {
          employeeId: who.id,
          date,
          requestedStatus: 'PRESENT',
          reason: 'forgot to punch',
        },
      });
    const mine = await correction(asha);
    await onDutyOf(asha, { status: 'APPROVED' });
    await t.prisma.attendance.create({
      data: { employeeId: asha.id, date, status: 'ON_DUTY', source: 'MANUAL' },
    });
    const decide = (status: string) =>
      t.request('PATCH', `/attendance/corrections/${mine.id}`, hod.token, {
        status,
        reviewNote: 'checked',
      });
    assert.equal((await decide('APPROVED')).status, 409);
    const day = await t.prisma.attendance.findFirstOrThrow({
      where: { employeeId: asha.id, date },
    });
    assert.equal(day.status, 'ON_DUTY');
    // It stays waiting, and can still be turned down.
    assert.equal((await decide('REJECTED')).status, 200);
  });

  test('an HOD cannot reject on-duty that never had an HOD step', async () => {
    const request = await onDutyOf(principal, { status: 'RECOMMENDED' });
    const answer = await t.request(
      'POST',
      `/on-duty/${request.id}/review`,
      hod.token,
      { decision: 'REJECT', note: 'no' },
    );
    assert.equal(answer.status, 403);
  });

  test('another department’s calendar entries stay out of day checks', async () => {
    await t.prisma.calendarDay.create({
      data: {
        academicYearId: yearId,
        date: new Date('2031-03-05'),
        departmentId: there,
        dayType: 'PUBLIC_HOLIDAY',
        isWorkingDay: false,
        title: 'OP2 only',
      },
    });
    const day = (who: Person, query = '') =>
      t.request(
        'GET',
        `/academic-calendar/integration/check-day?date=2031-03-05${query}`,
        who.token,
      ) as Promise<{ status: number; title?: string }>;
    const range = (who: Person, query = '') =>
      t.request(
        'GET',
        `/academic-calendar/integration/working-days?startDate=2031-03-05&endDate=2031-03-05${query}`,
        who.token,
      ) as Promise<{ status: number; workingDays?: number }>;
    assert.equal((await day(asha, `&departmentId=${there}`)).status, 403);
    assert.equal((await range(asha, `&departmentId=${there}`)).status, 403);
    assert.notEqual((await day(asha)).title, 'OP2 only');
    assert.equal((await range(asha)).workingDays, 1);
    assert.equal((await day(dev)).title, 'OP2 only');
    assert.equal((await day(hr, `&departmentId=${there}`)).title, 'OP2 only');
  });

  test('leave policies of another department are not shown', async () => {
    const policy = await t.prisma.leavePolicy.create({
      data: {
        code: 'CL',
        name: 'OP2 casual leave',
        policyYear: '2031',
        employeeCategory: 'TEACHING',
        departmentId: there,
        effectiveFrom: new Date('2031-01-01'),
      },
    });
    const sees = async (who: Person, query = '') =>
      (
        await t.request(
          'GET',
          `/leave-policies?policyYear=2031${query}`,
          who.token,
        )
      ).data.some((row: { id: string }) => row.id === policy.id);
    const opens = async (who: Person) =>
      (await t.request('GET', `/leave-policies/${policy.id}`, who.token))
        .status;
    for (const who of [asha, hod]) {
      assert.equal(await sees(who), false);
      assert.equal(await sees(who, `&departmentId=${there}`), false);
      assert.equal(await opens(who), 404);
    }
    for (const who of [dev, otherHod, hr]) {
      assert.equal(await sees(who), true);
      assert.equal(await opens(who), 200);
    }
  });

  test('a teacher cannot read how often colleagues cover classes', async () => {
    const fairness = (who: Person) =>
      t.request('GET', '/substitution/fairness', who.token);
    assert.equal((await fairness(asha)).status, 403);
    assert.equal((await fairness(hod)).status, 200);
  });

  test('an exam duty is not moved to someone who has since gone on leave', async () => {
    const date = fromToday(20);
    const session = await t.prisma.examSession.create({
      data: {
        name: 'OP exam',
        academicYear: '2026-27',
        startDate: fromToday(1),
        endDate: fromToday(40),
      },
    });
    const duty = await t.prisma.examDuty.create({
      data: { sessionId: session.id, date, facultyId: asha.id },
    });
    const asked = await t.request(
      'POST',
      `/exam-duty/duties/${duty.id}/swap-request`,
      asha.token,
      { swapWithFacultyId: bala.id, reason: 'University meeting' },
    );
    assert.equal(asked.status, 200, asked.error?.message);
    await leaveOf(bala, { status: 'APPROVED', pendingRole: null });
    const decide = (decision: string) =>
      t.request('POST', `/exam-duty/duties/${duty.id}/swap-decide`, hod.token, {
        decision,
      });
    assert.equal((await decide('APPROVED')).status, 409);
    const after = await t.prisma.examDuty.findUniqueOrThrow({
      where: { id: duty.id },
    });
    assert.equal(after.facultyId, asha.id);
    assert.equal((await decide('REJECTED')).status, 200);
  });
});
