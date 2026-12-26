// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createExamDutyRepository } from '../../src/modules/exam-duty/exam-duty.repository.js';
import { createWorkAssignmentRepository } from '../../src/modules/work-assignments/work-assignments.repository.js';
import { startTestApp } from './helpers.js';

describe('approvals, helpdesk and settings (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let admin: Person, hr: Person, asha: Person, ravi: Person;
  const userOf = async (person: Person) =>
    (
      await t.prisma.user.findFirstOrThrow({
        where: { employeeId: person.id },
      })
    ).id;

  before(async () => {
    t = await startTestApp();
    const person = (
      key: string,
      role: 'Super Admin' | 'HR Admin' | 'Faculty',
      code: string,
      department = 'ADMIN',
    ) => t.person({ key, role, code, department });
    admin = await person('wfadmin', 'Super Admin', 'WF-ADM-001');
    hr = await person('wfhr', 'HR Admin', 'WF-ADM-002');
    asha = await person('wfasha', 'Faculty', 'WF-ME-001', 'ME');
    ravi = await person('wfravi', 'Faculty', 'WF-ME-002', 'ME');
  });
  after(async () => {
    const mine = { employeeCode: { startsWith: 'WF-' } };
    await t.prisma.helpdeskTicket.deleteMany({
      where: { createdBy: { employee: mine } },
    });
    await t.prisma.workAssignment.deleteMany({ where: { assignedTo: mine } });
    await t.prisma.examSession.deleteMany({ where: { name: 'WF exams' } });
    await t.prisma.employee.updateMany({
      where: mine,
      data: { status: 'ARCHIVED' },
    });
    await t.stop();
  });

  test('only the first of two work reviews is saved', async () => {
    const repo = createWorkAssignmentRepository(t.prisma);
    const reviewer = await userOf(admin);
    const [work] = await repo.createAssignments(
      {
        title: 'Audit file',
        description: 'Prepare the audit file.',
        category: 'NBA_NAAC',
        priority: 'NORMAL',
        assignedById: reviewer,
        dueDate: new Date('2027-01-10Z'),
      },
      [asha.id],
    );
    await repo.updateAssignment(work!.id, 'ASSIGNED', { status: 'SUBMITTED' });
    const review = (status: 'COMPLETED' | 'IN_PROGRESS') =>
      repo.updateAssignment(
        work!.id,
        'SUBMITTED',
        { status },
        { actorUserId: reviewer, action: 'work_assignment.test' },
      );
    assert.equal((await review('COMPLETED'))?.status, 'COMPLETED');
    assert.equal(await review('IN_PROGRESS'), null);
    assert.equal(
      await t.prisma.auditLog.count({ where: { resourceId: work!.id } }),
      1,
    );
  });

  test('exam duties are saved together, and staff can list colleagues', async () => {
    const repo = createExamDutyRepository(t.prisma);
    const session = await t.prisma.examSession.create({
      data: {
        name: 'WF exams',
        academicYear: '2033-34',
        startDate: new Date('2033-11-01Z'),
        endDate: new Date('2033-11-30Z'),
      },
    });
    const room = await t.prisma.room.create({
      data: { name: 'WF Hall', kind: 'CLASSROOM' },
    });
    try {
      const duty = {
        sessionId: session.id,
        date: new Date('2033-11-07Z'),
        sessionTime: 'MORNING' as const,
        reportingTime: '09:00 AM',
        role: 'INVIGILATOR' as const,
        remarks: null,
      };
      assert.equal(await repo.roomsExist([room.id]), true);
      assert.equal(await repo.roomsExist([room.id, 2_000_000_000]), false);
      const saved = await repo.createDuties([
        { ...duty, facultyId: ravi.id, roomId: room.id },
        { ...duty, facultyId: asha.id, roomId: null },
      ]);
      assert.deepEqual(
        saved.map(({ facultyId, room: hall, status }) => [
          facultyId,
          hall?.name,
          status,
        ]),
        [
          [ravi.id, 'WF Hall', 'ASSIGNED'],
          [asha.id, undefined, 'ASSIGNED'],
        ],
      );
    } finally {
      await t.prisma.examDuty.deleteMany({ where: { sessionId: session.id } });
      await t.prisma.room.delete({ where: { id: room.id } });
    }

    const response = await t.request(
      'GET',
      '/exam-duty/swap-colleagues',
      asha.token,
    );
    assert.equal(response.status, 200);
    const people = response.data as { id: string }[];
    assert.ok(!people.some(({ id }) => id === asha.id));
    const colleague = people.find(({ id }) => id === ravi.id);
    assert.deepEqual(Object.keys(colleague!).sort(), [
      'department',
      'employeeCode',
      'id',
      'name',
    ]);
  });

  test('an exam duty swap is decided once', async () => {
    const repo = createExamDutyRepository(t.prisma);
    const actorUserId = await userOf(admin);
    const session = await t.prisma.examSession.create({
      data: {
        name: 'WF exams',
        academicYear: '2026-27',
        startDate: new Date('2027-01-04Z'),
        endDate: new Date('2027-01-08Z'),
      },
    });
    const duty = await t.prisma.examDuty.create({
      data: {
        sessionId: session.id,
        date: new Date('2027-01-04Z'),
        sessionTime: 'MORNING',
        facultyId: asha.id,
        status: 'SWAP_REQUESTED',
        swapWithFacultyId: ravi.id,
        swapStatus: 'PENDING',
      },
    });
    const decide = (isApproval: boolean) =>
      repo.updateSwap(
        duty,
        isApproval
          ? { facultyId: ravi.id, status: 'SWAPPED', swapStatus: 'APPROVED' }
          : { status: 'ASSIGNED', swapStatus: 'REJECTED' },
        { actorUserId, action: 'exam_duty.test' },
      );

    assert.equal((await decide(true))?.facultyId, ravi.id);
    assert.equal(await decide(false), null);
  });

  test('only one of two simultaneous class swap decisions is saved', async () => {
    const me = await t.department('ME');
    const subject = await t.prisma.subject.create({
      data: {
        code: 'WF701',
        name: 'WF subject',
        departmentId: me,
        semester: 7,
        kind: 'THEORY',
      },
    });
    const room = await t.prisma.room.create({
      data: { name: 'WF Room', kind: 'CLASSROOM' },
    });
    const teach = (who: Person, startPeriod: number) =>
      t.prisma.timetableEntry.create({
        data: {
          departmentId: me,
          semester: 7,
          section: 'W',
          subjectId: subject.id,
          facultyId: who.id,
          roomId: room.id,
          day: 'MON',
          startPeriod,
          endPeriod: startPeriod,
        },
      });
    try {
      const swap = await t.prisma.classSwapRequest.create({
        data: {
          departmentId: me,
          requesterEmployeeId: asha.id,
          peerEmployeeId: ravi.id,
          requesterEntryId: (await teach(asha, 1)).id,
          peerEntryId: (await teach(ravi, 2)).id,
          requesterDate: new Date('2027-01-04Z'),
          peerDate: new Date('2027-01-04Z'),
          reason: 'Conference',
          status: 'PENDING_HOD',
        },
      });
      const results = await Promise.all(
        [true, false].map((approve) =>
          t.request(
            'PATCH',
            `/substitution/swaps/${swap.id}/review`,
            admin.token,
            { approve },
          ),
        ),
      );
      assert.deepEqual(
        results.map((result) => result.status).sort(),
        [200, 409],
      );
      assert.equal(
        await t.prisma.auditLog.count({ where: { resourceId: swap.id } }),
        1,
      );
    } finally {
      await t.prisma.classSwapRequest.deleteMany({
        where: { requesterEmployeeId: asha.id },
      });
      await t.prisma.timetableEntry.deleteMany({
        where: { subjectId: subject.id },
      });
      await t.prisma.subject.delete({ where: { id: subject.id } });
      await t.prisma.room.delete({ where: { id: room.id } });
    }
  });

  test('a reply reopens a resolved ticket, and hidden notes are not counted', async () => {
    const ticket = (
      await t.request('POST', '/helpdesk/tickets', asha.token, {
        subject: 'Punch missing on Monday',
        description: 'The morning punch did not show up.',
        category: 'ATTENDANCE',
      })
    ).data;
    const path = `/helpdesk/tickets/${ticket.id}`;
    const comment = (who: Person, body: string, isInternal = false) =>
      t.request('POST', `${path}/comments`, who.token, { body, isInternal });
    await comment(hr, 'Asked the machine vendor.', true);
    const count = async (who: Person) =>
      (await t.request('GET', '/helpdesk/tickets', who.token)).data.find(
        (row: { id: string }) => row.id === ticket.id,
      ).commentCount;
    assert.deepEqual([await count(asha), await count(hr)], [0, 1]);

    await t.request('PATCH', path, hr.token, { status: 'RESOLVED' });
    await comment(hr, 'Tell us if it happens again.');
    const status = async () =>
      (await t.request('GET', path, asha.token)).data.status;
    assert.equal(await status(), 'RESOLVED', 'HR replying changes nothing');
    assert.equal((await comment(asha, 'It is still missing.')).status, 201);
    assert.equal(await status(), 'OPEN');
  });

  test('settings and workload limits are saved together, with both versions', async () => {
    const before = (await t.request('GET', '/settings', admin.token)).data;
    const limits = await t.prisma.workloadThreshold.findMany();
    const row = await t.prisma.institutionConfig.findUnique({
      where: { id: 'default' },
    });
    const next = {
      ...before,
      hrRules: { ...before.hrRules, workloadProfessor: 3 },
    };
    try {
      const saved = await t.request('PATCH', '/settings', admin.token, next);
      assert.equal(saved.status, 200, 'the Workload page allows 3 hours too');
      const entry = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'settings.update' },
        orderBy: { createdAt: 'desc' },
      });
      const after = entry.afterJson as {
        settings: typeof next;
        limits: Record<string, { maxHours: number }>;
      };
      assert.deepEqual(after.settings, next);
      assert.equal(after.limits.Professor!.maxHours, 3);
      assert.ok(entry.beforeJson);
    } finally {
      await t.prisma.workloadThreshold.deleteMany({
        where: {
          designationId: { notIn: limits.map((row) => row.designationId) },
        },
      });
      for (const { designationId, minHours, maxHours } of limits)
        await t.prisma.workloadThreshold.update({
          where: { designationId },
          data: { minHours, maxHours },
        });
      if (row)
        await t.prisma.institutionConfig.update({
          where: { id: 'default' },
          data: { settings: row.settings! },
        });
      else
        await t.prisma.institutionConfig.deleteMany({
          where: { id: 'default' },
        });
    }
  });

  test('audit log dates are campus days', async () => {
    const at = (createdAt: string) =>
      t.prisma.auditLog.create({
        data: {
          action: 'wf.date',
          resource: 'wf_test',
          resourceId: 'wf',
          createdAt: new Date(createdAt),
        },
      });
    // 00:30 on 5 March and 23:30 on 5 March in India, and a minute past.
    const [early, late] = [
      await at('2031-03-04T19:00:00Z'),
      await at('2031-03-05T18:00:00Z'),
    ];
    await at('2031-03-05T18:31:00Z');
    const { data } = await t.request(
      'GET',
      '/audit-logs?resource=wf_test&from=2031-03-05&to=2031-03-05',
      admin.token,
    );
    assert.deepEqual(
      data.map((row: { id: unknown }) => String(row.id)),
      [late.id, early.id].map(String),
    );
  });
});
