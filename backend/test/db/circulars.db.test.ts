// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp } from './helpers.js';

const DAY_MS = 86_400_000;
const daysFromNow = (days: number) =>
  // Shifted to India time, so "today" is the college's day.
  new Date(Date.now() + 330 * 60_000 + days * DAY_MS)
    .toISOString()
    .slice(0, 10);

describe('circular audiences (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let hr: Person, hod: Person, eceHod: Person;
  let principal: Person, secondHod: Person;
  let eceTeacher: Person, meTeacher: Person, meClerk: Person;
  let ece: number, me: number;
  const madeIds: string[] = [];

  const publish = async (who: Person, body: Record<string, unknown>) => {
    const made = await t.request('POST', '/circulars', who.token, {
      title: 'Synthetic circular',
      content: 'Synthetic circular for the tests.',
      ...body,
    });
    if (made.data) madeIds.push(made.data.id);
    return made;
  };
  const listed = async (who: Person, id: string) =>
    (
      (await t.request('GET', '/circulars?pageSize=100', who.token))
        .data as Array<{ id: string }>
    ).some((row) => row.id === id);
  const opened = async (who: Person, id: string) =>
    (await t.request('GET', `/circulars/${id}`, who.token)).status;
  const alerts = (who: Person, title: string, kind = 'circular.published') =>
    t.prisma.notification.count({
      where: {
        user: { employeeId: who.id },
        kind,
        title: { contains: title },
      },
    });

  before(async () => {
    t = await startTestApp();
    ece = await t.department('ECE');
    me = await t.department('ME');
    const person = (
      key: string,
      role: Parameters<typeof t.person>[0]['role'],
      department: string,
      designation?: string,
    ) =>
      t.person({
        key,
        role,
        code: `CIR-${key.toUpperCase()}`,
        department,
        designation,
      });
    hr = await person(
      'cirhr',
      'HR Admin',
      'ADMIN',
      'Assistant Registrar / HR Officer',
    );
    hod = await person('cirhod', 'HOD', 'ME', 'Professor');
    eceHod = await person('cirecehod', 'HOD', 'ECE', 'Professor');
    // An admin whose own record is in the HOD's department.
    principal = await person('cirprin', 'Principal', 'ME', 'Professor');
    secondHod = await person('cirhod2', 'HOD', 'ME', 'Professor');
    eceTeacher = await person('cirece', 'Faculty', 'ECE');
    meTeacher = await person('cirme', 'Faculty', 'ME');
    meClerk = await person(
      'cirmeclerk',
      'Non-Teaching Staff',
      'ME',
      'Assistant Registrar / HR Officer',
    );
  });
  after(async () => {
    if (!t) return;
    await t.prisma.circular.deleteMany({ where: { id: { in: madeIds } } });
    const ids = [
      hr,
      hod,
      eceHod,
      principal,
      secondHod,
      eceTeacher,
      meTeacher,
      meClerk,
    ]
      .filter(Boolean)
      .map(({ id }) => id);
    await t.prisma.user.updateMany({
      where: { employeeId: { in: ids } },
      data: { status: 'INACTIVE' },
    });
    await t.prisma.employee.updateMany({
      where: { id: { in: ids } },
      data: { status: 'ARCHIVED' },
    });
    await t.stop();
  });

  test('list, single view, alerts and counts agree on who a circular is for', async () => {
    const cases = [
      {
        title: 'For teachers',
        body: { targetAudience: 'TEACHING_ONLY' },
        inside: () => [hod, eceHod, eceTeacher, meTeacher],
        outside: () => [meClerk],
      },
      {
        title: 'For office staff',
        body: { targetAudience: 'NON_TEACHING_ONLY' },
        inside: () => [meClerk],
        outside: () => [hod, eceHod, eceTeacher, meTeacher],
      },
      {
        title: 'For mechanical',
        body: { targetAudience: 'DEPARTMENT', targetDepartmentId: me },
        inside: () => [hod, meTeacher, meClerk],
        outside: () => [eceHod, eceTeacher],
      },
      {
        title: 'For everyone',
        body: { targetAudience: 'ALL' },
        inside: () => [hod, eceHod, eceTeacher, meTeacher, meClerk],
        outside: () => [],
      },
    ];
    for (const { title, body, inside, outside } of cases) {
      const made = await publish(hr, { title, ...body });
      assert.equal(made.status, 201);
      const id = made.data.id as string;
      for (const who of inside()) {
        assert.equal(await listed(who, id), true, `${title}: listed`);
        assert.equal(await alerts(who, title), 1, `${title}: alerted`);
        assert.equal(await opened(who, id), 200, `${title}: opened`);
      }
      for (const who of outside()) {
        assert.equal(await listed(who, id), false, `${title}: not listed`);
        assert.equal(await alerts(who, title), 0, `${title}: not alerted`);
        assert.equal(await opened(who, id), 404, `${title}: not opened`);
        assert.equal(
          (await t.request('POST', `/circulars/${id}/acknowledge`, who.token))
            .status,
          404,
          `${title}: not acknowledged`,
        );
      }
      assert.equal(await alerts(hr, title), 0, 'the publisher is not alerted');
      // HR opens it too, but counts only when it is for HR as well.
      assert.equal(await opened(hr, id), 200);
      const report = (
        await t.request('GET', `/circulars/${id}/compliance`, hr.token)
      ).data;
      const hrIsInside = title === 'For everyone' || title.includes('office');
      assert.equal(report.readCount, inside().length + (hrIsInside ? 1 : 0));
      assert.ok(report.eligibleCount >= report.readCount);
      assert.equal(report.receipts.length, report.readCount);
    }
  });

  test('an HOD publishes, corrects and withdraws only for their own department', async () => {
    const own = { targetAudience: 'DEPARTMENT', targetDepartmentId: me };
    const made = await publish(hod, { title: 'Workshop rota', ...own });
    assert.equal(made.status, 201);
    assert.equal(made.data.canManage, true);
    const id = made.data.id as string;
    for (const body of [
      { targetAudience: 'ALL' },
      { targetAudience: 'DEPARTMENT', targetDepartmentId: ece },
    ])
      assert.equal((await publish(hod, body)).status, 403);

    const path = `/circulars/${id}`;
    for (const other of [eceHod, meTeacher])
      assert.equal(
        (
          await t.request('PATCH', path, other.token, {
            title: 'Changed by someone else',
          })
        ).status,
        403,
      );
    assert.equal(
      (await t.request('GET', `${path}/compliance`, eceHod.token)).status,
      403,
    );
    // Moving it out of the department is refused too.
    assert.equal(
      (await t.request('PATCH', path, hod.token, { targetAudience: 'ALL' }))
        .status,
      403,
    );

    const corrected = await t.request('PATCH', path, hod.token, {
      title: 'Workshop rota for March',
    });
    assert.equal(corrected.status, 200);
    assert.equal(corrected.data.title, 'Workshop rota for March');
    assert.equal(
      await alerts(meTeacher, 'rota for March', 'circular.corrected'),
      1,
    );

    assert.equal(
      (await t.request('PATCH', path, hod.token, { isPublished: false }))
        .status,
      200,
    );
    assert.equal(await listed(meTeacher, id), false);
    assert.equal(await opened(meTeacher, id), 404);
    assert.equal(await listed(hod, id), true, 'its HOD still sees it');
    assert.equal(await listed(hr, id), true, 'HR still sees it');

    const collegeWide = await publish(hr, { title: 'College notice' });
    assert.equal(
      (
        await t.request(
          'PATCH',
          `/circulars/${collegeWide.data.id}`,
          hod.token,
          { isPublished: false },
        )
      ).status,
      403,
    );
  });

  test('a circular shows through its last day and then only to those who manage it', async () => {
    const made = await publish(hr, {
      title: 'Ends today',
      expiresAt: daysFromNow(0),
    });
    assert.equal(made.status, 201);
    const id = made.data.id as string;
    assert.equal(await listed(meTeacher, id), true);
    await t.prisma.circular.update({
      where: { id },
      data: { expiresAt: new Date(`${daysFromNow(-1)}T00:00:00Z`) },
    });
    assert.equal(await listed(meTeacher, id), false);
    assert.equal(await opened(meTeacher, id), 404);
    assert.equal(await listed(hr, id), true);
    // Clearing the date brings it back.
    assert.equal(
      (
        await t.request('PATCH', `/circulars/${id}`, hr.token, {
          expiresAt: null,
        })
      ).status,
      200,
    );
    assert.equal(await listed(meTeacher, id), true);
    assert.equal(
      (await publish(hr, { expiresAt: daysFromNow(-1) })).status,
      400,
    );
  });

  test('an HOD changes only circulars from their own department', async () => {
    const own = { targetAudience: 'DEPARTMENT', targetDepartmentId: me };
    const title = 'Rewritten by the HOD';
    const change = (id: string, body: object = { title }) =>
      t.request('PATCH', `/circulars/${id}`, hod.token, body);
    for (const admin of [hr, principal]) {
      const made = await publish(admin, { title: 'From an admin', ...own });
      const id = made.data.id as string;
      for (const body of [{ title }, { isPublished: false }]) {
        const refused = await change(id, body);
        assert.equal(refused.status, 403);
        assert.equal(
          refused.error?.message,
          'You can only correct or withdraw circulars sent by your own department.',
        );
      }
      const seen = await t.request('GET', `/circulars/${id}`, hod.token);
      assert.equal(seen.data.title, 'From an admin');
      assert.equal(seen.data.canManage, false, 'no Correct or Withdraw');
      // Read reports stay open to the whole department's HOD.
      assert.equal(seen.data.canSeeReads, true);
      assert.equal(
        (await t.request('GET', `/circulars/${id}/compliance`, hod.token))
          .status,
        200,
      );
    }
    const colleague = await publish(secondHod, { title: 'Lab rota', ...own });
    const changed = await change(colleague.data.id);
    assert.equal(changed.status, 200, changed.error?.message);
    assert.equal(changed.data.canManage, true);
  });

  test('publishing, correcting and withdrawing are audited with before and after', async () => {
    const made = await publish(hr, { title: 'First wording' });
    const path = `/circulars/${made.data.id}`;
    await t.request('PATCH', path, hr.token, { title: 'Second wording' });
    await t.request('PATCH', path, hr.token, { isPublished: false });
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { employeeId: hr.id },
    });
    const rows = await t.prisma.auditLog.findMany({
      where: { resource: 'circular', resourceId: made.data.id },
      orderBy: { createdAt: 'asc' },
    });
    const brief = (json: unknown) => {
      const row = json as { title: string; isPublished: boolean } | null;
      return row && [row.title, row.isPublished];
    };
    assert.deepEqual(
      rows.map((row) => [
        row.action,
        row.actorUserId,
        brief(row.beforeJson),
        brief(row.afterJson),
      ]),
      [
        ['circular.create', user.id, null, ['First wording', true]],
        [
          'circular.update',
          user.id,
          ['First wording', true],
          ['Second wording', true],
        ],
        [
          'circular.withdraw',
          user.id,
          ['Second wording', true],
          ['Second wording', false],
        ],
      ],
    );
  });

  test('an edit keeps the saved link, even one from before https was asked for', async () => {
    const { id } = (await publish(hr, { title: 'With a link' })).data;
    const attachmentUrl = 'http://old.test/notice.pdf';
    await t.prisma.circular.update({ where: { id }, data: { attachmentUrl } });
    const edit = (body: object) =>
      t.request('PATCH', `/circulars/${id}`, hr.token, body);
    const savedLink = async () =>
      (await t.prisma.circular.findUniqueOrThrow({ where: { id } }))
        .attachmentUrl;
    assert.equal((await edit({ title: 'New title' })).status, 200);
    assert.equal((await edit({ title: 'Again', attachmentUrl })).status, 200);
    assert.equal(await savedLink(), attachmentUrl);
    assert.equal(
      (await edit({ attachmentUrl: 'javascript:alert(1)' })).status,
      400,
    );
    assert.equal((await edit({ attachmentUrl: '' })).status, 200);
    assert.equal(await savedLink(), null);
  });

  test('a change made from an old copy is refused and not audited', async () => {
    const { createCircularRepository } =
      await import('../../src/modules/circulars/circulars.repository.js');
    const repo = createCircularRepository(t.prisma);
    const { id } = (await publish(hr, { title: 'Original' })).data;
    const stale = (await repo.findCircularById(id))!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await t.request('PATCH', `/circulars/${id}`, hr.token, { title: 'Newer' });
    await assert.rejects(
      repo.updateCircular(
        stale,
        { title: 'Older' },
        { actorUserId: null, action: 'circular.update' },
      ),
      { status: 409, code: 'CIRCULAR_CHANGED' },
    );
    assert.equal((await repo.findCircularById(id))!.title, 'Newer');
    assert.equal(
      await t.prisma.auditLog.count({
        where: { action: 'circular.update', resourceId: id },
      }),
      1,
    );
  });

  test('drafts alert nobody and a department must exist', async () => {
    const draft = await publish(hr, {
      title: 'Unfinished notice',
      isPublished: false,
    });
    assert.equal(draft.status, 201);
    assert.equal(await alerts(meTeacher, 'Unfinished notice'), 0);
    assert.equal(await listed(meTeacher, draft.data.id), false);
    assert.equal(
      (
        await publish(hr, {
          targetAudience: 'DEPARTMENT',
          targetDepartmentId: 999_999,
        })
      ).status,
      400,
    );
  });
});
