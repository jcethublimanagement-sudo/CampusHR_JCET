// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, afterEach, describe, test } from 'node:test';
import { EXIT_SECTIONS } from '../../src/modules/exits/exits.schema.js';
import {
  startExits,
  fromToday,
  NOTE,
  REASON,
  type Person,
} from './exits.fixture.js';

const {
  t,
  superAdmin,
  hr,
  hr2,
  principal,
  hod,
  otherHod,
  add,
  call,
  expect,
  resign,
  record,
  view,
  decide,
  stored,
  edit,
  tick,
  approver,
  inbox,
  approved,
  clearInbox,
  stop,
} = await startExits('EXT');

describe('exits (PostgreSQL)', () => {
  after(stop);
  afterEach(clearInbox);

  describe('starting an exit', () => {
    test('a person resigns and their approvers are told', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      const exit = await view(asha, id);
      assert.partialDeepStrictEqual(exit, {
        type: 'RESIGNATION',
        status: 'PENDING',
        approver: 'HOD_OR_PRINCIPAL',
        noticeDate: fromToday(0),
        lastWorkingDay: fromToday(30),
        reason: REASON,
        raisedByLeaver: true,
        letters: null,
      });
      assert.partialDeepStrictEqual(exit.actions, {
        withdraw: true,
        edit: false,
        decide: false,
        clearSections: [],
      });
      assert.equal((await inbox(hod)).length, 1);
      assert.equal((await inbox(principal)).length, 1);
      assert.equal((await inbox(otherHod)).length, 0);
      assert.equal((await inbox(asha)).length, 0);
      assert.equal((await inbox(hod))[0]!.link, `/exits?exit=${id}`);
    });

    test('the approver is fixed by login, HOD post and type', async () => {
      const raised = async (person: Person) =>
        approver((await expect(resign(person), 201)).data.id);
      assert.equal(await raised(await add('Faculty')), 'HOD_OR_PRINCIPAL');
      assert.equal(
        await raised(await add('Non-Teaching Staff')),
        'HOD_OR_PRINCIPAL',
      );
      assert.equal(await raised(await add('HOD', 'ECE')), 'PRINCIPAL');
      assert.equal(await raised(await add('HR Admin')), 'PRINCIPAL');
      assert.equal(await raised(await add('Principal')), 'SUPER_ADMIN');
      const fired = await expect(
        record(hr, (await add('Faculty')).id, { type: 'TERMINATION' }),
        201,
      );
      assert.equal(await approver(fired.data.id), 'PRINCIPAL');
    });

    test('who may start one', async () => {
      const asha = await add('Faculty');
      await expect(resign(superAdmin), 403);
      for (const person of [asha, hod]) {
        await expect(record(person, asha.id), 403);
      }
      // The Principal may record one and decide it, but never their own.
      await expect(record(principal, principal.id), 403);
      const { id } = (await expect(record(principal, asha.id), 201)).data;
      await expect(decide(principal, id), 204);
      await expect(record(hr, hr.id), 403);
      await expect(record(hr, '00000000-0000-4000-8000-000000000000'), 404);
    });

    test('dates are checked against joining and, for a resignation, notice', async () => {
      const asha = await add('Faculty');
      await expect(resign(asha, fromToday(-1)), 400);
      await expect(resign(asha, '2027-02-30'), 400);
      const dates = { noticeDate: '2020-05-01', lastWorkingDay: '2020-05-31' };
      await expect(record(hr, asha.id, dates), 400);
      const late = { noticeDate: fromToday(5), lastWorkingDay: fromToday(1) };
      await expect(record(hr, asha.id, { ...late, type: 'RESIGNATION' }), 400);
      await expect(record(hr, asha.id, { ...late, type: 'DEATH' }), 201);
    });

    test('one open exit at a time, even when two arrive together', async () => {
      const asha = await add('Faculty');
      const both = await Promise.all([resign(asha), record(hr, asha.id)]);
      assert.deepEqual(both.map(({ status }) => status).sort(), [201, 409]);
      const refused = both.find(({ status }) => status === 409)!;
      assert.equal(refused.error!.code, 'EXIT_OPEN');
      assert.equal(
        await t.prisma.exitRequest.count({ where: { employeeId: asha.id } }),
        1,
      );
    });

    test('notice comes from the appointment letter and shows the shortfall', async () => {
      const asha = await add('Faculty');
      const employee = await t.prisma.employee.findUniqueOrThrow({
        where: { id: asha.id },
      });
      await t.prisma.onboardingCandidate.create({
        data: {
          appointmentRefNo: 'EXT-APPT-1',
          firstName: 'Asha',
          lastName: 'Test',
          email: 'ext.candidate@jcet.test',
          phone: '9845011221',
          departmentId: employee.departmentId,
          designationId: employee.designationId,
          employmentType: 'PERMANENT',
          qualification: 'PhD',
          expectedJoiningDate: employee.joiningDate,
          noticePeriodMonths: 3,
          employeeId: asha.id,
        },
      });
      try {
        const { id } = (await expect(resign(asha, fromToday(10)), 201)).data;
        const { notice, noticePeriodMonths } = await view(hod, id);
        assert.equal(noticePeriodMonths, 3);
        assert.ok(notice.shortByDays > 75 && notice.shortByDays < 85);
      } finally {
        await t.prisma.onboardingCandidate.deleteMany({
          where: { appointmentRefNo: 'EXT-APPT-1' },
        });
      }
    });
  });

  describe('deciding', () => {
    test('the HOD or the Principal decides for faculty, nobody else', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      await expect(decide(asha, id), 403);
      await expect(decide(hr, id), 403);
      await expect(decide(superAdmin, id), 403);
      await expect(decide(otherHod, id), 404);
      await expect(decide(hod, id, 'REJECTED', ''), 400);
      assert.equal((await view(superAdmin, id)).actions.decide, false);
      assert.equal((await view(hod, id)).actions.decide, true);
      await expect(decide(hod, id), 204);
      const second = await decide(principal, id);
      assert.equal(second.status, 409);
      assert.partialDeepStrictEqual(await view(principal, id), {
        status: 'APPROVED',
        decidedBy: 'ext005 Test',
        decisionNote: NOTE,
      });
    });

    test('a termination needs the Principal, the Principal a Super Admin', async () => {
      const asha = await add('Faculty');
      const fired = (
        await expect(record(hr, asha.id, { type: 'TERMINATION' }), 201)
      ).data.id;
      await expect(decide(hod, fired), 403);
      await expect(decide(principal, fired), 204);

      const chief = await add('Principal');
      const own = (await expect(resign(chief), 201)).data.id;
      await expect(decide(chief, own), 403);
      await expect(decide(superAdmin, own), 204);
      const recorded = (
        await expect(record(superAdmin, (await add('Principal')).id), 201)
      ).data.id;
      await expect(decide(superAdmin, recorded), 403);
    });

    test('becoming an HOD later takes the decision away from the HOD', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      const role = await t.prisma.role.findUniqueOrThrow({
        where: { name: 'HOD' },
      });
      await t.prisma.user.updateMany({
        where: { employeeId: asha.id },
        data: { roleId: role.id },
      });
      await expect(decide(hod, id), 403);
      assert.equal((await view(hod, id)).approver, 'PRINCIPAL');
      assert.equal(await approver(id), 'HOD_OR_PRINCIPAL');
      await expect(decide(principal, id), 204);
    });

    test('an approver can’t decide on details they have not seen', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      const seen = (await view(hod, id)).updatedAt;
      await expect(edit(hr, id, { lastWorkingDay: fromToday(3) }), 204);
      const stale = await call(hod, 'POST', `/${id}/decision`, {
        decision: 'APPROVED',
        updatedAt: seen,
      });
      assert.equal(stale.error!.code, 'EXIT_CHANGED');
      assert.equal((await stored(id)).status, 'PENDING');
    });

    test('a rejected exit is closed and the person can resign again', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      await expect(decide(hod, id, 'REJECTED'), 204);
      await expect(edit(hr, id, { noticePeriodMonths: 1 }), 409);
      await expect(resign(asha), 201);
    });
  });

  describe('changing, withdrawing and cancelling', () => {
    test('any real change after approval asks for approval again', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      await expect(decide(hod, id), 204);
      await expect(tick(hod, id, 'DEPARTMENT'), 204);
      await t.prisma.notification.deleteMany({ where: { kind: 'exit' } });

      const before = await stored(id);
      await expect(
        edit(hr, id, {
          lastWorkingDay: fromToday(30),
          noticePeriodMonths: null,
        }),
        204,
      );
      assert.deepEqual(await stored(id), before, 'nothing really changed');
      assert.equal((await inbox(hod)).length, 0);

      await expect(edit(hr, id, { noticeDate: fromToday(-2) }), 204);
      assert.partialDeepStrictEqual(await stored(id), {
        status: 'PENDING',
        decidedById: null,
        decidedAt: null,
        decisionNote: null,
      });
      assert.equal((await inbox(hod)).length, 1, 'approvers are told');
      const titles = async () => (await inbox(asha)).map((note) => note.title);
      const reopened = 'Your exit changed and needs approval again';
      assert.deepEqual(await titles(), [reopened]);
      const after = await view(hr, id);
      assert.equal(after.clearedSections, 1, 'ticks stay');
      await expect(tick(hr, id, 'LIBRARY'), 409);

      await expect(edit(hr, id, { lastWorkingDay: fromToday(20) }), 204);
      assert.deepEqual(await titles(), [
        reopened,
        'Your last working day changed',
      ]);
      await expect(edit(hr, id, { lastWorkingDay: fromToday(-9) }), 400);
      // One message, even if the last day changes too.
      await expect(decide(hod, id), 204);
      await expect(edit(hr, id, { lastWorkingDay: fromToday(21) }), 204);
      assert.deepEqual((await titles()).slice(2), [
        'Your exit is approved',
        reopened,
      ]);
      const stale = await call(hr, 'PATCH', `/${id}`, {
        updatedAt: before.updatedAt.toISOString(),
        noticePeriodMonths: 2,
      });
      assert.equal(stale.error!.code, 'EXIT_CHANGED');
    });

    test('HR and the Principal edit, never their own, and the type can’t change', async () => {
      const { id } = (await expect(resign(hr2), 201)).data;
      const change = { noticePeriodMonths: 2 };
      await expect(edit(hr2, id, change), 403);
      await expect(edit(hod, id, change), 403);
      await expect(edit(hr, id, { type: 'RETIREMENT' }), 400);
      await expect(edit(hr, id, change), 204);
      await expect(edit(principal, id, { noticePeriodMonths: 1 }), 204);
      await expect(call(hr2, 'POST', `/${id}/withdraw`), 204);
      assert.equal((await stored(id)).status, 'WITHDRAWN');
    });

    test('whoever started it can withdraw it while it waits', async () => {
      const asha = await add('Faculty');
      const other = await add('Faculty');
      const own = (await expect(resign(asha), 201)).data.id;
      await expect(call(other, 'POST', `/${own}/withdraw`), 404);
      await expect(call(hr, 'POST', `/${own}/withdraw`), 403);
      await expect(call(asha, 'POST', `/${own}/withdraw`), 204);

      const recorded = (await expect(record(hr, asha.id), 201)).data.id;
      await expect(call(asha, 'POST', `/${recorded}/withdraw`), 403);
      assert.deepEqual(await inbox(asha), [], 'their own withdrawal');
      await expect(call(hr2, 'POST', `/${recorded}/withdraw`), 204);
      assert.deepEqual(
        (await inbox(asha)).map((note) => note.title),
        ['Your exit is withdrawn'],
      );
      const death = { type: 'DEATH' };
      const dead = (await expect(record(hr, other.id, death), 201)).data.id;
      await expect(call(hr, 'POST', `/${dead}/withdraw`), 204);
      assert.deepEqual(await inbox(other), []);

      const forHr = (await expect(record(hr, hr2.id), 201)).data.id;
      await expect(call(hr2, 'POST', `/${forHr}/withdraw`), 403);
      await expect(call(hr, 'POST', `/${forHr}/withdraw`), 204);

      const late = (await expect(resign(asha), 201)).data.id;
      await expect(decide(hod, late), 204);
      await expect(call(asha, 'POST', `/${late}/withdraw`), 409);
    });

    test('an approver cancels after approval, with a note', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      const cancel = (person: Person, note = NOTE) =>
        call(person, 'POST', `/${id}/cancel`, { note });
      await expect(cancel(hod), 409);
      await expect(decide(hod, id), 204);
      await expect(cancel(hod, ' '), 400);
      await expect(cancel(hr), 403);
      await expect(cancel(superAdmin), 403);
      await expect(cancel(asha), 403);
      await expect(cancel(hod), 204);
      assert.partialDeepStrictEqual(await view(asha, id), {
        status: 'WITHDRAWN',
        isCancelled: true,
        decisionNote: NOTE,
      });
      await expect(resign(asha), 201);
    });
  });

  describe('no-dues', () => {
    test('HR ticks any section, an HOD only their department’s', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      await expect(tick(hr, id, 'LIBRARY'), 409);
      await expect(decide(principal, id), 204);
      assert.deepEqual((await view(hod, id)).actions.clearSections, [
        'DEPARTMENT',
      ]);
      await expect(tick(hod, id, 'LIBRARY'), 403);
      await expect(tick(otherHod, id, 'DEPARTMENT'), 404);
      await expect(tick(principal, id, 'IT'), 204);
      await expect(tick(asha, id, 'DEPARTMENT'), 403);
      await expect(tick(hr, id, 'CANTEEN'), 404);
      await expect(tick(hr, id, 'LIBRARY', { clearedByName: ' ' }), 400);
      await expect(tick(hr, id, 'ACCOUNTS', { amount: 500 }), 400);
      await expect(tick(hod, id, 'DEPARTMENT'), 204);
      await expect(tick(hr, id, 'LIBRARY', { note: 'Card returned' }), 204);
      const { clearances } = await view(asha, id);
      assert.deepEqual(
        clearances.map((row: { section: string }) => row.section),
        [...EXIT_SECTIONS],
      );
      assert.partialDeepStrictEqual(clearances[1], {
        section: 'LIBRARY',
        clearedByName: 'R. Kulkarni',
        note: 'Card returned',
      });
      await expect(
        call(hr, 'PUT', `/${id}/clearances/LIBRARY`, { cleared: false }),
        204,
      );
      assert.partialDeepStrictEqual((await view(hr, id)).clearances[1], {
        clearedAt: null,
        clearedByName: null,
      });
    });

    test('nobody ticks their own', async () => {
      const id = await approved(hr2);
      await expect(tick(hr2, id, 'LIBRARY'), 403);
      assert.deepEqual((await view(hr2, id)).actions.clearSections, []);
      const boss = await add('HOD', 'ECE');
      const own = await approved(boss);
      await expect(tick(boss, own, 'DEPARTMENT'), 403);
      await expect(
        call(principal, 'POST', `/${id}/cancel`, { note: NOTE }),
        204,
      );
    });
  });
});
