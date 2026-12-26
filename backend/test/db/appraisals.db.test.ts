// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp } from './helpers.js';

const SECRET = 'zebra-confidential-note';
const report = {
  courses: [
    {
      subject: 'Database Systems',
      classesPlanned: 40,
      classesHeld: 38,
      feedback: 4,
    },
  ],
  department: 'Ran the project fair.',
  institute: '',
  society: '',
};
const marks = { teaching: 20, department: 15, institute: 8, society: 6 };
// 20 + 20 (feedback 4 of 5) + 15 + 8 + 6 = 69 open, and 7.5 confidential.
const complete = {
  action: 'COMPLETE',
  marks,
  note: 'Steady work.',
  confidentialScore: 7.5,
  confidentialNote: SECRET,
};
const sendBack = { action: 'RETURN', note: 'Add your lab classes.' };

describe('appraisals (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let base: string;
  type Person = { id: string; token: string };
  type Body = Record<string, unknown>;
  const people: Person[] = [];
  const departments: number[] = [];
  const years: string[] = [];
  let hod: Person, otherHod: Person, principal: Person, hr: Person;
  let superAdmin: Person, clerk: Person, reader: Person;
  let year: string, openYear: string, nextYear: string;
  let next = 0;

  /** The API with only this router; it needs no app.ts wiring. */
  async function call(
    method: string,
    path: string,
    who: Person | null,
    body?: Body,
  ) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(who ? { Authorization: `Bearer ${who.token}` } : {}),
        'Content-Type': 'application/json',
      },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    const json = text ? JSON.parse(text) : {};
    return {
      status: response.status,
      text,
      headers: response.headers,
      ...json,
    };
  }
  const person = async (
    role: Parameters<typeof t.person>[0]['role'],
    department = 'APRA',
    designation?: string,
  ) => {
    next += 1;
    const created = await t.person({
      key: `appraisal${next}`,
      role,
      code: `APR-${String(next).padStart(3, '0')}`,
      department,
      designation,
    });
    people.push(created);
    return created;
  };
  const start = (who: Person, academicYearId = year) =>
    call('POST', '', who, { academicYearId });
  const save = (who: Person, row: { id: string; updatedAt: string }) =>
    call('PATCH', `/${row.id}`, who, {
      updatedAt: row.updatedAt,
      selfReport: report,
    });
  const submit = (who: Person, row: { id: string; updatedAt: string }) =>
    call('POST', `/${row.id}/submit`, who, { updatedAt: row.updatedAt });
  const review = (
    who: Person,
    row: { id: string; updatedAt: string },
    body: Body,
  ) =>
    call('POST', `/${row.id}/review`, who, {
      updatedAt: row.updatedAt,
      ...body,
    });
  /** A saved and submitted appraisal. */
  async function submitted(who: Person, academicYearId = year) {
    return finish(who, (await start(who, academicYearId)).data);
  }
  async function finish(who: Person, draft: { id: string; updatedAt: string }) {
    const saved = await save(who, draft);
    assert.equal(saved.status, 200, saved.text);
    const result = await submit(who, saved.data);
    assert.equal(result.status, 200, result.text);
    return result.data;
  }

  before(async () => {
    t = await startTestApp();
    const { prisma } = t;
    base = `${t.base}/appraisals`;

    for (const code of ['APRA', 'APRB', 'APRC'])
      departments.push(
        (
          await prisma.department.create({
            data: { code, name: `Test ${code}` },
          })
        ).id,
      );
    const thisYear = new Date().getUTCFullYear();
    const makeYear = async (name: string, from: string, to: string) => {
      const { id } = await prisma.academicYear.create({
        data: { name, startDate: new Date(from), endDate: new Date(to) },
      });
      years.push(id);
      return id;
    };
    year = await makeYear('Appraisal past', '2024-07-01', '2025-06-30');
    openYear = await makeYear(
      'Appraisal open',
      `${thisYear}-01-01`,
      `${thisYear + 1}-12-31`,
    );
    nextYear = await makeYear(
      'Appraisal next',
      `${thisYear + 2}-01-01`,
      `${thisYear + 2}-12-31`,
    );
    hod = await person('HOD');
    otherHod = await person('HOD', 'APRB');
    principal = await person('Principal');
    hr = await person('HR Admin', 'APRA', 'Office Assistant');
    superAdmin = await person('Super Admin', 'APRA', 'Office Assistant');
    clerk = await person('Non-Teaching Staff', 'APRA', 'Office Assistant');
    reader = await person('Faculty');
  });

  after(async () => {
    const id = { in: people.map((p) => p.id) };
    const { prisma } = t;
    await prisma.appraisal.deleteMany({ where: { employeeId: id } });
    await prisma.publication.deleteMany({ where: { employeeId: id } });
    await prisma.attendance.deleteMany({ where: { employeeId: id } });
    await prisma.user.deleteMany({ where: { employeeId: id } });
    await prisma.employee.deleteMany({ where: { id } });
    await prisma.academicYear.deleteMany({ where: { id: { in: years } } });
    await prisma.department.deleteMany({ where: { id: { in: departments } } });
    await t.stop();
  });

  test('the full path ends locked, and the teacher sees open marks only', async () => {
    const asha = await person('Faculty');
    const draft = await start(asha);
    assert.equal(draft.status, 201, draft.text);
    assert.equal(draft.data.status, 'DRAFT');
    assert.equal((await start(asha)).status, 409, 'one for each year');

    const sent = await finish(asha, draft.data);
    assert.equal(sent.status, 'PENDING_HOD');
    assert.equal(sent.facts.year.name, 'Appraisal past');
    // Locked for the teacher while it is being reviewed.
    assert.equal((await save(asha, sent)).status, 409);
    assert.equal(
      (await call('DELETE', `/${sent.id}`, asha)).status,
      409,
      'a submitted appraisal cannot be deleted',
    );

    const first = await review(hod, sent, complete);
    assert.equal(first.status, 200, first.text);
    assert.equal(first.data.status, 'PENDING_PRINCIPAL');
    const waiting = await call('GET', `/${sent.id}`, asha);
    assert.equal(waiting.data.finalReview, null, 'nothing before it is final');
    assert.ok(!waiting.text.includes('Steady work'));

    const second = await review(principal, first.data, {
      ...complete,
      confidentialScore: 9,
    });
    assert.equal(second.status, 200, second.text);
    assert.equal(second.data.status, 'FINAL');

    for (const who of [asha, hr]) {
      const final = await call('GET', `/${sent.id}`, who);
      assert.deepEqual(final.data.finalReview, {
        marks: { ...marks, feedback: 20 },
        total: 69,
        outOf: 90,
        note: 'Steady work.',
      });
    }
    const opened = await call('GET', `/${sent.id}/review`, principal);
    assert.equal(opened.headers.get('cache-control'), 'no-store');
    assert.equal(opened.data.hodReview.confidentialNote, SECRET);
    assert.equal(opened.data.hodReview.totalOutOf100, 76.5);
    assert.equal(opened.data.finalReview.totalOutOf100, 78);

    for (const who of [hod, principal])
      for (const action of [complete, sendBack])
        assert.equal((await review(who, second.data, action)).status, 409);
    assert.equal((await submit(asha, second.data)).status, 409);
  });

  test('who may start one, and for which year', async () => {
    assert.equal((await start(hr)).status, 403);
    assert.equal((await start(principal)).status, 403);
    assert.equal((await start(clerk)).status, 403);
    assert.equal((await call('POST', '', null, {})).status, 401);
    const officer = await person('Faculty', 'APRA', 'Office Assistant');
    assert.equal((await start(officer)).status, 403, 'teaching posts only');
    const ravi = await person('Faculty');
    assert.equal((await call('POST', '', ravi, {})).status, 400);
    assert.equal((await start(ravi, nextYear)).status, 409);
    assert.equal(
      (await start(ravi, '00000000-0000-4000-8000-000000000000')).status,
      404,
    );
    await t.prisma.employee.update({
      where: { id: ravi.id },
      data: { joiningDate: new Date('2025-07-01') },
    });
    assert.equal((await start(ravi)).status, 409, 'joined after it ended');
  });

  test('an unfinished report is saved but not submitted; a draft is private', async () => {
    const mina = await person('Faculty');
    const draft = (await start(mina)).data;
    assert.equal((await submit(mina, draft)).status, 400);
    for (const who of [hod, principal, hr, reader])
      assert.equal((await call('GET', `/${draft.id}`, who)).status, 404);
    for (const who of [hod, reader]) {
      assert.equal((await save(who, draft)).status, 404);
      assert.equal((await submit(who, draft)).status, 404);
      assert.equal((await call('DELETE', `/${draft.id}`, who)).status, 404);
    }
    const saved = (await save(mina, draft)).data;
    assert.equal((await save(mina, draft)).status, 409, 'a stale save');
    assert.equal((await submit(mina, draft)).status, 409, 'a stale submit');
    assert.deepEqual(saved.selfReport, report);
    assert.equal((await call('DELETE', `/${draft.id}`, mina)).status, 204);
    assert.equal((await start(mina)).status, 201, 'the year can start again');
  });

  test('a return needs a note, clears the reviews and keeps the draft', async () => {
    const uma = await person('Faculty');
    const sent = await submitted(uma);
    const reviewed = (await review(hod, sent, complete)).data;
    assert.equal(
      (await review(principal, reviewed, { action: 'RETURN' })).status,
      400,
    );
    const back = await review(principal, reviewed, sendBack);
    assert.equal(back.data.status, 'DRAFT');
    const row = await t.prisma.appraisal.findUniqueOrThrow({
      where: { id: sent.id },
    });
    for (const field of [
      'facts',
      'scoring',
      'hodReview',
      'hodReviewedById',
      'hodReviewedAt',
      'hodConfidentialScore',
      'hodConfidentialNote',
      'finalReview',
      'finalConfidentialScore',
      'finalConfidentialNote',
    ] as const)
      assert.equal(row[field], null, field);
    const mine = (await call('GET', `/${sent.id}`, uma)).data;
    assert.equal(mine.returnNote, sendBack.note);
    assert.equal((await call('GET', `/${sent.id}/review`, hod)).status, 403);
    assert.equal(
      (await call('DELETE', `/${sent.id}`, uma)).status,
      409,
      'it was submitted once',
    );
    const again = await submit(uma, mine);
    assert.equal(again.data.status, 'PENDING_HOD');
    assert.equal(again.data.returnNote, null);
    const stale = await review(hod, sent, complete);
    assert.equal(stale.status, 409, 'it waits again, but this is the old one');
    assert.equal(stale.error.code, 'APPRAISAL_CHANGED');
    assert.equal((await review(hod, again.data, sendBack)).status, 200);
  });

  test('two reviews at once: one is kept', async () => {
    const teacher = await person('Faculty');
    const sent = await submitted(teacher);
    const results = await Promise.all([
      review(hod, sent, complete),
      review(principal, sent, { ...complete, withoutHod: true }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await review(principal, sent, complete)).status, 409);
    assert.equal(
      (await t.prisma.auditLog.count({
        where: { resourceId: sent.id, action: { startsWith: 'appraisal.re' } },
      })) +
        (await t.prisma.auditLog.count({
          where: { resourceId: sent.id, action: 'appraisal.finalise' },
        })),
      1,
    );
  });

  test('nobody reviews their own; an HOD’s goes straight to the Principal', async () => {
    // A second HOD login in the department does not change that.
    const second = await person('HOD');
    const own = await submitted(hod);
    assert.equal(own.status, 'PENDING_PRINCIPAL');
    assert.equal((await review(hod, own, complete)).status, 403);
    assert.equal((await call('GET', `/${own.id}/review`, hod)).status, 403);
    assert.equal((await call('GET', `/${own.id}/review`, second)).status, 403);
    assert.equal((await review(second, own, complete)).status, 409);

    // Promoted to Principal after submitting: still not their own reviewer.
    const role = await t.prisma.role.findUniqueOrThrow({
      where: { name: 'Principal' },
    });
    const rise = await person('Faculty');
    const theirs = await submitted(rise);
    await t.prisma.user.update({
      where: { employeeId: rise.id },
      data: { roleId: role.id },
    });
    assert.equal((await review(rise, theirs, complete)).status, 403);
    assert.equal((await call('GET', `/${theirs.id}/review`, rise)).status, 403);
    await t.prisma.user.updateMany({
      where: { employeeId: { in: [second.id, rise.id] } },
      data: { status: 'INACTIVE' },
    });
  });

  test('without an HOD, or over the HOD after confirming, the Principal decides', async () => {
    const alone = await person('Faculty', 'APRC');
    const direct = await submitted(alone);
    assert.equal(direct.status, 'PENDING_PRINCIPAL');
    assert.equal((await review(principal, direct, complete)).status, 200);

    const teacher = await person('Faculty');
    const sent = await submitted(teacher);
    const unconfirmed = await review(principal, sent, complete);
    assert.equal(unconfirmed.status, 409);
    assert.equal(unconfirmed.error.code, 'HOD_NOT_REVIEWED');
    const done = await review(principal, sent, {
      ...complete,
      withoutHod: true,
    });
    assert.equal(done.data.status, 'FINAL');
    const opened = await call('GET', `/${sent.id}/review`, principal);
    assert.equal(opened.data.hodReview, null);
    assert.equal((await call('GET', `/${sent.id}/review`, hod)).status, 403);
  });

  test('a new HOD and a new department’s HOD cannot open an earlier review', async () => {
    const teacher = await person('Faculty');
    const sent = await submitted(teacher);
    assert.equal(
      (await call('GET', `/${sent.id}/review`, otherHod)).status,
      403,
    );
    assert.equal((await review(otherHod, sent, complete)).status, 403);
    await review(hod, sent, complete);
    const path = `/${sent.id}/review`;
    assert.equal((await call('GET', path, hod)).status, 200);

    const successor = await person('HOD');
    assert.equal((await call('GET', path, successor)).status, 403);
    await t.prisma.employee.update({
      where: { id: teacher.id },
      data: { departmentId: departments[1]! },
    });
    assert.equal((await call('GET', path, otherHod)).status, 403);
    assert.equal((await call('GET', path, hod)).status, 403, 'moved away');
    for (const who of [teacher, hr, reader, superAdmin, clerk])
      assert.equal((await call('GET', path, who)).status, 403);
  });

  test('marks above the maximum, or not in halves, are refused', async () => {
    const teacher = await person('Faculty');
    const sent = await submitted(teacher);
    for (const change of [
      { marks: { ...marks, teaching: 25.5 } },
      { marks: { ...marks, society: 5.3 } },
      { confidentialScore: 10.5 },
      { confidentialScore: undefined },
    ])
      assert.equal(
        (await review(hod, sent, { ...complete, ...change })).status,
        400,
      );
  });

  test('the confidential report appears nowhere else', async () => {
    const teacher = await person('Faculty');
    const sent = await submitted(teacher);
    const first = await review(hod, sent, complete);
    const last = await review(principal, first.data, complete);
    const places = [first.text, last.text];
    for (const who of [teacher, hod, principal, hr]) {
      places.push((await call('GET', `/${sent.id}`, who)).text);
      const list = await call('GET', '?pageSize=100', who);
      assert.equal(list.status, 200);
      assert.ok(list.text.includes(sent.id));
      places.push(list.text);
    }
    for (const who of [superAdmin, clerk]) {
      assert.equal((await call('GET', '', who)).status, 403);
      assert.equal((await call('GET', `/${sent.id}`, who)).status, 403);
    }
    assert.equal((await call('GET', `/${sent.id}`, reader)).status, 404);
    places.push(
      JSON.stringify(
        await t.prisma.auditLog.findMany({ where: { resourceId: sent.id } }),
      ),
      JSON.stringify(
        await t.prisma.notification.findMany({
          where: { kind: { startsWith: 'appraisal' } },
        }),
      ),
    );
    for (const place of places) {
      assert.ok(!place.includes(SECRET), place);
      assert.ok(!/76\.5|onfidentialScore|onfidentialNote|OutOf100/.test(place));
    }
    // Everyone who has to act was told, without marks.
    const told = await t.prisma.notification.findMany({
      where: { user: { employeeId: teacher.id } },
    });
    assert.deepEqual(
      told.map((n) => n.kind),
      ['appraisal.final'],
    );
  });

  test('the facts are for that year and do not change after submitting', async (test) => {
    const teacher = await person('Faculty');
    const { prisma } = t;
    // Absences are worked out only from the attendance start date.
    const settings = await prisma.attendanceSettings.findFirst();
    await prisma.attendanceSettings.deleteMany();
    await prisma.attendanceSettings.create({
      data: { attendanceStartDate: new Date('2024-07-01') },
    });
    test.after(async () => {
      await prisma.attendanceSettings.deleteMany();
      if (settings) await prisma.attendanceSettings.create({ data: settings });
    });
    const employeeId = teacher.id;
    const paper = (title: string, y: number) => ({
      employeeId,
      title,
      type: 'JOURNAL' as const,
      venue: 'IJCA',
      year: y,
    });
    await prisma.publication.createMany({
      data: [paper('Before', 2023), paper('Inside', 2025)],
    });
    await prisma.attendance.createMany({
      data: ['2024-06-30', '2024-07-01', '2025-06-30', '2025-07-01'].map(
        (date) => ({ employeeId, date: new Date(date) }),
      ),
    });
    const training = (title: string, endDate: string) => ({
      employeeId,
      title,
      organiser: 'VTU',
      mode: 'ONLINE' as const,
      startDate: new Date(endDate),
      endDate: new Date(endDate),
      duration: 1,
      durationUnit: 'DAYS' as const,
    });
    await prisma.trainingRecord.createMany({
      data: [training('In', '2025-01-10'), training('Out', '2025-07-02')],
    });

    const draft = (await start(teacher)).data;
    assert.equal(draft.facts.publications.length, 1, 'shown beside the form');
    const { facts, id } = (
      await submit(teacher, (await save(teacher, draft)).data)
    ).data;
    assert.equal(facts.attendance.PRESENT, 2);
    assert.ok(
      facts.attendance.ABSENT > 0,
      'working days nobody recorded count as absent',
    );
    assert.deepEqual(
      facts.publications.map((p: { title: string }) => p.title),
      ['Inside'],
    );
    assert.deepEqual(
      facts.trainings.map((p: { title: string }) => p.title),
      ['In'],
    );
    assert.deepEqual(facts.weeklyHours, {
      theoryHours: 0,
      labHours: 0,
      totalHours: 0,
    });
    assert.equal(facts.examDuties, 0);
    assert.deepEqual(facts.completedWork, []);

    await prisma.publication.deleteMany({ where: { employeeId } });
    await prisma.academicYear.update({
      where: { id: year },
      data: { name: 'Appraisal renamed' },
    });
    const later = (await call('GET', `/${id}`, teacher)).data;
    assert.deepEqual(later.facts, facts);
    assert.equal(later.year.name, 'Appraisal past');
    await prisma.academicYear.update({
      where: { id: year },
      data: { name: 'Appraisal past' },
    });
  });

  test('lists follow scope, and "not started" counts only those who can start', async () => {
    const teacher = await person('Faculty', 'APRB');
    const late = await person('Faculty', 'APRB');
    await t.prisma.employee.update({
      where: { id: late.id },
      data: {
        joiningDate: new Date(Date.UTC(new Date().getUTCFullYear() + 3, 0)),
      },
    });
    await person('Faculty', 'APRB', 'Office Assistant');
    const team = async (who: Person, more = '') =>
      call('GET', `?view=team&academicYearId=${openYear}${more}`, who);
    // The teacher who moved here earlier, and this one.
    const before = (await team(otherHod)).meta.notStarted;
    const sent = await submitted(teacher, openYear);
    assert.equal((await team(otherHod)).meta.notStarted, before - 1);
    const rows = await team(otherHod, '&status=PENDING_HOD');
    assert.deepEqual(
      rows.data.map((r: { id: string }) => r.id),
      [sent.id],
    );
    assert.equal(rows.data[0].reviewedByMe, false);
    assert.equal(rows.meta.total, 1);
    assert.equal((await team(hod)).data.length, 0, 'another department');
    assert.equal((await team(reader)).data.length, 0);
    const mine = await call('GET', '?view=mine', teacher);
    assert.equal(mine.data.length, 1);
    assert.equal(
      (await call('GET', '?view=team', otherHod)).meta.notStarted,
      null,
      'needs a year',
    );
  });
});
