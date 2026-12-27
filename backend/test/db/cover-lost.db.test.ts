// A substitute who is later away no longer covers the class, and a class with
// cover or an approved swap ahead cannot be moved or deleted.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import { startTestApp } from './helpers.js';

const DAY_MS = 86_400_000;
const today = campusDay();
/** The Monday `week` weeks after this week's. */
const monday = (week: number) =>
  new Date(
    today.getTime() + (week * 7 - ((today.getUTCDay() + 6) % 7)) * DAY_MS,
  );
const iso = (date: Date) => date.toISOString().slice(0, 10);

describe('cover that is lost (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let hod: Person, eceHod: Person, asha: Person, bala: Person, chitra: Person;
  let principal: Person;
  let cse: number, ece: number, typeId: number, subjectId: number;
  let roomId: number, otherRoomId: number;
  let entryId: string;
  let week = 1;

  const leaveOf = (
    who: Person,
    departmentId: number,
    date: Date,
    extra: { status?: 'PENDING' | 'APPROVED'; halfDay?: 'FIRST' | 'SECOND' },
  ) =>
    t.prisma.leaveRequest.create({
      data: {
        employeeId: who.id,
        departmentId,
        leaveTypeId: typeId,
        startDate: date,
        endDate: date,
        days: extra.halfDay ? 0.5 : 1,
        halfDay: extra.halfDay ?? null,
        reason: 'Test',
        status: extra.status ?? 'APPROVED',
        approverRoles: ['HOD'],
        pendingRole: extra.status === 'PENDING' ? 'HOD' : null,
      },
    });

  /** Asha's leave on a fresh Monday, with her period 2 class to cover. */
  async function coveredClass(substitute: Person) {
    week += 1;
    const date = monday(week);
    const leave = await leaveOf(asha, cse, date, {});
    const assign = (substituteId: string | null, note?: string) =>
      t.request('POST', '/substitution/assignments', hod.token, {
        leaveRequestId: leave.id,
        timetableEntryId: entryId,
        date: iso(date),
        substituteId,
        note,
      });
    const saved = await assign(substitute.id);
    assert.equal(saved.status, 201, saved.error?.message);
    const shown = async () => {
      const one = await t.request(
        'GET',
        `/substitution/leave/${leave.id}`,
        hod.token,
      );
      const list = await t.request('GET', '/substitution/leave', hod.token);
      const row = list.data.find(
        (item: { leave: { id: string } }) => item.leave.id === leave.id,
      );
      return {
        covered: row.covered as number,
        by: one.data.classes[0].coverage?.substitute?.id ?? null,
        id: one.data.classes[0].coverage?.id ?? null,
      };
    };
    return { date, assign, shown, coverId: saved.data.id as string };
  }

  const duties = async (who: Person, date: Date) =>
    (await t.request('GET', '/substitution/mine', who.token)).data.filter(
      (row: { date: string }) => row.date === iso(date),
    ).length;
  const alerts = async (who: Person, kind: string) =>
    (await t.request('GET', '/notifications', who.token)).data.filter(
      (row: { kind: string }) => row.kind === kind,
    );

  before(async () => {
    t = await startTestApp();
    cse = await t.department('CSE');
    ece = await t.department('ECE');
    const person = (
      key: string,
      role: 'HOD' | 'Faculty' | 'Principal',
      department: 'CSE' | 'ECE',
    ) =>
      t.person({
        key: `cl${key}`,
        role,
        code: `CL-${key.toUpperCase()}`,
        department,
      });
    hod = await person('hod', 'HOD', 'CSE');
    eceHod = await person('ecehod', 'HOD', 'ECE');
    principal = await person('principal', 'Principal', 'CSE');
    asha = await person('asha', 'Faculty', 'CSE');
    bala = await person('bala', 'Faculty', 'ECE');
    chitra = await person('chitra', 'Faculty', 'CSE');
    typeId = (
      await t.prisma.leaveType.create({
        data: { code: 'CLL', name: 'CL Leave', yearlyQuota: null },
      })
    ).id;
    subjectId = (
      await t.prisma.subject.create({
        data: {
          code: 'CL501',
          name: 'CL501',
          departmentId: cse,
          semester: 5,
          kind: 'THEORY',
        },
      })
    ).id;
    const room = async (name: string) =>
      (await t.prisma.room.create({ data: { name, kind: 'CLASSROOM' } })).id;
    roomId = await room('CL Room');
    otherRoomId = await room('CL Room 2');
    entryId = (await teach(asha, 'MON', 2)).id;
  });
  // The files share one database, and others count every person and class.
  after(async () => {
    try {
      const people = {
        in: (
          await t.prisma.employee.findMany({
            where: { employeeCode: { startsWith: 'CL-' } },
            select: { id: true },
          })
        ).map(({ id }) => id),
      };
      await t.prisma.classSwapRequest.deleteMany({
        where: { requesterEmployeeId: people },
      });
      await t.prisma.substitution.deleteMany({
        where: { leaveRequest: { employeeId: people } },
      });
      await t.prisma.leaveRequest.deleteMany({ where: { employeeId: people } });
      await t.prisma.leaveType.deleteMany({ where: { id: typeId } });
      await t.prisma.onDutyRequest.deleteMany({
        where: { employeeId: people },
      });
      await t.prisma.timetableEntry.deleteMany({
        where: { facultyId: people },
      });
      await t.prisma.subject.deleteMany({ where: { id: subjectId } });
      await t.prisma.room.deleteMany({
        where: { id: { in: [roomId, otherRoomId] } },
      });
      await t.prisma.examDuty.deleteMany({ where: { facultyId: people } });
      await t.prisma.attendance.deleteMany({ where: { employeeId: people } });
      await t.prisma.user.deleteMany({ where: { employeeId: people } });
      await t.prisma.employee.deleteMany({ where: { id: people } });
    } finally {
      await t.stop();
    }
  });

  const onDutyOf = (who: Person, date: Date) =>
    t.prisma.onDutyRequest.create({
      data: {
        employeeId: who.id,
        title: 'Valuation',
        description: 'Test',
        venue: 'VTU',
        startDate: date,
        endDate: date,
        totalDays: 1,
      },
    });

  const teach = (
    who: Person,
    day: 'MON' | 'TUE' | 'WED' | 'THU',
    period: number,
  ) =>
    t.prisma.timetableEntry.create({
      data: {
        departmentId: cse,
        semester: 5,
        section: 'A',
        subjectId,
        facultyId: who.id,
        roomId,
        day,
        startPeriod: period,
        endPeriod: period,
      },
    });

  test('someone with a swapped exam duty cannot cover a class that day', async () => {
    const { date, assign, coverId } = await coveredClass(chitra);
    await t.request(
      'DELETE',
      `/substitution/assignments/${coverId}`,
      hod.token,
    );
    const session = await t.prisma.examSession.create({
      data: {
        name: 'CL exam',
        academicYear: '2026-27',
        startDate: date,
        endDate: date,
      },
    });
    await t.prisma.examDuty.create({
      data: {
        sessionId: session.id,
        date,
        facultyId: chitra.id,
        status: 'SWAPPED',
      },
    });
    const refused = await assign(chitra.id);
    assert.equal(refused.status, 400);
    assert.equal(refused.error?.message, 'Assigned to Exam Duty on this date.');
  });

  test('approving leave for a substitute uncovers the class and tells its HOD', async () => {
    const { date, assign, shown, coverId } = await coveredClass(bala);
    assert.deepEqual(await shown(), {
      covered: 1,
      by: bala.id,
      id: coverId,
    });
    const leave = await leaveOf(bala, ece, date, { status: 'PENDING' });
    const decided = await t.request(
      'PATCH',
      `/leave/requests/${leave.id}/approve`,
      eceHod.token,
      {},
    );
    assert.equal(decided.status, 200, decided.error?.message);
    assert.equal(decided.data.status, 'APPROVED');

    assert.deepEqual(await shown(), { covered: 0, by: null, id: null });
    assert.equal(await duties(bala, date), 0);
    const told = await alerts(hod, 'substitution.cover_lost');
    assert.equal(told.length, 1);
    assert.equal(told[0].title, '1 class needs a new substitute');
    assert.match(told[0].body, /^clbala Test is on leave/);
    assert.ok(told[0].body.includes(`CSE 5A · ${iso(date)} · period 2`));
    assert.equal(
      (await alerts(eceHod, 'substitution.cover_lost')).length,
      0,
      'the class is not theirs',
    );

    // Someone else takes it, and that can be undone as usual.
    assert.equal((await assign(bala.id)).status, 400);
    const again = await assign(chitra.id);
    assert.equal(again.status, 201, again.error?.message);
    assert.deepEqual(await shown(), {
      covered: 1,
      by: chitra.id,
      id: again.data.id,
    });
    assert.equal((await alerts(bala, 'substitution.removed')).length, 1);
    assert.equal(
      await t.prisma.auditLog.count({
        where: { action: 'substitution.remove', resourceId: coverId },
      }),
      1,
    );
    assert.equal(
      (await assign(null, 'Self study')).status,
      409,
      'cover that stands is not replaced',
    );
    const undo = `/substitution/assignments/${again.data.id}`;
    assert.equal((await t.request('DELETE', undo, hod.token)).status, 204);
    assert.equal((await shown()).covered, 0);
  });

  test('half a day away loses only the classes in that half', async () => {
    const { date, assign, shown } = await coveredClass(bala);
    const before = (await alerts(hod, 'substitution.cover_lost')).length;
    const halfLeave = async (halfDay: 'FIRST' | 'SECOND') => {
      const { id } = await leaveOf(bala, ece, date, {
        status: 'PENDING',
        halfDay,
      });
      const path = `/leave/requests/${id}/approve`;
      const done = await t.request('PATCH', path, eceHod.token, {});
      assert.equal(done.status, 200, done.error?.message);
    };
    await halfLeave('SECOND');
    assert.equal((await shown()).covered, 1, 'period 2 is in the morning');
    assert.equal(await duties(bala, date), 1);
    assert.equal((await alerts(hod, 'substitution.cover_lost')).length, before);
    await halfLeave('FIRST');
    assert.equal((await shown()).covered, 0);
    assert.equal(
      (await alerts(hod, 'substitution.cover_lost')).length,
      before + 1,
    );
    assert.equal((await assign(null, 'Self study')).status, 201);
    assert.equal((await shown()).covered, 1);
  });

  test('approved On-Duty also uncovers the class; a waiting one does not', async () => {
    const { date, shown } = await coveredClass(bala);
    const duty = await onDutyOf(bala, date);
    assert.equal((await shown()).covered, 1);
    await t.prisma.onDutyRequest.update({
      where: { id: duty.id },
      data: { status: 'APPROVED' },
    });
    assert.equal((await shown()).covered, 0);
  });

  test('an HOD cannot move or delete a class with cover ahead', async () => {
    const own = await teach(asha, 'TUE', 4);
    const cover = async (date: Date) => {
      const leave = await leaveOf(asha, cse, date, {});
      const user = await t.prisma.user.findFirstOrThrow({
        where: { employeeId: hod.id },
      });
      return t.prisma.substitution.create({
        data: {
          leaveRequestId: leave.id,
          timetableEntryId: own.id,
          date,
          kind: 'SUBSTITUTE',
          substituteId: chitra.id,
          assignedByUserId: user.id,
        },
      });
    };
    const path = `/timetable/entries/${own.id}`;
    const edit = (overrides: Record<string, unknown>) =>
      t.request('PATCH', path, hod.token, {
        departmentId: cse,
        semester: 5,
        section: 'A',
        subjectId,
        facultyId: asha.id,
        roomId,
        day: 'TUE',
        startPeriod: 4,
        endPeriod: 4,
        ...overrides,
      });
    const tuesday = (at: number) => new Date(monday(at).getTime() + DAY_MS);

    await cover(tuesday(-2));
    assert.equal((await edit({ startPeriod: 3 })).status, 200, 'past cover');
    assert.equal((await edit({})).status, 200);

    const ahead = await cover(tuesday(week + 1));
    const message = `This class has cover arranged on ${iso(ahead.date)}. Undo that cover on the Substitution page first.`;
    for (const change of [
      { day: 'WED' },
      { startPeriod: 3 },
      { endPeriod: 5 },
      { facultyId: chitra.id },
    ]) {
      const { status, error } = await edit(change);
      assert.equal(status, 409, JSON.stringify(change));
      assert.equal(error?.code, 'CLASS_HAS_COVER');
      assert.equal(error?.message, message);
    }
    const refused = await t.request('DELETE', path, hod.token);
    assert.deepEqual([refused.status, refused.error?.message], [409, message]);
    assert.equal((await edit({ roomId: otherRoomId })).status, 200);
    assert.equal((await edit({ section: 'B' })).status, 200);

    // Cover that no longer stands is not shown, so it cannot be in the way.
    await leaveOf(chitra, cse, ahead.date, {});
    assert.equal((await edit({ day: 'WED' })).status, 200);
    assert.equal((await edit({})).status, 200);
    await t.prisma.substitution.delete({ where: { id: ahead.id } });

    const theirs = await teach(chitra, 'TUE', 6);
    const swap = await t.prisma.classSwapRequest.create({
      data: {
        departmentId: cse,
        requesterEmployeeId: asha.id,
        peerEmployeeId: chitra.id,
        requesterEntryId: own.id,
        peerEntryId: theirs.id,
        requesterDate: tuesday(-1),
        peerDate: tuesday(week + 3),
        reason: 'Conference',
        status: 'APPROVED',
      },
    });
    // Its own day is over, but deleting it would delete the other class's swap.
    assert.equal((await edit({ startPeriod: 3 })).status, 200);
    assert.equal((await edit({})).status, 200);
    const inSwap = await t.request('DELETE', path, hod.token);
    assert.deepEqual(
      [inSwap.status, inSwap.error?.message],
      [
        409,
        `This class is in an approved swap until ${iso(tuesday(week + 3))}. An approved swap cannot be undone, so change the class after that date.`,
      ],
    );
    await t.prisma.classSwapRequest.update({
      where: { id: swap.id },
      data: { requesterDate: tuesday(week + 2) },
    });
    assert.equal((await edit({ day: 'WED' })).status, 409);
    await t.prisma.classSwapRequest.delete({ where: { id: swap.id } });
    assert.equal((await t.request('DELETE', path, hod.token)).status, 204);
  });

  test('approving On-Duty for a substitute tells the HOD of the class', async () => {
    const { date, shown } = await coveredClass(bala);
    const before = (await alerts(hod, 'substitution.cover_lost')).length;
    const duty = await onDutyOf(bala, date);
    const approved = await t.request(
      'POST',
      `/on-duty/${duty.id}/review`,
      principal.token,
      { decision: 'APPROVE' },
    );
    assert.equal(approved.status, 200, approved.error?.message);
    assert.equal((await shown()).covered, 0);
    const told = await alerts(hod, 'substitution.cover_lost');
    assert.equal(told.length, before + 1);
    const alert = told.find((row: { body: string }) =>
      row.body.includes(iso(date)),
    );
    assert.equal(alert.title, '1 class needs a new substitute');
    assert.equal(
      alert.body,
      `clbala Test is on official duty and cannot cover this class: CSE 5A · ${iso(date)} · period 2.`,
    );
    assert.equal((await alerts(eceHod, 'substitution.cover_lost')).length, 0);
  });

  test('lost cover counts in no hours, fairness total or report', async () => {
    const { date } = await coveredClass(bala);
    // The same week, so that week's hours tell whether the cover counts.
    const wednesday = new Date(date.getTime() + 2 * DAY_MS);
    const other = await teach(asha, 'WED', 2);
    const leave = await leaveOf(asha, cse, wednesday, {});
    const figures = async () => {
      const candidates = await t.request(
        'GET',
        `/substitution/leave/${leave.id}/candidates?entryId=${other.id}&date=${iso(wednesday)}`,
        hod.token,
      );
      assert.equal(candidates.status, 200, candidates.error?.message);
      const fairness = await t.request(
        'GET',
        `/substitution/fairness?departmentId=${ece}`,
        principal.token,
      );
      const report = await t.request(
        'GET',
        `/reports/continuity?from=${iso(date)}&to=${iso(date)}&departmentId=${cse}`,
        principal.token,
      );
      assert.equal(report.status, 200, report.error?.message);
      const { status, kind, substituteFaculty } = report.data.records[0];
      return {
        hours: candidates.data.find(
          (row: { faculty: { id: string } }) => row.faculty.id === bala.id,
        ).hoursAfter as number,
        count: fairness.data.records.find(
          (row: { employeeId: string }) => row.employeeId === bala.id,
        ).substitutionCount as number,
        report: [status, kind, substituteFaculty],
      };
    };
    const standing = await figures();
    assert.deepEqual(standing.report, ['COVERED', 'SUBSTITUTE', 'clbala Test']);
    await leaveOf(bala, ece, date, {});
    assert.deepEqual(await figures(), {
      hours: standing.hours - 1,
      count: standing.count - 1,
      report: ['UNCOVERED', 'UNASSIGNED', null],
    });
    await t.prisma.timetableEntry.delete({ where: { id: other.id } });
  });

  test('cover that the Substitution page cannot show does not lock the class', async () => {
    const own = await teach(asha, 'THU', 5);
    const thursday = new Date(monday(week + 1).getTime() + 3 * DAY_MS);
    const leave = await leaveOf(asha, cse, thursday, {});
    const saved = await t.request(
      'POST',
      '/substitution/assignments',
      hod.token,
      {
        leaveRequestId: leave.id,
        timetableEntryId: own.id,
        date: iso(thursday),
        substituteId: chitra.id,
      },
    );
    assert.equal(saved.status, 201, saved.error?.message);
    const listed = async () =>
      (await t.request('GET', `/substitution/leave/${leave.id}`, hod.token))
        .status === 200;
    const move = async (startPeriod: number) =>
      (
        await t.request('PATCH', `/timetable/entries/${own.id}`, hod.token, {
          departmentId: cse,
          semester: 5,
          section: 'A',
          subjectId,
          facultyId: asha.id,
          roomId,
          day: 'THU',
          startPeriod,
          endPeriod: startPeriod,
        })
      ).status;
    assert.equal(await listed(), true);
    assert.equal(await move(6), 409);

    // A holiday of another department leaves it a working day here.
    const year = await t.prisma.academicYear.create({
      data: {
        name: 'CL year',
        startDate: new Date(today.getTime() - 30 * DAY_MS),
        endDate: new Date(today.getTime() + 300 * DAY_MS),
      },
    });
    const holiday = await t.prisma.calendarDay.create({
      data: {
        academicYearId: year.id,
        date: thursday,
        dayType: 'PUBLIC_HOLIDAY',
        isWorkingDay: false,
        departmentId: ece,
      },
    });
    assert.equal(await move(6), 409);
    await t.prisma.calendarDay.update({
      where: { id: holiday.id },
      data: { departmentId: cse },
    });
    assert.equal(await listed(), false);
    assert.equal(await move(6), 200);
    await t.prisma.academicYear.delete({ where: { id: year.id } });
    assert.equal(await move(5), 409, 'a working day again');

    // The class was moved to another weekday before cover locked it.
    const setDay = (day: 'THU' | 'FRI') =>
      t.prisma.timetableEntry.update({ where: { id: own.id }, data: { day } });
    await setDay('FRI');
    assert.equal(await listed(), false);
    assert.equal(await move(5), 200);

    // Swapped to Asha for that day, it is hers to have covered on any weekday.
    await t.prisma.timetableEntry.update({
      where: { id: own.id },
      data: { day: 'FRI', facultyId: chitra.id },
    });
    const theirs = await teach(asha, 'TUE', 7);
    const swap = await t.prisma.classSwapRequest.create({
      data: {
        departmentId: cse,
        requesterEmployeeId: asha.id,
        peerEmployeeId: chitra.id,
        requesterEntryId: theirs.id,
        peerEntryId: own.id,
        requesterDate: new Date(thursday.getTime() - 2 * DAY_MS),
        peerDate: thursday,
        reason: 'Conference',
        status: 'APPROVED',
      },
    });
    assert.equal(await listed(), true);
    const refused = await t.request(
      'DELETE',
      `/timetable/entries/${own.id}`,
      hod.token,
    );
    assert.match(
      refused.error?.message ?? '',
      /^This class has cover arranged on /,
    );
    await t.prisma.classSwapRequest.delete({ where: { id: swap.id } });
    assert.equal(await listed(), false);
    assert.equal(
      (await t.request('DELETE', `/timetable/entries/${own.id}`, hod.token))
        .status,
      204,
    );
  });
});
