// Problems found by using the site as each role: one day recorded twice, class
// swaps that cannot happen, and cover that ignored swaps and On Duty.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import { createExamDutyRepository } from '../../src/modules/exam-duty/exam-duty.repository.js';
import { startTestApp } from './helpers.js';

type App = Awaited<ReturnType<typeof startTestApp>>;
type Person = Awaited<ReturnType<App['person']>>;
type Weekday = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI';

const DAY_MS = 86_400_000;
// The Monday about 20 weeks from now, away from dates other files use.
const base = (() => {
  const from = campusDay().getTime() + 140 * DAY_MS;
  return new Date(
    from + ((8 - new Date(from).getUTCDay()) % 7) * DAY_MS,
  ).getTime();
})();
/** Day 0 is a Monday. */
const at = (day: number) => new Date(base + day * DAY_MS);
const iso = (day: number) => at(day).toISOString().slice(0, 10);

describe('found by using the site (PostgreSQL)', () => {
  let t: App;
  let dept: number;
  let hod: Person;
  let hr: Person;
  let principal: Person;
  let asha: Person;
  let ravi: Person;
  let meena: Person;
  let cl: number;
  let yearId: string;
  const entries: Record<string, string> = {};
  let room: number;
  let subject: number;

  const teach = async (
    key: string,
    who: Person,
    day: Weekday,
    period: number,
    section: string,
  ) => {
    entries[key] = (
      await t.prisma.timetableEntry.create({
        data: {
          departmentId: dept,
          semester: 5,
          section,
          subjectId: subject,
          facultyId: who.id,
          roomId: room,
          day,
          startPeriod: period,
          endPeriod: period,
        },
      })
    ).id;
  };
  const leave = (who: Person, from: number, to = from, halfDay?: 'FIRST') =>
    t.request('POST', '/leave/requests', who.token, {
      leaveTypeId: cl,
      startDate: iso(from),
      endDate: iso(to),
      ...(halfDay ? { halfDay } : {}),
      reason: 'Family function',
    });
  const duty = (who: Person, from: number, to = from) =>
    t.request('POST', '/on-duty', who.token, {
      category: 'CONFERENCE_SEMINAR',
      title: 'Seminar',
      description: 'Presenting a paper',
      venue: 'VTU Belagavi',
      startDate: iso(from),
      endDate: iso(to),
    });
  const decideDuty = (who: Person, id: string, decision: string) =>
    t.request('POST', `/on-duty/${id}/review`, who.token, {
      decision,
      note: 'Checked',
    });
  /** Saved directly, as rows from before these rules are. */
  const saveLeave = (
    who: Person,
    day: number,
    status: 'PENDING' | 'APPROVED',
    halfDay: 'FIRST' | null = null,
  ) =>
    t.prisma.leaveRequest.create({
      data: {
        employeeId: who.id,
        departmentId: dept,
        leaveTypeId: cl,
        startDate: at(day),
        endDate: at(day),
        halfDay,
        days: halfDay ? 0.5 : 1,
        reason: 'Family function',
        status,
        approverRoles: ['HOD', 'HR Admin'],
        pendingRole: status === 'PENDING' ? 'HOD' : null,
      },
    });
  const saveDuty = (who: Person, day: number, status: 'PENDING' | 'APPROVED') =>
    t.prisma.onDutyRequest.create({
      data: {
        employeeId: who.id,
        category: 'CONFERENCE_SEMINAR',
        title: 'Seminar',
        description: 'Presenting a paper',
        venue: 'VTU Belagavi',
        startDate: at(day),
        endDate: at(day),
        totalDays: 1,
        status,
      },
    });
  const propose = (
    from: Person,
    mine: string,
    myDay: number | string,
    theirs: string,
    theirDay: number | string,
  ) =>
    t.request('POST', '/substitution/swaps', from.token, {
      requesterEntryId: entries[mine],
      peerEntryId: entries[theirs],
      requesterDate: typeof myDay === 'string' ? myDay : iso(myDay),
      peerDate: typeof theirDay === 'string' ? theirDay : iso(theirDay),
      reason: 'University meeting that morning',
    });
  const review = (id: string, approve = true) =>
    t.request('PATCH', `/substitution/swaps/${id}/review`, hod.token, {
      approve,
    });
  const saveSwap = (myDay: number, theirDay: number) =>
    t.prisma.classSwapRequest.create({
      data: {
        departmentId: dept,
        requesterEmployeeId: asha.id,
        peerEmployeeId: ravi.id,
        requesterEntryId: entries.ashaMon!,
        peerEntryId: entries.raviWed!,
        requesterDate: at(myDay),
        peerDate: at(theirDay),
        reason: 'Conference',
        status: 'PENDING_HOD',
      },
    });

  before(async () => {
    t = await startTestApp();
    dept = (
      await t.prisma.department.create({
        data: { code: 'WK1', name: 'Walk department' },
      })
    ).id;
    const person = (key: string, role: 'HOD' | 'Faculty', n: number) =>
      t.person({ key, role, code: `WK1-00${n}`, department: 'WK1' });
    hod = await person('wkhod', 'HOD', 1);
    asha = await person('wkasha', 'Faculty', 2);
    ravi = await person('wkravi', 'Faculty', 3);
    meena = await person('wkmeena', 'Faculty', 4);
    hr = await t.person({
      key: 'wkhr',
      role: 'HR Admin',
      code: 'WK1-005',
      department: 'ADMIN',
    });
    principal = await t.person({
      key: 'wkprincipal',
      role: 'Principal',
      code: 'WK1-006',
      department: 'ADMIN',
    });
    cl = (await t.prisma.leaveType.findUniqueOrThrow({ where: { code: 'CL' } }))
      .id;
    yearId = (
      await t.prisma.academicYear.create({
        data: {
          name: 'Walk year',
          startDate: at(-7),
          endDate: at(100),
          semesters: {
            create: { name: 'Walk term', startDate: at(-7), endDate: at(100) },
          },
        },
      })
    ).id;
    subject = (
      await t.prisma.subject.create({
        data: {
          code: 'WK501',
          name: 'Computer Networks',
          departmentId: dept,
          semester: 5,
          kind: 'THEORY',
        },
      })
    ).id;
    room = (
      await t.prisma.room.create({
        data: { name: 'WK Room', kind: 'CLASSROOM' },
      })
    ).id;
    await teach('ashaMon', asha, 'MON', 2, 'A');
    await teach('ashaTue', asha, 'TUE', 3, 'A');
    await teach('raviWed', ravi, 'WED', 3, 'B');
    await teach('raviMon', ravi, 'MON', 4, 'B');
    await teach('meenaTue', meena, 'TUE', 3, 'C'); // clashes with ashaTue
    await teach('meenaThu', meena, 'THU', 1, 'C');
  });
  after(async () => {
    const people = {
      in: [hod, hr, principal, asha, ravi, meena].map(({ id }) => id),
    };
    const where = { where: { employeeId: people } };
    await t.prisma.substitution.deleteMany({
      where: { timetableEntry: { departmentId: dept } },
    });
    await t.prisma.classSwapRequest.deleteMany({
      where: { departmentId: dept },
    });
    await t.prisma.leaveRequest.deleteMany(where);
    await t.prisma.onDutyRequest.deleteMany(where);
    await t.prisma.attendance.deleteMany(where);
    await t.prisma.actingHodDelegation.deleteMany({
      where: { departmentId: dept },
    });
    await t.prisma.timetableEntry.deleteMany({ where: { departmentId: dept } });
    await t.prisma.subject.delete({ where: { id: subject } });
    await t.prisma.room.delete({ where: { id: room } });
    await t.prisma.academicYear.delete({ where: { id: yearId } });
    await t.prisma.user.deleteMany(where);
    await t.prisma.employee.deleteMany({ where: { id: people } });
    await t.prisma.department.delete({ where: { id: dept } });
    await t.stop();
  });

  test('one day is leave or On Duty, not both, when applying', async () => {
    assert.equal((await leave(asha, 0, 2)).status, 201);
    const second = await duty(asha, 1);
    assert.equal(second.status, 409);
    assert.equal(
      second.error?.message,
      `You already have leave from ${iso(0)} to ${iso(2)}.`,
    );
    assert.equal((await duty(asha, 3)).status, 201);
    for (const attempt of [leave(asha, 3, 4), leave(asha, 3, 3, 'FIRST')]) {
      const refused = await attempt;
      assert.equal(refused.error?.code, 'OVERLAP');
      assert.match(refused.error!.message, /On-Duty request/);
    }
    // The next day is free.
    assert.equal((await leave(asha, 4)).status, 201);
  });

  test('of two old requests for one day only one can be approved', async () => {
    const oldLeave = await saveLeave(ravi, 7, 'PENDING');
    const oldDuty = await saveDuty(ravi, 7, 'PENDING');
    for (const attempt of [
      decideDuty(hod, oldDuty.id, 'RECOMMEND'),
      t.request('PATCH', `/leave/requests/${oldLeave.id}/approve`, hod.token),
    ]) {
      const refused = await attempt;
      assert.equal(refused.status, 409, JSON.stringify(refused));
      assert.match(refused.error!.message, /This person also has/);
    }
    // Rejecting one frees the other.
    assert.equal((await decideDuty(hod, oldDuty.id, 'REJECT')).status, 200);
    assert.equal(
      (
        await t.request(
          'PATCH',
          `/leave/requests/${oldLeave.id}/approve`,
          hod.token,
        )
      ).status,
      200,
    );
  });

  test('leave and On Duty approved at the same moment do not both pass', async () => {
    const oldLeave = await t.prisma.leaveRequest.create({
      data: {
        employeeId: meena.id,
        departmentId: dept,
        leaveTypeId: cl,
        startDate: at(14),
        endDate: at(14),
        days: 1,
        reason: 'Family function',
        status: 'PENDING',
        approverRoles: ['HR Admin'],
        pendingRole: 'HR Admin',
      },
    });
    const oldDuty = await saveDuty(meena, 14, 'PENDING');
    const answers = await Promise.all([
      decideDuty(principal, oldDuty.id, 'APPROVE'),
      t.request('PATCH', `/leave/requests/${oldLeave.id}/approve`, hr.token),
    ]);
    assert.ok(
      answers.filter(({ status }) => status === 200).length <= 1,
      JSON.stringify(answers),
    );
  });

  test('a swap needs working days ahead and people who are free', async () => {
    const past = new Date(campusDay().getTime() - 7 * DAY_MS);
    const onWeekday = (weekday: number) =>
      new Date(past.getTime() - ((past.getUTCDay() - weekday + 7) % 7) * DAY_MS)
        .toISOString()
        .slice(0, 10);
    const refusedFor = async (
      message: RegExp,
      attempt: ReturnType<typeof propose>,
    ) => {
      const refused = await attempt;
      assert.equal(refused.status, 409, JSON.stringify(refused));
      assert.match(refused.error!.message, message);
    };
    await refusedFor(
      /already passed/,
      propose(asha, 'ashaMon', onWeekday(1), 'raviWed', onWeekday(3)),
    );

    // Ravi would teach Monday period 2 on day 21, and is on leave.
    const away = await saveLeave(ravi, 21, 'APPROVED');
    await refusedFor(
      /on leave or official duty/,
      propose(asha, 'ashaMon', 21, 'raviWed', 23),
    );
    // Leave on the day he gives away is the reason to swap.
    const own = await saveLeave(ravi, 30, 'APPROVED');
    const allowed = await propose(asha, 'ashaMon', 28, 'raviWed', 30);
    assert.equal(allowed.status, 201, allowed.error?.message);
    await t.prisma.leaveRequest.deleteMany({
      where: { id: { in: [away.id, own.id] } },
    });

    // The same class cannot go to a second colleague meanwhile.
    await refusedFor(
      /already has a swap or cover/,
      propose(asha, 'ashaMon', 28, 'meenaThu', 31),
    );
    // Meena teaches at the time of Asha's Tuesday class.
    await refusedFor(
      /already has a class at that time/,
      propose(asha, 'ashaTue', 29, 'meenaThu', 31),
    );
    // Unless that is the class she gives away the same day.
    const sameSlot = await propose(asha, 'ashaTue', 29, 'meenaTue', 29);
    assert.equal(sameSlot.status, 201, sameSlot.error?.message);

    // Public holidays and vacation days have no classes to swap.
    for (const dayType of ['PUBLIC_HOLIDAY', 'VACATION'] as const) {
      const closed = await t.prisma.calendarDay.create({
        data: {
          date: at(37),
          academicYearId: yearId,
          dayType,
          isWorkingDay: false,
        },
      });
      await refusedFor(
        /not a working day/,
        propose(asha, 'ashaMon', 35, 'raviWed', 37),
      );
      await t.prisma.calendarDay.delete({ where: { id: closed.id } });
    }

    const onDuty = await saveDuty(ravi, 35, 'APPROVED');
    await refusedFor(
      /on leave or official duty/,
      propose(asha, 'ashaMon', 35, 'raviWed', 37),
    );
    await t.prisma.onDutyRequest.delete({ where: { id: onDuty.id } });
  });

  test('approving checks again; a swap that cannot happen can still be rejected', async () => {
    const swap = await saveSwap(42, 44);
    const away = await saveLeave(ravi, 42, 'APPROVED');
    const refused = await review(swap.id);
    assert.equal(refused.status, 409);
    assert.match(refused.error!.message, /on leave or official duty/);
    assert.equal((await review(swap.id, false)).status, 200);
    await t.prisma.leaveRequest.delete({ where: { id: away.id } });

    // Two swaps of one class saved before the rule: only one is approved.
    const [first, second] = [await saveSwap(49, 51), await saveSwap(49, 58)];
    const results = await Promise.all([review(first.id), review(second.id)]);
    assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  });

  test('an approved swap counts as cover, and its classes as teaching', async () => {
    const swap = await saveSwap(63, 65);
    assert.equal((await review(swap.id)).status, 200);
    // Asha is away on the Monday she gave to Ravi.
    const away = await saveLeave(asha, 63, 'APPROVED');
    const detail = await t.request(
      'GET',
      `/substitution/leave/${away.id}`,
      hod.token,
    );
    assert.equal(detail.status, 200, detail.error?.message);
    const [monday] = detail.data.classes;
    assert.equal(monday.coverage.kind, 'SUBSTITUTE');
    assert.equal(monday.coverage.substitute.id, ravi.id);
    const list = await t.request('GET', '/substitution/leave', hod.token);
    const row = list.data.find(
      (item: { leave: { id: string } }) => item.leave.id === away.id,
    );
    assert.deepEqual([row.classes, row.covered], [1, 1]);
    const again = await t.request(
      'POST',
      '/substitution/assignments',
      hod.token,
      {
        leaveRequestId: away.id,
        timetableEntryId: entries.ashaMon,
        date: iso(63),
        substituteId: meena.id,
      },
    );
    assert.equal(again.error?.code, 'ALREADY_COVERED', JSON.stringify(again));

    // Ravi is away on the Monday he took over: that class needs cover too.
    const raviAway = await saveLeave(ravi, 63, 'APPROVED');
    const his = await t.request(
      'GET',
      `/substitution/leave/${raviAway.id}`,
      hod.token,
    );
    assert.deepEqual(
      his.data.classes
        .map((item: { entry: { id: string }; coverage: unknown }) => [
          item.entry.id,
          item.coverage,
        ])
        .sort(),
      [
        [entries.ashaMon, null],
        [entries.raviMon, null],
      ].sort(),
    );
  });

  test('a class does not get cover and a swap at the same moment', async () => {
    const away = await saveLeave(asha, 84, 'APPROVED');
    const swap = await saveSwap(84, 86);
    const answers = await Promise.all([
      t.request('POST', '/substitution/assignments', hod.token, {
        leaveRequestId: away.id,
        timetableEntryId: entries.ashaMon,
        date: iso(84),
        substituteId: meena.id,
      }),
      review(swap.id),
    ]);
    assert.deepEqual(
      answers.map(({ status }) => status < 300).sort(),
      [false, true],
      JSON.stringify(answers),
    );
  });

  test('an Acting HOD sees the classes of leave they decide; others do not', async () => {
    const waiting = await saveLeave(asha, 70, 'PENDING');
    const classes = (who: Person) =>
      t.request('GET', `/leave/requests/${waiting.id}/classes`, who.token);
    assert.equal((await classes(meena)).status, 404);
    const creator = await t.prisma.user.findFirstOrThrow({
      where: { employeeId: principal.id },
    });
    await t.prisma.actingHodDelegation.create({
      data: {
        departmentId: dept,
        hodEmployeeId: hod.id,
        actingEmployeeId: meena.id,
        startDate: campusDay(),
        endDate: campusDay(),
        createdById: creator.id,
      },
    });
    for (const who of [meena, hod, hr, asha]) {
      const seen = await classes(who);
      assert.equal(seen.status, 200, seen.error?.message);
      assert.deepEqual(
        seen.data.map(({ id }: { id: string }) => id).sort(),
        [entries.ashaMon, entries.ashaTue].sort(),
      );
    }
    assert.equal((await classes(ravi)).status, 404);
  });

  test('exam duty skips people on On Duty as well as on leave', async () => {
    await saveDuty(ravi, 77, 'APPROVED');
    await saveLeave(meena, 77, 'PENDING');
    const away = await createExamDutyRepository(t.prisma).findFacultyOnLeave(
      at(77),
    );
    assert.ok(away.has(ravi.id) && away.has(meena.id));
    assert.ok(!away.has(asha.id));
  });

  test('HR attendance entry: unknown employee is 404, and stored times count', async () => {
    const record = (body: Record<string, unknown>) =>
      t.request('POST', '/attendance/record', hr.token, body);
    const date = '2026-12-01';
    const unknown = await record({
      employeeId: '550e8400-e29b-41d4-a716-446655440000',
      date,
    });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.error?.message, 'Employee not found.');
    const employeeId = asha.id;
    const saved = await record({
      employeeId,
      date,
      checkIn: '2026-12-01T06:00:00Z',
    });
    assert.equal(saved.status, 201, saved.error?.message);
    const reversed = await record({
      employeeId,
      date,
      checkOut: '2026-12-01T04:00:00Z',
    });
    assert.equal(reversed.status, 400);
    const kept = await t.prisma.attendance.findFirstOrThrow({
      where: { employeeId },
    });
    assert.equal(kept.checkOut, null);
  });

  test('departments say when the head’s login has no HOD access', async () => {
    const name = async (head: Person) => {
      const saved = await t.request(
        'PATCH',
        `/departments/${dept}`,
        principal.token,
        { hodEmployeeId: head.id },
      );
      assert.equal(saved.status, 200, saved.error?.message);
      return saved.data.hod.hasHodAccess as boolean;
    };
    assert.equal(await name(asha), false);
    assert.equal(await name(hod), true);
    await t.prisma.department.update({
      where: { id: dept },
      data: { hodEmployeeId: null },
    });
  });

  test('a debit cannot pass the days left, and the year must have policies', async () => {
    const adjust = (body: Record<string, unknown>) =>
      t.request('POST', '/leave-adjustments', hr.token, {
        employeeId: ravi.id,
        leaveCode: 'CL',
        policyYear: '2047',
        adjustmentType: 'DEBIT',
        days: 5,
        reason: 'Correction of register',
        ...body,
      });
    assert.match(
      (await adjust({ policyYear: '20266' })).error!.message,
      /year/,
    );
    const none = await adjust({});
    assert.equal(none.status, 400);
    assert.match(none.error!.message, /no leave policies for 2047/);
    const saved = await t.request('POST', '/leave-policies', hr.token, {
      code: 'CL',
      name: 'Casual Leave',
      policyYear: '2047',
      employeeCategory: 'TEACHING',
      annualEntitlement: 12,
      effectiveFrom: '2047-01-01',
    });
    assert.equal(saved.status, 201, saved.error?.message);
    try {
      const over = await adjust({ days: 100 });
      assert.equal(over.error?.message, 'Only 12 days of CL are left in 2047.');
      assert.equal((await adjust({ days: 12 })).status, 201);
      assert.equal((await adjust({ days: 1 })).status, 400);
    } finally {
      await t.prisma.leaveBalanceAdjustment.deleteMany({
        where: { employeeId: ravi.id },
      });
      await t.prisma.leavePolicy.deleteMany({ where: { policyYear: '2047' } });
    }
  });
});
