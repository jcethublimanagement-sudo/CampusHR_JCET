// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, afterEach, describe, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import { EXIT_SECTIONS } from '../../src/modules/exits/exits.schema.js';
import {
  startExits,
  fromToday,
  NOTE,
  REASON,
  type Person,
  type Result,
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
  tickAll,
  audits,
  inbox,
  approved,
  clearInbox,
  stop,
} = await startExits('EXC');

describe('exit completion and records (PostgreSQL)', () => {
  after(stop);
  afterEach(clearInbox);

  describe('completing', () => {
    const complete = (person: Person, id: string) =>
      call(person, 'POST', `/${id}/complete`);

    test('archives the person on their last day and numbers the letters', async () => {
      const asha = await add('Faculty');
      const id = await approved(asha);
      await tickAll(id);
      await expect(complete(hod, id), 403);
      await expect(complete(hr, id), 204);

      const year = campusDay().getUTCFullYear();
      const exit = await view(hr, id);
      assert.equal(exit.status, 'COMPLETED');
      assert.match(
        exit.letters.refNo,
        new RegExp(`^JCET/EXIT/${year}/\\d{3}$`),
      );
      assert.deepEqual(
        exit.letters.items.map((letter: { kind: string }) => letter.kind),
        ['RELIEVING', 'EXPERIENCE'],
      );
      const text = JSON.stringify(exit.letters);
      assert.ok(!text.includes(REASON) && !text.includes(NOTE));
      assert.doesNotMatch(
        text,
        /retire|resign|terminat|conduct|character|dues|death/i,
      );

      const employee = await t.prisma.employee.findUniqueOrThrow({
        where: { id: asha.id },
        include: { user: true, serviceEvents: true },
      });
      assert.equal(employee.status, 'ARCHIVED');
      assert.equal(employee.user!.status, 'INACTIVE');
      const left = employee.serviceEvents.find(({ kind }) => kind === 'LEFT')!;
      assert.equal(
        left.effectiveDate.toISOString().slice(0, 10),
        fromToday(-1),
      );

      const next = await approved(await add('Faculty'));
      await tickAll(next);
      await expect(complete(hr, next), 204);
      const number = (ref: string) => Number(ref.split('/').at(-1));
      assert.equal(
        number((await stored(next)).letterRefNo!),
        number(exit.letters.refNo) + 1,
      );
      await expect(complete(hr, id), 409);
      await expect(record(hr, asha.id), 409);

      const closed = await call(hr, 'GET', '?view=closed&pageSize=2');
      assert.deepEqual(
        closed.data.map((row: { id: string }) => row.id),
        [next, id],
        'newest first',
      );
    });

    test('leaving is on the last day, even before history began', async () => {
      const asha = await add('Faculty');
      const { departmentId, designationId, employmentType } =
        await t.prisma.employee.findUniqueOrThrow({ where: { id: asha.id } });
      // The row the migration adds for everyone on release day.
      await t.prisma.employeeServiceEvent.create({
        data: {
          employeeId: asha.id,
          kind: 'OPENING',
          effectiveDate: campusDay(),
          departmentId,
          designationId,
          employmentType,
        },
      });
      const lastDay = fromToday(-200);
      const id = await approved(asha, {
        noticeDate: fromToday(-260),
        lastWorkingDay: lastDay,
      });
      await tickAll(id);
      await expect(complete(hr, id), 204);
      const path = `/employees/${asha.id}/service-history`;
      const history = async () =>
        (await t.request('GET', path, hr.token)).data.map(
          (row: {
            kind: string;
            effectiveDate: string;
            isFromExit: boolean;
          }) => [row.kind, row.effectiveDate, row.isFromExit],
        );
      const expected = [
        ['OPENING', lastDay, false],
        ['LEFT', lastDay, true],
      ];
      assert.deepEqual(await history(), expected);

      // The letters carry this date, so it stays.
      const change = { kind: 'LEFT', effectiveDate: fromToday(-100) };
      const refused = await t.request('POST', path, hr.token, change);
      assert.equal(refused.status, 409);
      assert.match(refused.error!.message, /exit/);
      assert.deepEqual(await history(), expected);
    });

    test('is refused until everything is ready', async () => {
      const asha = await add('Faculty');
      const pending = (await expect(record(hr, asha.id), 201)).data.id;
      await expect(complete(hr, pending), 409);
      await expect(call(hr, 'POST', `/${pending}/withdraw`), 204);

      const early = await approved(asha, { lastWorkingDay: fromToday(1) });
      await tickAll(early);
      assert.match(
        (await expect(complete(hr, early), 409)).error!.message,
        /last working day/,
      );
      await expect(
        call(principal, 'POST', `/${early}/cancel`, { note: NOTE }),
        204,
      );

      const id = await approved(asha, { lastWorkingDay: fromToday(0) });
      await tickAll(id, EXIT_SECTIONS.slice(1));
      assert.match(
        (await expect(complete(hr, id), 409)).error!.message,
        /Department/,
      );
      await tickAll(id, ['DEPARTMENT']);
      await expect(complete(hr, id), 204);
    });

    test('a protected login needs a Super Admin, and nobody completes their own', async () => {
      const boss = await add('HOD', 'ECE');
      const id = await approved(boss);
      await tickAll(id);
      await expect(complete(hr, id), 403);
      assert.partialDeepStrictEqual((await view(hr, id)).actions, {
        complete: false,
        completeNeedsSuperAdmin: true,
      });
      await expect(complete(superAdmin, id), 204);

      const own = await approved(hr2);
      await tickAll(own);
      await expect(complete(hr2, own), 403);
      await expect(
        call(principal, 'POST', `/${own}/cancel`, { note: NOTE }),
        204,
      );
    });

    test('someone who died gets no relieving letter or message', async () => {
      const asha = await add('Faculty');
      const id = await approved(asha, { type: 'DEATH' });
      await expect(edit(hr, id, { lastWorkingDay: fromToday(-2) }), 204);
      await expect(decide(principal, id), 204);
      assert.equal((await inbox(asha)).length, 0);
      await tickAll(id);
      await expect(complete(hr, id), 204);
      assert.deepEqual(
        (await view(hr, id)).letters.items.map(
          (letter: { kind: string }) => letter.kind,
        ),
        ['EXPERIENCE'],
      );
    });

    test('a taken letter number changes nothing and can be tried again', async () => {
      const asha = await add('Faculty');
      const id = await approved(asha);
      await tickAll(id);
      const events = () =>
        t.prisma.employeeServiceEvent.count({ where: { employeeId: asha.id } });
      const [exitBefore, eventsBefore] = [await stored(id), await events()];
      // Stands in for another exit taking the number first.
      await t.prisma
        .$executeRaw`CREATE FUNCTION ext_clash() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE unique_violation; END $$`;
      await t.prisma
        .$executeRaw`CREATE TRIGGER ext_clash BEFORE UPDATE OF letter_ref_no ON exit_requests FOR EACH ROW EXECUTE FUNCTION ext_clash()`;
      let clash: Result;
      try {
        clash = await complete(hr, id);
      } finally {
        // PGlite can answer the next query on this connection with leftovers of
        // the failed transaction, so start again on a new one.
        await t.prisma.$disconnect();
        await t.prisma.$executeRaw`DROP TRIGGER ext_clash ON exit_requests`;
        await t.prisma.$executeRaw`DROP FUNCTION ext_clash`;
      }
      assert.equal(clash.status, 409);
      assert.match(clash.error!.message, /Try again/);
      assert.deepEqual(await stored(id), exitBefore);
      assert.equal(await events(), eventsBefore);
      assert.partialDeepStrictEqual(
        await t.prisma.employee.findUniqueOrThrow({
          where: { id: asha.id },
          select: { status: true, user: { select: { status: true } } },
        }),
        { status: 'ACTIVE', user: { status: 'ACTIVE' } },
      );
      await expect(complete(hr, id), 204);
    });
  });

  describe('what people see', () => {
    test('each role sees the exits in its scope', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      for (const person of [asha, hod, principal, hr, superAdmin]) {
        await view(person, id);
      }
      for (const person of [otherHod, await add('Faculty')]) {
        await expect(call(person, 'GET', `/${id}`), 404);
      }
      const mine = await call(asha, 'GET', '');
      assert.deepEqual(
        mine.data.map((row: { id: string }) => row.id),
        [id],
      );
      const open = await call(hr, 'GET', '?pageSize=100');
      const days = open.data.map(
        (row: { lastWorkingDay: string }) => row.lastWorkingDay,
      );
      assert.deepEqual(days, days.toSorted(), 'nearest last day first');
      await expect(call(hr, 'GET', '/not-an-id'), 404);
    });

    test('a leaver sees the reason only if they wrote it', async () => {
      for (const person of [await add('Faculty'), hr2, await add('HOD')]) {
        const id = (
          await expect(record(hr, person.id, { type: 'TERMINATION' }), 201)
        ).data.id;
        await expect(decide(principal, id), 204);
        assert.partialDeepStrictEqual(await view(person, id), {
          canSeeReason: false,
          reason: null,
          decisionNote: null,
        });
        assert.equal((await view(hr, id)).reason, REASON);
        assert.equal(
          (await view(person === hr2 ? principal : hod, id)).canSeeReason,
          person === hr2,
          'an HOD who can’t decide it',
        );
        await expect(
          call(principal, 'POST', `/${id}/cancel`, { note: NOTE }),
          204,
        );
      }
    });

    test('the reason and note reach no list, audit entry or message', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      await expect(decide(hod, id), 204);
      await expect(tick(hr, id, 'IT', { note: NOTE }), 204);
      await expect(edit(hr, id, { lastWorkingDay: fromToday(12) }), 204);
      await expect(decide(hod, id, 'REJECTED'), 204);

      const entries = await audits(id);
      assert.deepEqual(
        entries.map(({ action }) => action),
        [
          'exit.create',
          'exit.approve',
          'exit.clear',
          'exit.update',
          'exit.reject',
        ],
      );
      assert.partialDeepStrictEqual(entries[0]!.afterJson, {
        reasonChanged: true,
        type: 'RESIGNATION',
      });
      assert.partialDeepStrictEqual(entries[1]!.afterJson, {
        noteChanged: true,
        status: 'APPROVED',
      });
      const messages = (
        await Promise.all([asha, hod, principal, hr].map(inbox))
      ).flat();
      assert.ok(messages.length >= 8);
      assert.doesNotMatch(
        JSON.stringify(messages),
        /resign|retire|terminat|death/i,
      );
      const lists = await Promise.all(
        ['open', 'closed'].map((name) =>
          call(hr, 'GET', `?view=${name}&pageSize=100`),
        ),
      );
      // Other test files share the audit table, so only this exit's entries.
      const everything = JSON.stringify([lists, messages, entries]);
      for (const secret of [REASON, NOTE, 'Kulkarni']) {
        assert.ok(!everything.includes(secret), secret);
      }
    });

    test('the handover lists what someone must take over', async () => {
      const boss = await add('HOD', 'CE');
      const id = await approved(boss, { lastWorkingDay: fromToday(5) });
      const departmentId = await t.department('CE');
      const { hodEmployeeId } = await t.prisma.department.findUniqueOrThrow({
        where: { id: departmentId },
      });
      await t.prisma.department.update({
        where: { id: departmentId },
        data: { hodEmployeeId: boss.id },
      });
      const user = await t.prisma.user.findFirstOrThrow({
        where: { employeeId: hr.id },
      });
      const work = (title: string, status: 'ASSIGNED' | 'COMPLETED') => ({
        title,
        status,
        description: 'x',
        assignedById: user.id,
        assignedToId: boss.id,
        dueDate: new Date(),
      });
      await t.prisma.workAssignment.createMany({
        data: [work('Open work', 'ASSIGNED'), work('Done work', 'COMPLETED')],
      });
      const session = await t.prisma.examSession.create({
        data: {
          name: 'EXT exams',
          academicYear: '2026-27',
          startDate: new Date(),
          endDate: new Date(),
        },
      });
      const duty = (days: number, status: 'ASSIGNED' | 'SWAPPED') => ({
        sessionId: session.id,
        facultyId: boss.id,
        date: new Date(fromToday(days)),
        status,
      });
      await t.prisma.examDuty.createMany({
        data: [duty(5, 'ASSIGNED'), duty(6, 'SWAPPED'), duty(7, 'ASSIGNED')],
      });
      const subject = await t.prisma.subject.create({
        data: {
          code: 'EXT101',
          name: 'Surveying',
          departmentId,
          semester: 3,
          kind: 'THEORY',
        },
      });
      const room = await t.prisma.room.create({
        data: { name: 'EXT-ROOM', kind: 'CLASSROOM' },
      });
      await t.prisma.timetableEntry.create({
        data: {
          departmentId,
          semester: 3,
          section: 'A',
          subjectId: subject.id,
          facultyId: boss.id,
          roomId: room.id,
          day: 'MON',
          startPeriod: 1,
          endPeriod: 1,
        },
      });

      const { handover } = await view(hr, id);
      assert.equal(handover.classes[0].subject.name, 'Surveying');
      assert.deepEqual(
        handover.examDuties.map((row: { date: string }) => row.date),
        [fromToday(6), fromToday(7)],
      );
      assert.deepEqual(
        handover.work.map((row: { title: string }) => row.title),
        ['Open work'],
      );
      assert.ok(handover.hodOf);
      assert.equal(handover.isOnlyLeaveApprover, true);
      await add('HOD', 'CE');
      assert.equal((await view(hr, id)).handover.isOnlyLeaveApprover, false);

      // Warnings never block: completing clears the HOD post.
      await expect(edit(hr, id, { lastWorkingDay: fromToday(0) }), 204);
      await expect(decide(principal, id), 204);
      await tickAll(id);
      await expect(call(superAdmin, 'POST', `/${id}/complete`), 204);
      await t.prisma.department.update({
        where: { id: departmentId },
        data: { hodEmployeeId },
      });
    });

    test('HR is warned when the login is on after the last day', async () => {
      const asha = await add('Faculty');
      const id = await approved(asha);
      assert.equal((await view(hr, id)).isLoginStillOn, true);
      assert.equal((await view(principal, id)).isLoginStillOn, true);
      assert.equal((await view(hod, id)).isLoginStillOn, false);
      await t.prisma.user.updateMany({
        where: { employeeId: asha.id },
        data: { status: 'INACTIVE' },
      });
      assert.equal((await view(hr, id)).isLoginStillOn, false);
      const today = await approved(await add('Faculty'), {
        lastWorkingDay: fromToday(0),
      });
      assert.equal((await view(hr, today)).isLoginStillOn, false);
    });
  });

  describe('the employee record', () => {
    test('no change of department or direct archive while an exit is open', async () => {
      const asha = await add('Faculty');
      const { id } = (await expect(resign(asha), 201)).data;
      const patch = async (body: object) =>
        t.request('PATCH', `/employees/${asha.id}`, hr.token, body);
      const move = { departmentId: await t.department('ME') };
      for (const body of [move, { ...move, correction: true }]) {
        const refused = await patch(body);
        assert.equal(refused.status, 409);
        assert.equal(refused.error!.code, 'EXIT_OPEN');
      }
      assert.equal((await patch({ phone: '98450 11221' })).status, 200);
      const archive = () =>
        t.request('DELETE', `/employees/${asha.id}`, hr.token);
      const refused = await archive();
      assert.equal(refused.error!.code, 'EXIT_OPEN');
      assert.partialDeepStrictEqual(
        await t.prisma.employee.findUniqueOrThrow({
          where: { id: asha.id },
          select: { status: true, departmentId: true, user: true },
        }),
        {
          status: 'ACTIVE',
          departmentId: await t.department('CSE'),
          user: { status: 'ACTIVE' },
        },
      );
      await expect(call(asha, 'POST', `/${id}/withdraw`), 204);
      assert.equal((await patch(move)).status, 200);
      assert.equal((await archive()).status, 200);
    });
  });
});
