// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp } from './helpers.js';

describe('substitution (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let hod: Person, eceHod: Person, asha: Person, ravi: Person;
  let meena: Person, kiran: Person, lata: Person, heavy: Person;
  let priya: Person;
  let leaveId: string;
  const ids: Record<string, string | number> = {};

  // The recipient endpoint only lists upcoming assignments. Keep the fixture on a future Monday.
  const monday = new Date();
  monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7));
  const DATE = monday.toISOString().slice(0, 10);
  type Candidate = {
    faculty: { id: string; name: string };
    score: number;
    points: Record<string, number>;
    eligible: boolean;
  };

  before(async () => {
    t = await startTestApp();
    const cse = await t.department('CSE');
    const ece = await t.department('ECE');
    const staff = (key: string, code: string, department = 'CSE') =>
      t.person({ key, role: 'Faculty', code, department });
    hod = await t.person({
      key: 'sbhod',
      role: 'HOD',
      code: 'SB-CSE-001',
      department: 'CSE',
      designation: 'Professor',
    });
    eceHod = await t.person({
      key: 'sbecehod',
      role: 'HOD',
      code: 'SB-ECE-001',
      department: 'ECE',
      designation: 'Professor',
    });
    asha = await staff('sbasha', 'SB-CSE-021');
    ravi = await staff('sbravi', 'SB-CSE-022');
    meena = await staff('sbmeena', 'SB-CSE-023');
    kiran = await staff('sbkiran', 'SB-CSE-024');
    lata = await staff('sblata', 'SB-CSE-025');
    heavy = await staff('sbheavy', 'SB-CSE-026');
    priya = await staff('sbpriya', 'SB-ECE-021', 'ECE');

    const subject = async (code: string, kind: 'THEORY' | 'LAB') =>
      (
        await t.prisma.subject.create({
          data: { code, name: code, departmentId: cse, semester: 7, kind },
        })
      ).id;
    const theory = await subject('SB501', 'THEORY');
    const lab = await subject('SBL504', 'LAB');
    const other = await subject('SB502', 'THEORY');
    const room = (
      await t.prisma.room.create({ data: { name: 'SB Room', kind: 'LAB' } })
    ).id;
    const teach = (
      who: Person,
      subjectId: number,
      day: 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI',
      startPeriod: number,
      endPeriod: number,
      section = 'A',
      departmentId = cse,
    ) =>
      t.prisma.timetableEntry.create({
        data: {
          departmentId,
          semester: 7,
          section,
          subjectId,
          facultyId: who.id,
          roomId: room,
          day,
          startPeriod,
          endPeriod,
        },
      });
    ids.theoryEntry = (await teach(asha, theory, 'MON', 2, 2)).id;
    ids.labEntry = (await teach(asha, lab, 'MON', 5, 7)).id;
    await teach(asha, theory, 'TUE', 2, 2); // not on the leave day
    await teach(ravi, theory, 'WED', 2, 2, 'B'); // teaches the subject
    await teach(meena, other, 'THU', 1, 1, 'B'); // another theory subject
    await teach(meena, other, 'MON', 3, 3, 'C'); // back to back with period 2
    await teach(kiran, other, 'MON', 2, 2, 'D'); // busy in the slot
    await teach(lata, theory, 'WED', 3, 3, 'C');
    for (const day of ['WED', 'THU'] as const) {
      await teach(heavy, other, day, 1, 7, 'E');
    }
    await teach(heavy, other, 'FRI', 1, 4, 'E'); // 18 hours already

    const type = await t.prisma.leaveType.create({
      data: { code: 'SBL', name: 'SB Leave', yearlyQuota: null },
    });
    const approved = (who: Person, start: string, end: string) =>
      t.prisma.leaveRequest.create({
        data: {
          employeeId: who.id,
          departmentId: cse,
          leaveTypeId: type.id,
          startDate: new Date(`${start}T00:00:00Z`),
          endDate: new Date(`${end}T00:00:00Z`),
          days: 1,
          reason: 'Test',
          status: 'APPROVED',
          approverRoles: ['HOD', 'HR Admin'],
          pendingRole: null,
        },
      });
    leaveId = (await approved(asha, DATE, DATE)).id;
    await approved(lata, DATE, DATE);
    void ece;
  });
  after(() => t.stop());

  test('nothing in the list tells one type of leave from another', async () => {
    const paths = [
      '/substitution/leave?from=2034-07-01',
      '/substitution/leave/',
    ];
    const seen: Record<string, unknown>[] = [];
    // Casual leave counts 11 working days here, parental leave all 13.
    for (const [code, days] of [
      ['CL', 11],
      ['SPL_ML', 11],
      ['MATERNITY', 13],
      ['PATERNITY', 13],
    ] as const) {
      const type = await t.prisma.leaveType.findUniqueOrThrow({
        where: { code },
      });
      const leave = await t.prisma.leaveRequest.create({
        data: {
          employeeId: asha.id,
          departmentId: await t.department('CSE'),
          leaveTypeId: type.id,
          startDate: new Date('2034-07-03Z'),
          endDate: new Date('2034-07-15Z'),
          days,
          reason: 'Test',
          status: 'APPROVED',
          approverRoles: ['HOD', 'HR Admin'],
        },
      });
      try {
        const list = await t.request('GET', paths[0]!, hod.token);
        const one = await t.request('GET', paths[1]! + leave.id, hod.token);
        for (const shown of [
          list.data.find(
            (row: { leave: { id: string } }) => row.leave.id === leave.id,
          ).leave,
          one.data.leave,
        ]) {
          assert.deepEqual(
            [shown.leaveType.code, shown.leaveType.name, shown.startDate],
            ['LEAVE', 'Leave', '2034-07-03'],
          );
          // The real number would give the type away through /leave/types.
          // The mobile app needs a positive one.
          const known = await t.prisma.leaveType.count({
            where: { id: shown.leaveType.id },
          });
          assert.ok(known === 0 && shown.leaveType.id > 0);
          seen.push({ ...shown, id: null });
        }
      } finally {
        await t.prisma.leaveRequest.delete({ where: { id: leave.id } });
      }
    }
    assert.equal(seen.length, 8);
    for (const shown of seen) assert.deepEqual(shown, seen[0]);
  });

  test('HODs see approved leave that touches their department’s classes', async () => {
    const list = await t.request(
      'GET',
      `/substitution/leave?from=${DATE}`,
      hod.token,
    );
    const ashaLeave = list.data.find(
      (row: { leave: { id: string } }) => row.leave.id === leaveId,
    );
    assert.deepEqual([ashaLeave.classes, ashaLeave.covered], [2, 0]);
    const ece = await t.request(
      'GET',
      `/substitution/leave?from=${DATE}`,
      eceHod.token,
    );
    assert.ok(
      !ece.data.some(
        (row: { leave: { id: string } }) => row.leave.id === leaveId,
      ),
    );
    assert.deepEqual(
      (await t.request('GET', '/substitution/leave', asha.token)).data,
      [],
    );
    assert.equal(
      (await t.request('GET', `/substitution/leave/${leaveId}`, eceHod.token))
        .status,
      404,
    );
    const detail = await t.request(
      'GET',
      `/substitution/leave/${leaveId}`,
      hod.token,
    );
    assert.deepEqual(
      detail.data.classes.map(
        (c: {
          date: string;
          hours: number;
          entry: { subject: { code: string } };
        }) => [c.date, c.entry.subject.code, c.hours],
      ),
      [
        [DATE, 'SB501', 1],
        [DATE, 'SBL504', 3],
      ],
    );
  });

  test('candidates are free, not on leave, ranked by the rubric', async () => {
    const { data } = await t.request(
      'GET',
      `/substitution/leave/${leaveId}/candidates?entryId=${ids.theoryEntry}&date=${DATE}`,
      hod.token,
    );
    const names = data.map((c: Candidate) => c.faculty.id);
    const eligibleNames = data
      .filter((c: Candidate) => c.eligible)
      .map((c: Candidate) => c.faculty.id);
    assert.ok(!names.includes(asha.id), 'not the absent faculty');
    assert.ok(!eligibleNames.includes(kiran.id), 'busy in the slot');
    assert.ok(!eligibleNames.includes(lata.id), 'on leave that day');
    assert.equal(
      data.find((c: Candidate) => c.faculty.id === kiran.id)?.eligible,
      false,
    );
    assert.equal(
      data.find((c: Candidate) => c.faculty.id === lata.id)?.eligible,
      false,
    );
    assert.equal(data[0].faculty.id, ravi.id, 'teaches the subject: first');
    assert.equal(data[0].points.subject, 35);
    const meenaRow = data.find((c: Candidate) => c.faculty.id === meena.id);
    assert.deepEqual(
      [meenaRow.points.subject, meenaRow.points.availability],
      [15, 12],
      'same kind of subject; back to back',
    );
    const priyaRow = data.find((c: Candidate) => c.faculty.id === priya.id);
    assert.equal(priyaRow.points.department, 5);
    const heavyRow = data.find((c: Candidate) => c.faculty.id === heavy.id);
    assert.ok(heavyRow);
    assert.equal(heavyRow.eligible, false, 'would pass 18 hours');
  });

  test('the HOD assigns a substitute or records no substitute needed', async () => {
    const assign = (who: Person, body: Record<string, unknown>) =>
      t.request('POST', '/substitution/assignments', who.token, {
        leaveRequestId: leaveId,
        timetableEntryId: ids.theoryEntry,
        date: DATE,
        ...body,
      });
    assert.equal((await assign(eceHod, { substituteId: ravi.id })).status, 404);
    const overloaded = await assign(hod, { substituteId: heavy.id });
    assert.equal(overloaded.status, 400);
    assert.match(overloaded.error!.message, /over the 18-hour maximum/);
    const done = await assign(hod, { substituteId: ravi.id });
    assert.equal(done.status, 201);
    assert.equal(done.data.substitute.id, ravi.id);
    assert.equal(
      (await assign(hod, { substituteId: meena.id })).status,
      409,
      'already covered',
    );
    assert.ok(
      await t.prisma.auditLog.findFirst({
        where: { action: 'substitution.assign', resourceId: done.data.id },
      }),
    );

    // Two HODs choosing Ravi at once: the second save looks again.
    const { createSubstitutionRepository } =
      await import('../../src/modules/substitution/substitution.repository.js');
    const user = await t.prisma.user.findFirstOrThrow({
      where: { employeeId: hod.id },
    });
    const clashing = await t.prisma.timetableEntry.findFirstOrThrow({
      where: { facultyId: kiran.id },
    });
    await assert.rejects(
      createSubstitutionRepository(t.prisma).create(
        {
          leaveRequestId: leaveId,
          timetableEntryId: clashing.id,
          date: monday,
          kind: 'SUBSTITUTE',
          substituteId: ravi.id,
          assignedByUserId: user.id,
        },
        clashing,
        clashing.facultyId,
        { actorUserId: user.id, action: 'substitution.assign' },
      ),
      { status: 400, code: 'NOT_AVAILABLE' },
    );

    const lab = { timetableEntryId: ids.labEntry, substituteId: null };
    assert.equal((await assign(hod, lab)).status, 400, 'needs a note');
    const selfStudy = await assign(hod, {
      ...lab,
      note: 'Supervised lab work with the lab instructor.',
    });
    assert.equal(selfStudy.data.kind, 'NOT_NEEDED');

    const list = await t.request(
      'GET',
      `/substitution/leave?from=${DATE}`,
      hod.token,
    );
    const row = list.data.find(
      (r: { leave: { id: string } }) => r.leave.id === leaveId,
    );
    assert.equal(row.covered, 2);
  });

  test('substitutes see their classes; the HOD can undo an assignment', async () => {
    const mine = await t.request('GET', '/substitution/mine', ravi.token);
    assert.equal(mine.data.length, 1);
    assert.equal(mine.data[0].coveringFor.id, asha.id);
    assert.equal(mine.data[0].entry.subject.code, 'SB501');

    assert.equal(
      (
        await t.request(
          'DELETE',
          `/substitution/assignments/${mine.data[0].id}`,
          eceHod.token,
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await t.request(
          'DELETE',
          `/substitution/assignments/${mine.data[0].id}`,
          hod.token,
        )
      ).status,
      204,
    );
    assert.equal(
      (await t.request('GET', '/substitution/mine', ravi.token)).data.length,
      0,
    );
    const [note] = (await t.request('GET', '/notifications', ravi.token)).data;
    assert.equal(note.kind, 'substitution.removed');
    assert.ok(note.body.includes(DATE));
  });

  test('a long leave skips Sundays and the holidays that apply to the teacher', async () => {
    // 2034-06-05 is a Monday.
    const year = await t.prisma.academicYear.create({
      data: {
        name: 'SB 2034',
        startDate: new Date('2034-06-01Z'),
        endDate: new Date('2035-05-31Z'),
      },
    });
    const entry = (
      date: string,
      dayType: 'PUBLIC_HOLIDAY' | 'WORKING_DAY' | 'SPECIAL_WORKING_DAY',
      departmentId: number | null = null,
      appliesToEmployeeType: 'ALL' | 'NON_TEACHING' = 'ALL',
    ) =>
      t.prisma.calendarDay.create({
        data: {
          date: new Date(`${date}T00:00:00Z`),
          academicYearId: year.id,
          dayType,
          isWorkingDay: dayType !== 'PUBLIC_HOLIDAY',
          departmentId,
          appliesToEmployeeType,
        },
      });
    const cse = await t.department('CSE');
    await entry('2034-06-05', 'PUBLIC_HOLIDAY');
    // The department's own entry decides over the college-wide one, as it does
    // for leave and attendance.
    await entry('2034-06-06', 'PUBLIC_HOLIDAY', cse);
    await entry('2034-06-06', 'WORKING_DAY');
    await entry('2034-06-11', 'SPECIAL_WORKING_DAY'); // a Sunday
    // Classes run on days off that are only for others.
    await entry('2034-06-12', 'PUBLIC_HOLIDAY', null, 'NON_TEACHING');
    await entry('2034-06-13', 'PUBLIC_HOLIDAY', await t.department('ECE'));
    const type = await t.prisma.leaveType.findUniqueOrThrow({
      where: { code: 'SBL' },
    });
    const leave = await t.prisma.leaveRequest.create({
      data: {
        employeeId: asha.id,
        departmentId: cse,
        leaveTypeId: type.id,
        startDate: new Date('2034-06-05Z'),
        endDate: new Date('2034-06-20Z'),
        days: 13,
        reason: 'Test',
        status: 'APPROVED',
        approverRoles: ['HOD', 'HR Admin'],
      },
    });
    try {
      const detail = await t.request(
        'GET',
        `/substitution/leave/${leave.id}`,
        hod.token,
      );
      // Asha teaches twice on Mondays and once on Tuesdays.
      assert.deepEqual(
        detail.data.classes.map((c: { date: string }) => c.date),
        [
          '2034-06-12',
          '2034-06-12',
          '2034-06-13',
          '2034-06-19',
          '2034-06-19',
          '2034-06-20',
        ],
      );
    } finally {
      await t.prisma.leaveRequest.delete({ where: { id: leave.id } });
      await t.prisma.academicYear.delete({ where: { id: year.id } });
    }
  });
});
