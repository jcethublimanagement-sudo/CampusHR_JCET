// Faculty edit only their own classes; HR Admin and the Principal edit anyone's.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import { startTestApp } from './helpers.js';

/** YYYY-MM-DD of a day (0 is Monday) of the `week`-th week from now. */
const weekday = (week: number, day: number) => {
  const today = campusDay();
  const monday = today.getTime() - ((today.getUTCDay() + 6) % 7) * 86_400_000;
  return new Date(monday + (week * 7 + day) * 86_400_000)
    .toISOString()
    .slice(0, 10);
};

type App = Awaited<ReturnType<typeof startTestApp>>;
type Person = Awaited<ReturnType<App['person']>>;

describe('faculty and admins add classes (PostgreSQL)', () => {
  let t: App;
  let asha: Person;
  let ravi: Person;
  let hod: Person;
  let hr: Person;
  let principal: Person;
  let clerk: Person;
  let ece: number;
  let me: number;
  let subjectId: number;
  let meSubjectId: number;
  let roomId: number;
  let otherRoomId: number;

  const entry = (overrides: Record<string, unknown> = {}) => ({
    departmentId: ece,
    semester: 3,
    section: 'A',
    subjectId,
    facultyId: asha.id,
    roomId,
    day: 'MON',
    startPeriod: 1,
    endPeriod: 1,
    ...overrides,
  });
  const add = (who: Person, overrides: Record<string, unknown> = {}) =>
    t.request(
      'POST',
      '/timetable/entries',
      who.token,
      entry({ facultyId: who === ravi ? ravi.id : asha.id, ...overrides }),
    );
  const edit = (
    who: Person,
    id: string,
    overrides: Record<string, unknown> = {},
  ) =>
    t.request('PATCH', `/timetable/entries/${id}`, who.token, entry(overrides));
  const remove = (who: Person, id: string) =>
    t.request('DELETE', `/timetable/entries/${id}`, who.token);

  before(async () => {
    t = await startTestApp();
    ece = await t.department('ECE');
    me = await t.department('ME');
    const person = (
      key: string,
      role: Parameters<App['person']>[0]['role'],
      department = 'ECE',
      designation?: string,
    ) =>
      t.person({
        key: `ft${key}`,
        role,
        code: `FT-${key.toUpperCase()}`,
        department,
        designation,
      });
    asha = await person('asha', 'Faculty');
    ravi = await person('ravi', 'Faculty');
    hod = await person('hod', 'HOD');
    hr = await person('hr', 'HR Admin', 'ADMIN', 'Office Superintendent');
    principal = await person('principal', 'Principal', 'ADMIN');
    clerk = await person(
      'clerk',
      'Non-Teaching Staff',
      'ADMIN',
      'Office Assistant',
    );
    const subject = (code: string, departmentId: number) =>
      t.prisma.subject.create({
        data: { code, name: code, departmentId, semester: 3, kind: 'THEORY' },
      });
    subjectId = (await subject('FTEC301', ece)).id;
    meSubjectId = (await subject('FTME301', me)).id;
    const room = (name: string) =>
      t.prisma.room.create({ data: { name, kind: 'CLASSROOM' } });
    roomId = (await room('FT-1')).id;
    otherRoomId = (await room('FT-2')).id;
  });

  after(async () => {
    const people = { employeeCode: { startsWith: 'FT-' } };
    await t.prisma.timetableEntry.deleteMany({ where: { faculty: people } });
    await t.prisma.subject.deleteMany({
      where: { code: { startsWith: 'FT' } },
    });
    await t.prisma.room.deleteMany({ where: { name: { startsWith: 'FT-' } } });
    await t.prisma.employee.updateMany({
      where: people,
      data: { status: 'ARCHIVED' },
    });
    await t.stop();
  });

  test('a class swap must use dates on which each class is held', async () => {
    const mine = await add(asha, { startPeriod: 5, endPeriod: 5 });
    const theirs = await add(ravi, {
      facultyId: ravi.id,
      day: 'WED',
      startPeriod: 5,
      endPeriod: 5,
    });
    assert.equal(theirs.status, 201, theirs.error?.message);
    const propose = (requesterDate: string, peerDate: string) =>
      t.request('POST', '/substitution/swaps', asha.token, {
        requesterEntryId: mine.data.id,
        peerEntryId: theirs.data.id,
        requesterDate,
        peerDate,
        reason: 'University meeting that morning',
      });
    const mon = weekday(8, 0);
    const tue = weekday(8, 1);
    const wed = weekday(8, 2);
    const thu = weekday(8, 3);
    assert.equal((await propose(tue, wed)).status, 400);
    assert.equal((await propose(mon, thu)).status, 400);
    const saved = await propose(mon, wed);
    assert.equal(saved.status, 201, saved.error?.message);
    await t.prisma.classSwapRequest.delete({ where: { id: saved.data.id } });
    await remove(asha, mine.data.id);
    await remove(ravi, theirs.data.id);
  });

  test('faculty add, move and remove their own class, and it is audited', async () => {
    const added = await add(asha);
    assert.equal(added.status, 201, added.error?.message);
    const id = added.data.id as string;
    const moved = await edit(asha, id, { day: 'TUE' });
    assert.equal(moved.status, 200);
    assert.equal(moved.data.day, 'TUE');
    assert.equal((await remove(asha, id)).status, 204);
    const rows = await t.prisma.auditLog.findMany({
      where: { resourceId: id },
      orderBy: { createdAt: 'asc' },
    });
    const user = await t.prisma.user.findFirstOrThrow({
      where: { employeeId: asha.id },
    });
    assert.deepEqual(
      rows.map((row) => [row.action, row.actorUserId]),
      ['create', 'update', 'delete'].map((action) => [
        `timetable.${action}`,
        user.id,
      ]),
    );
  });

  test('faculty cannot add, take over, hand over or remove another person’s class', async () => {
    assert.equal((await add(asha, { facultyId: ravi.id })).status, 403);

    const ravis = (await add(ravi)).data.id as string;
    assert.equal((await edit(asha, ravis)).status, 404, 'take over');
    assert.equal((await remove(asha, ravis)).status, 404);
    const handOver = await edit(ravi, ravis, { facultyId: asha.id });
    assert.equal(handOver.status, 403, 'hand over');
    assert.equal(
      handOver.error?.message,
      'You can only add or change your own classes.',
    );
    const row = await t.prisma.timetableEntry.findUniqueOrThrow({
      where: { id: ravis },
    });
    assert.equal(row.facultyId, ravi.id);
    await remove(ravi, ravis);
  });

  test('a clash is refused in plain words for faculty too', async () => {
    const ravis = (await add(ravi, { section: 'B' })).data.id as string;
    const clash = await add(asha);
    assert.equal(clash.status, 409);
    assert.equal(
      clash.error?.message,
      'FT-1 is already booked for ECE 3B on Monday, period 1.',
    );
    await remove(ravi, ravis);
  });

  test('faculty choose subjects and rooms but cannot create them', async () => {
    const list = `/timetable/subjects?departmentId=${ece}&semester=3`;
    assert.equal((await t.request('GET', list, asha.token)).data.length, 1);
    const subject = {
      code: 'FTEC999',
      name: 'New subject',
      departmentId: ece,
      semester: 3,
      kind: 'THEORY',
    };
    const room = { name: 'FT-9', kind: 'CLASSROOM' };
    for (const [path, body] of [
      ['/timetable/subjects', subject],
      ['/timetable/rooms', room],
    ] as const) {
      const { status } = await t.request('POST', path, asha.token, body);
      assert.equal(status, 403, path);
    }
    const byHr = await t.request('POST', '/timetable/rooms', hr.token, room);
    assert.equal(byHr.status, 201);
  });

  test('HR Admin and the Principal add a class for anyone in any department', async () => {
    for (const admin of [hr, principal]) {
      const added = await add(admin, {
        departmentId: me,
        subjectId: meSubjectId,
        day: 'WED',
      });
      assert.equal(added.status, 201, added.error?.message);
      const changed = await edit(admin, added.data.id, {
        facultyId: ravi.id,
        day: 'WED',
      });
      assert.equal(changed.status, 200);
      assert.equal((await remove(admin, added.data.id)).status, 204);
    }
  });

  test('HODs keep to their department and non-teaching staff have no access', async () => {
    const other = { departmentId: me, subjectId: meSubjectId };
    assert.equal((await add(hod, other)).status, 403);
    assert.equal((await add(clerk)).status, 403);
  });

  test('a class given to someone else meanwhile is not taken back or removed', async () => {
    const id = (await add(asha, { day: 'THU' })).data.id as string;
    // Asha's edit has read the class; the HOD then gives it to Ravi.
    const { createTimetableRepository } =
      await import('../../src/modules/timetable/timetable.repository.js');
    const repo = createTimetableRepository(t.prisma);
    const stale = (await repo.findEntry(id))!;
    assert.equal(
      (await edit(hod, id, { day: 'THU', facultyId: ravi.id })).status,
      200,
    );
    const audit = { actorUserId: null, action: 'test' };
    const changed = { code: 'TIMETABLE_CHANGED' };
    const { batch, day, startPeriod, endPeriod, section, semester } = stale;
    await assert.rejects(
      repo.save(
        stale,
        {
          batch,
          day,
          startPeriod,
          endPeriod,
          section,
          semester,
          departmentId: ece,
          subjectId,
          roomId,
          facultyId: asha.id,
        },
        () => {},
        audit,
      ),
      changed,
    );
    await assert.rejects(repo.remove(stale, audit), changed);
    assert.equal((await repo.findEntry(id))?.facultyId, ravi.id);
    await remove(ravi, id);
  });

  test('faculty cannot wipe recorded cover by changing the class', async () => {
    const id = (await add(asha, { day: 'FRI' })).data.id as string;
    await t.prisma.classSwapRequest.create({
      data: {
        departmentId: ece,
        requesterEmployeeId: asha.id,
        peerEmployeeId: ravi.id,
        requesterEntryId: id,
        peerEntryId: id,
        requesterDate: new Date('2099-01-02'),
        peerDate: new Date('2099-01-02'),
        reason: 'Conference',
      },
    });
    assert.equal((await edit(asha, id, { day: 'SAT' })).status, 409);
    const removal = await remove(asha, id);
    assert.equal(removal.status, 409);
    assert.equal(
      removal.error?.message,
      'This class has substitution or swap records. Ask your HOD to change it.',
    );
    assert.equal((await remove(hod, id)).status, 204);
  });

  test('faculty cannot turn a class with cover into another class', async () => {
    const id = (await add(asha, { day: 'FRI' })).data.id as string;
    const second = await t.prisma.subject.create({
      data: {
        code: 'FTEC302',
        name: 'FTEC302',
        departmentId: ece,
        semester: 3,
        kind: 'THEORY',
      },
    });
    const cover = await t.prisma.classSwapRequest.create({
      data: {
        departmentId: ece,
        requesterEmployeeId: asha.id,
        peerEmployeeId: ravi.id,
        requesterEntryId: id,
        peerEntryId: id,
        requesterDate: new Date('2099-01-02'),
        peerDate: new Date('2099-01-02'),
        reason: 'Conference',
      },
    });
    const change = (who: Person, overrides: Record<string, unknown>) =>
      edit(who, id, { day: 'FRI', ...overrides });
    for (const overrides of [
      { departmentId: me, subjectId: meSubjectId },
      { semester: 5 },
      { section: 'B' },
      { batch: 'A1' },
      { subjectId: second.id },
    ]) {
      const { status, error } = await change(asha, overrides);
      assert.equal(status, 409, JSON.stringify(overrides));
      assert.equal(error?.code, 'CLASS_HAS_COVER');
    }
    const room = await change(asha, { roomId: otherRoomId });
    assert.equal(room.status, 200, room.error?.message);
    assert.equal((await change(hod, { section: 'B' })).status, 200);

    await t.prisma.classSwapRequest.delete({ where: { id: cover.id } });
    assert.equal((await change(asha, { section: 'A' })).status, 200);
    await remove(asha, id);
  });

  test('neither person in a class swap gives the HOD approval; the Principal can', async () => {
    const hods = (await add(hod, { facultyId: hod.id, day: 'FRI' })).data
      .id as string;
    const ravis = (
      await add(ravi, {
        day: 'FRI',
        section: 'B',
        startPeriod: 2,
        endPeriod: 2,
      })
    ).data.id as string;
    // A class changes hands once a day, so each swap has its own Friday.
    let week = 8;
    const propose = async (
      from: Person,
      mine: string,
      to: Person,
      theirs: string,
    ) => {
      const friday = weekday(week++, 4);
      const saved = await t.request('POST', '/substitution/swaps', from.token, {
        requesterEntryId: mine,
        peerEntryId: theirs,
        requesterDate: friday,
        peerDate: friday,
        reason: 'University meeting that morning',
      });
      assert.equal(saved.status, 201, saved.error?.message);
      const path = `/substitution/swaps/${saved.data.id}`;
      const agreed = await t.request('PATCH', `${path}/peer`, to.token, {
        accept: true,
      });
      assert.equal(agreed.data.status, 'PENDING_HOD');
      return path;
    };
    const review = (who: Person, path: string, approve: boolean) =>
      t.request('PATCH', `${path}/review`, who.token, { approve });
    const alerts = (who: Person) =>
      t.prisma.notification.count({
        where: {
          kind: 'substitution.swap_pending_hod',
          user: { employeeId: who.id },
        },
      });

    // Other test files may have left an active HOD in this department.
    await t.prisma.user.updateMany({
      where: {
        role: { name: 'HOD' },
        employee: { departmentId: ece, status: 'ARCHIVED' },
      },
      data: { status: 'INACTIVE' },
    });
    for (const [from, mine, to, theirs] of [
      [hod, hods, ravi, ravis],
      [ravi, ravis, hod, hods],
    ] as const) {
      const before = await alerts(principal);
      const path = await propose(from, mine, to, theirs);
      assert.equal(await alerts(principal), before + 1, 'Principal is told');
      for (const approve of [true, false])
        assert.equal((await review(hod, path, approve)).status, 403);
      const decided = await review(principal, path, true);
      assert.equal(decided.status, 200, decided.error?.message);
      assert.equal(decided.data.status, 'APPROVED');
    }

    // An HOD who is not in the swap still decides it.
    const ashas = (
      await add(asha, {
        day: 'FRI',
        section: 'C',
        startPeriod: 3,
        endPeriod: 3,
      })
    ).data.id as string;
    const before = await alerts(principal);
    const path = await propose(asha, ashas, ravi, ravis);
    assert.equal(await alerts(principal), before);
    assert.equal((await review(hod, path, true)).status, 200);

    // Each of the two sees the class they take and the one they gave away.
    type Taken = {
      date: string;
      swap?: boolean;
      entry: { id: string };
      substitute: { id: string };
      coveringFor: { id: string };
    };
    type Given = { entryId: string; date: string; takenBy: { id: string } };
    for (const [who, own, other, others] of [
      [asha, ashas, ravi, ravis],
      [ravi, ravis, asha, ashas],
    ] as const) {
      const taken = (
        (await t.request('GET', '/substitution/mine', who.token))
          .data as Taken[]
      ).filter((row) => row.entry.id === others);
      assert.equal(taken.length, 1);
      assert.equal(taken[0]!.swap, true);
      assert.equal(taken[0]!.substitute.id, who.id);
      assert.equal(taken[0]!.coveringFor.id, other.id);
      const given = (
        (await t.request('GET', '/substitution/mine/given', who.token))
          .data as Given[]
      ).filter((row) => row.takenBy.id === other.id);
      assert.deepEqual(
        given.map(({ entryId, date }) => ({ entryId, date })),
        [{ entryId: own, date: taken[0]!.date }],
      );
    }
    assert.deepEqual(
      (await t.request('GET', '/substitution/mine/given', clerk.token)).data ??
        [],
      [],
    );

    await t.prisma.classSwapRequest.deleteMany({
      where: { requesterEntryId: { in: [hods, ravis, ashas] } },
    });
    for (const id of [hods, ravis, ashas]) await remove(principal, id);
  });

  test('swap options show only the names and classes of the same department', async () => {
    const mine = (await add(asha)).data.id as string;
    const ravis = (await add(ravi, { section: 'B', roomId: otherRoomId })).data
      .id as string;
    const elsewhere = (
      await add(principal, {
        departmentId: me,
        subjectId: meSubjectId,
        facultyId: principal.id,
        day: 'WED',
      })
    ).data.id as string;
    const options = await t.request(
      'GET',
      '/timetable/swap-options',
      asha.token,
    );
    assert.equal(options.status, 200);
    const ids = options.data.map((row: { id: string }) => row.id);
    assert.ok(ids.includes(mine) && ids.includes(ravis));
    assert.ok(!ids.includes(elsewhere));
    assert.deepEqual(
      options.data.find((row: { id: string }) => row.id === ravis),
      {
        id: ravis,
        day: 'MON',
        startPeriod: 1,
        endPeriod: 1,
        semester: 3,
        section: 'B',
        subject: { code: 'FTEC301', name: 'FTEC301' },
        faculty: { id: ravi.id, name: 'ftravi Test' },
      },
    );
    for (const outsider of [clerk, hr]) {
      const { status } = await t.request(
        'GET',
        '/timetable/swap-options',
        outsider.token,
      );
      assert.equal(status, 403);
    }
    for (const id of [mine, ravis, elsewhere]) await remove(principal, id);
  });

  test('the migration gives a live database the new grants, and can run again', async () => {
    const grants = [
      ['HR Admin', 'timetable.manage.all'],
      ['Faculty', 'timetable.manage.own'],
    ] as const;
    const held = async () => {
      const found: string[] = [];
      for (const [role, key] of grants) {
        const row = await t.prisma.rolePermission.findFirst({
          where: { role: { name: role }, permission: { key } },
        });
        if (row) found.push(key);
      }
      return found;
    };
    for (const [role, key] of grants) {
      await t.prisma.rolePermission.deleteMany({
        where: { role: { name: role }, permission: { key } },
      });
    }
    assert.deepEqual(await held(), []);
    const sql = readFileSync(
      new URL(
        '../../src/database/migrations/20261227110000_timetable_and_designations/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    for (let run = 0; run < 2; run += 1) {
      for (const statement of sql.match(/^INSERT INTO [^;]+;/gm) ?? []) {
        await t.prisma.$executeRawUnsafe(statement);
      }
      assert.deepEqual(
        await held(),
        grants.map(([, key]) => key),
      );
    }
  });
});
