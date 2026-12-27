// Who takes the HOD step when the department has no HOD, and what an Acting
// HOD may do during their dates (src/modules/departments/acting-hod.ts).
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import { startTestApp } from './helpers.js';

type App = Awaited<ReturnType<typeof startTestApp>>;
type Person = Awaited<ReturnType<App['person']>>;

const DAY_MS = 86_400_000;
const today = campusDay();
const dayFromNow = (days: number) => new Date(today.getTime() + days * DAY_MS);
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** The first Tuesday at least `days` from today. */
function tuesdayAfter(days: number) {
  const from = dayFromNow(days);
  return new Date(from.getTime() + ((9 - from.getUTCDay()) % 7) * DAY_MS);
}

describe('Acting HOD and departments without an HOD (PostgreSQL)', () => {
  let t: App;
  // AH1 has an HOD; AH2 has none.
  let headed: number;
  let headless: number;
  let hod: Person;
  let deputy: Person;
  let teacher: Person;
  let lone: Person;
  let loneDeputy: Person;
  let hr: Person;
  let principal: Person;
  let cl: number;
  let yearId: string;
  let week = 0;

  const department = async (code: string) =>
    (
      await t.prisma.department.create({
        data: { code, name: `${code} department` },
      })
    ).id;

  const delegate = (
    acting: Person,
    departmentId: number,
    from: number,
    to: number,
    status: 'ACTIVE' | 'REVOKED' = 'ACTIVE',
  ) =>
    t.prisma.actingHodDelegation.create({
      data: {
        departmentId,
        hodEmployeeId: hod.id,
        actingEmployeeId: acting.id,
        startDate: dayFromNow(from),
        endDate: dayFromNow(to),
        status,
        createdById: principalUserId,
      },
    });
  let principalUserId: string;

  /** Applies for one day of Casual Leave, a new week each time. */
  const apply = async (who: Person) => {
    const day = iso(tuesdayAfter(14 + 7 * week++));
    const saved = await t.request('POST', '/leave/requests', who.token, {
      leaveTypeId: cl,
      reason: 'Family function',
      startDate: day,
      endDate: day,
    });
    assert.equal(saved.status, 201, saved.error?.message);
    return saved.data;
  };
  /** A request saved before this rule existed: it waits for an HOD. */
  const waiting = async (who: Person, departmentId: number) => {
    const day = tuesdayAfter(14 + 7 * week++);
    return t.prisma.leaveRequest.create({
      data: {
        employeeId: who.id,
        departmentId,
        leaveTypeId: cl,
        startDate: day,
        endDate: day,
        days: 1,
        reason: 'Family function',
        approverRoles: ['HOD', 'HR Admin'],
        pendingRole: 'HOD',
      },
    });
  };
  const queue = async (who: Person) =>
    (
      await t.request('GET', '/leave/requests?awaitingMe=true', who.token)
    ).data.map(({ id }: { id: string }) => id) as string[];
  const approve = (who: Person, id: string) =>
    t.request('PATCH', `/leave/requests/${id}/approve`, who.token, {});
  const alerts = (who: Person, kind: string) =>
    t.prisma.notification.count({
      where: { kind, user: { employeeId: who.id } },
    });
  const session = async (who: Person) =>
    (
      (await (
        await fetch(`${t.base}/auth/me`, {
          headers: { Authorization: `Bearer ${who.token}` },
        })
      ).json()) as {
        user: { role: string; actingHod?: boolean; permissions: string[] };
      }
    ).user;

  before(async () => {
    t = await startTestApp();
    headed = await department('AH1');
    headless = await department('AH2');
    const person = (key: string, role: string, code: string, dept: string) =>
      t.person({
        key: `ah-${key}`,
        role: role as Parameters<App['person']>[0]['role'],
        code: `AH-${code}`,
        department: dept,
      });
    hod = await person('hod', 'HOD', '01', 'AH1');
    deputy = await person('deputy', 'Faculty', '02', 'AH1');
    teacher = await person('teacher', 'Faculty', '03', 'AH1');
    lone = await person('lone', 'Faculty', '04', 'AH2');
    loneDeputy = await person('lonedeputy', 'Faculty', '05', 'AH2');
    hr = await person('hr', 'HR Admin', '06', 'AH1');
    principal = await person('principal', 'Principal', '07', 'AH1');
    principalUserId = (
      await t.prisma.user.findUniqueOrThrow({
        where: { employeeId: principal.id },
      })
    ).id;
    cl = (await t.prisma.leaveType.findUniqueOrThrow({ where: { code: 'CL' } }))
      .id;
    yearId = (
      await t.prisma.academicYear.create({
        data: {
          name: 'acting-hod',
          startDate: dayFromNow(-30),
          endDate: dayFromNow(400),
          semesters: {
            create: {
              name: 'acting-hod semester',
              startDate: dayFromNow(-30),
              endDate: dayFromNow(400),
            },
          },
        },
      })
    ).id;
  });

  beforeEach(() => t.prisma.actingHodDelegation.deleteMany());

  after(async () => {
    const mine = { departmentId: { in: [headed, headless] } };
    const p = t.prisma;
    const users = await p.user.findMany({
      where: { employee: mine },
      select: { id: true },
    });
    await p.actingHodDelegation.deleteMany({ where: mine });
    await p.attendanceCorrection.deleteMany({ where: { employee: mine } });
    await p.attendance.deleteMany({ where: { employee: mine } });
    await p.onDutyRequest.deleteMany({ where: { employee: mine } });
    await p.leaveRequest.deleteMany({ where: mine });
    await p.auditLog.deleteMany({
      where: { actorUserId: { in: users.map(({ id }) => id) } },
    });
    await p.user.deleteMany({ where: { employee: mine } });
    await p.employee.deleteMany({ where: mine });
    await p.department.deleteMany({
      where: { id: { in: [headed, headless] } },
    });
    await p.academicYear.delete({ where: { id: yearId } });
    await t.stop();
  });

  test('leave starts at HR when the department has no HOD, and HR is alerted', async () => {
    const before = await alerts(hr, 'leave.waiting');
    const request = await apply(lone);
    assert.deepEqual(request.approverRoles, ['HR Admin']);
    assert.equal(request.pendingRole, 'HR Admin');
    assert.equal(await alerts(hr, 'leave.waiting'), before + 1);
    const decided = await approve(hr, request.id);
    assert.equal(decided.data.status, 'APPROVED');

    // A department with an HOD is unchanged.
    const usual = await apply(teacher);
    assert.deepEqual(usual.approverRoles, ['HOD', 'HR Admin']);
    assert.equal(usual.pendingRole, 'HOD');
  });

  test('HR takes the HOD step of an old request only when nobody else can', async () => {
    const stuck = await waiting(lone, headless);
    const normal = await waiting(teacher, headed);
    const seen = await queue(hr);
    assert.ok(seen.includes(stuck.id));
    assert.ok(!seen.includes(normal.id));
    assert.equal((await approve(hr, normal.id)).status, 403);

    // An Acting HOD takes the step back.
    const cover = await delegate(loneDeputy, headless, 0, 0);
    assert.ok(!(await queue(hr)).includes(stuck.id));
    assert.equal((await approve(hr, stuck.id)).status, 403);
    await t.prisma.actingHodDelegation.delete({ where: { id: cover.id } });

    const decided = await approve(hr, stuck.id);
    assert.equal(decided.status, 200, decided.error?.message);
    assert.equal(decided.data.status, 'APPROVED');
    assert.equal(decided.data.decisions.length, 1);
    assert.equal(decided.data.decisions[0].role, 'HR Admin');

    // The Principal can still decide any step.
    const other = await waiting(lone, headless);
    assert.equal((await approve(principal, other.id)).data.status, 'APPROVED');
  });

  test('a sole HOD cannot leave their own old request stuck', async () => {
    const own = await waiting(hod, headed);
    assert.ok((await queue(hr)).includes(own.id));
    assert.equal((await approve(hod, own.id)).status, 403);
    assert.equal((await approve(hr, own.id)).data.status, 'APPROVED');
  });

  test('an Acting HOD sees, is alerted for and decides department leave', async () => {
    assert.equal((await session(deputy)).actingHod, undefined);
    await delegate(deputy, headed, 0, 0);
    const me = await session(deputy);
    assert.equal(me.role, 'Faculty');
    assert.equal(me.actingHod, true);
    assert.ok(me.permissions.includes('leave.approve.department'));

    const before = await alerts(deputy, 'leave.waiting');
    const request = await apply(teacher);
    assert.equal(await alerts(deputy, 'leave.waiting'), before + 1);
    assert.ok((await queue(deputy)).includes(request.id));
    const seen = await t.request(
      'GET',
      `/leave/requests/${request.id}`,
      deputy.token,
    );
    assert.equal(seen.data.canDecide, true);

    const decided = await approve(deputy, request.id);
    assert.equal(decided.status, 200, decided.error?.message);
    assert.equal(decided.data.pendingRole, 'HR Admin');
    assert.equal(decided.data.canDecide, false);
    assert.equal(decided.data.decisions[0].role, 'HOD');
    assert.equal(decided.data.decisions[0].decidedBy, 'ah-deputy Test');
    // The HR step is not theirs, nor is another department's request.
    assert.equal((await approve(deputy, request.id)).status, 403);
    const other = await waiting(lone, headless);
    assert.equal((await approve(deputy, other.id)).status, 403);
  });

  test('an Acting HOD reads the private reason only of requests they decide', async () => {
    const maternity = await t.prisma.leaveType.upsert({
      where: { code: 'MATERNITY' },
      create: { code: 'MATERNITY', name: 'Maternity Leave' },
      update: {},
    });
    const request = await waiting(teacher, headed);
    await t.prisma.leaveRequest.update({
      where: { id: request.id },
      data: { leaveTypeId: maternity.id, reason: 'Private detail' },
    });
    await delegate(deputy, headed, 0, 0);
    const seen = await t.request(
      'GET',
      `/leave/requests/${request.id}`,
      deputy.token,
    );
    assert.equal(seen.data.reason, 'Private detail');
  });

  test('an Acting HOD’s own leave skips the HOD step', async () => {
    await delegate(deputy, headed, 0, 3);
    const own = await apply(deputy);
    assert.equal(own.pendingRole, 'HR Admin');
    assert.equal(own.canDecide, false);
    assert.equal((await approve(deputy, own.id)).status, 403);
    assert.equal((await approve(hr, own.id)).data.status, 'APPROVED');
  });

  test('the powers exist only on the dates, while active and in the department', async () => {
    const request = await waiting(teacher, headed);
    const refused = async (why: string) => {
      assert.equal((await approve(deputy, request.id)).status, 403, why);
      assert.equal((await session(deputy)).actingHod, undefined, why);
      await t.prisma.actingHodDelegation.deleteMany();
    };
    await delegate(deputy, headed, 1, 5);
    await refused('not started');
    await delegate(deputy, headed, -5, -1);
    await refused('ended yesterday');
    await delegate(deputy, headed, -1, 1, 'REVOKED');
    await refused('revoked');
    await delegate(deputy, headless, -1, 1);
    await refused('no longer in that department');

    await delegate(deputy, headed, -1, 1);
    assert.equal((await approve(deputy, request.id)).status, 200);
  });

  test('an Acting HOD without a working login does not hold the step', async () => {
    await delegate(loneDeputy, headless, 0, 0);
    const set = (status: 'ACTIVE' | 'INACTIVE') =>
      t.prisma.user.update({
        where: { employeeId: loneDeputy.id },
        data: { status },
      });
    await set('INACTIVE');
    const request = await apply(lone);
    await set('ACTIVE');
    assert.equal(request.pendingRole, 'HR Admin');
  });

  test('an Acting HOD recommends On-Duty; HR decides it only without an HOD', async () => {
    const dutyFor = async (who: Person) => {
      const day = iso(tuesdayAfter(14 + 7 * week++));
      const saved = await t.request('POST', '/on-duty', who.token, {
        category: 'EXTERNAL_EXAMINER',
        title: 'Practical examination',
        description: 'External examiner for practical examinations',
        venue: 'KLE Tech, Hubballi',
        startDate: day,
        endDate: day,
      });
      assert.equal(saved.status, 201, saved.error?.message);
      return saved.data as { id: string; status: string };
    };
    const review = (who: Person, id: string, decision: string) =>
      t.request('POST', `/on-duty/${id}/review`, who.token, {
        decision,
        note: 'Checked',
      });

    await delegate(deputy, headed, 0, 0);
    const before = await alerts(deputy, 'on_duty_applied');
    const duty = await dutyFor(teacher);
    assert.equal(duty.status, 'PENDING');
    assert.equal(await alerts(deputy, 'on_duty_applied'), before + 1);
    assert.equal((await review(hr, duty.id, 'APPROVE')).status, 409);
    const listed = (await t.request('GET', '/on-duty', deputy.token)).data.find(
      ({ id }: { id: string }) => id === duty.id,
    );
    assert.equal(listed.reviewAs, 'RECOMMEND');
    const queueOf = async (who: Person) =>
      (
        await t.request(
          'GET',
          '/on-duty?view=approvals-queue&pageSize=100',
          who.token,
        )
      ).data.map(({ id }: { id: string }) => id) as string[];
    assert.ok((await queueOf(deputy)).includes(duty.id));
    assert.ok(!(await queueOf(hr)).includes(duty.id));
    const recommended = await review(deputy, duty.id, 'RECOMMEND');
    assert.equal(recommended.status, 200, recommended.error?.message);
    assert.equal(recommended.data.hodReviewedBy.name, 'ah-deputy Test');

    const own = await dutyFor(deputy);
    assert.equal(own.status, 'RECOMMENDED');
    assert.ok(!(await queueOf(deputy)).includes(own.id));
    assert.ok((await queueOf(hr)).includes(own.id));
    assert.equal((await review(deputy, own.id, 'REJECT')).status, 403);

    // Saved while the department still had an HOD.
    const old = await dutyFor(lone);
    await t.prisma.onDutyRequest.update({
      where: { id: old.id },
      data: { status: 'PENDING' },
    });
    const forHr = await t.request('GET', `/on-duty/${old.id}`, hr.token);
    assert.equal(forHr.data.reviewAs, 'APPROVE');
    assert.ok((await queueOf(hr)).includes(old.id));
    const approved = await review(hr, old.id, 'APPROVE');
    assert.equal(approved.data.status, 'APPROVED');
  });

  /** Makes every audit row of one action fail while `work` runs. */
  const withFailingAudit = async (
    action: string,
    work: () => Promise<void>,
  ) => {
    const run = (sql: string) => t.prisma.$executeRawUnsafe(sql);
    await run(`CREATE FUNCTION ah_no_audit() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'audit is down'; END $$ LANGUAGE plpgsql`);
    await run(`CREATE TRIGGER ah_no_audit BEFORE INSERT ON audit_logs
      FOR EACH ROW WHEN (NEW.action = '${action}')
      EXECUTE FUNCTION ah_no_audit()`);
    try {
      await work();
    } finally {
      await run('DROP TRIGGER ah_no_audit ON audit_logs');
      await run('DROP FUNCTION ah_no_audit()');
    }
  };
  const appoint = () =>
    t.request('POST', '/acting-hod', hod.token, {
      departmentId: headed,
      actingEmployeeId: deputy.id,
      startDate: iso(dayFromNow(0)),
      endDate: iso(dayFromNow(3)),
    });
  const revoke = (id: string) =>
    t.request('PATCH', `/acting-hod/${id}/revoke`, hod.token);
  const audited = (action: string, resourceId?: string) =>
    t.prisma.auditLog.findMany({ where: { action, resourceId } });

  test('two delegations sent at once leave one, with one audit row', async () => {
    const before = (await audited('acting_hod.create')).length;
    const answers = await Promise.all([appoint(), appoint(), appoint()]);
    assert.deepEqual(
      answers.map(({ status }) => status).sort(),
      [201, 409, 409],
    );
    const saved = answers.find(({ status }) => status === 201)!.data;
    assert.equal(await t.prisma.actingHodDelegation.count(), 1);
    assert.equal((await audited('acting_hod.create')).length, before + 1);
    const [row] = await audited('acting_hod.create', saved.id);
    const after = row!.afterJson as Record<string, unknown>;
    assert.equal(after.actingEmployeeId, deputy.id);
    assert.equal(after.status, 'ACTIVE');
    assert.equal((await appoint()).status, 409, 'overlap');
  });

  test('a delegation is revoked once, with before and after', async () => {
    const { id } = (await appoint()).data;
    const answers = await Promise.all([revoke(id), revoke(id)]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
    assert.equal((await revoke(id)).status, 409);
    const rows = await audited('acting_hod.revoke', id);
    assert.equal(rows.length, 1);
    const statusOf = (json: unknown) => (json as { status: string }).status;
    assert.equal(statusOf(rows[0]!.beforeJson), 'ACTIVE');
    assert.equal(statusOf(rows[0]!.afterJson), 'REVOKED');
  });

  test('without its audit row a delegation is neither made nor revoked', async () => {
    await withFailingAudit('acting_hod.create', async () => {
      assert.equal((await appoint()).status, 500);
    });
    assert.equal(await t.prisma.actingHodDelegation.count(), 0);
    const { id } = (await appoint()).data;
    await withFailingAudit('acting_hod.revoke', async () => {
      assert.equal((await revoke(id)).status, 500);
    });
    const row = await t.prisma.actingHodDelegation.findUniqueOrThrow({
      where: { id },
    });
    assert.equal(row.status, 'ACTIVE');
  });

  test('an Acting HOD decides attendance corrections', async () => {
    const correct = async (who: Person, back: number) => {
      const saved = await t.request(
        'POST',
        '/attendance/corrections',
        who.token,
        {
          date: iso(dayFromNow(-back)),
          requestedCheckIn: `${iso(dayFromNow(-back))}T03:30:00.000Z`,
          requestedStatus: 'PRESENT',
          reason: 'The machine did not record my scan',
        },
      );
      assert.equal(saved.status, 201, saved.error?.message);
      return saved.data as { id: string };
    };
    const list = async (query = '') =>
      (
        await t.request('GET', `/attendance/corrections${query}`, deputy.token)
      ).data.map(({ id }: { id: string }) => id) as string[];
    const review = (id: string) =>
      t.request('PATCH', `/attendance/corrections/${id}`, deputy.token, {
        status: 'APPROVED',
      });

    const first = await correct(teacher, 3);
    assert.deepEqual(await list(), []);
    assert.equal((await review(first.id)).status, 403);

    await delegate(deputy, headed, 0, 0);
    const before = await alerts(deputy, 'attendance.correction.requested');
    await correct(teacher, 4);
    assert.equal(
      await alerts(deputy, 'attendance.correction.requested'),
      before + 1,
    );
    assert.ok((await list()).includes(first.id));
    const own = await correct(deputy, 3);
    assert.deepEqual(await list(`?employeeId=${deputy.id}`), [own.id]);
    assert.equal((await review(own.id)).status, 403);
    assert.equal((await review(first.id)).status, 200);
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { resourceId: first.id },
      orderBy: { createdAt: 'desc' },
    });
    const me = await t.prisma.user.findUniqueOrThrow({
      where: { employeeId: deputy.id },
    });
    assert.equal(audit.actorUserId, me.id);
  });

  test('an Acting HOD gets no other HOD power', async () => {
    const plain = (await session(deputy)).permissions;
    await delegate(deputy, headed, 0, 0);
    const acting = (await session(deputy)).permissions;
    assert.deepEqual(
      acting.filter((key) => !plain.includes(key)).sort(),
      [
        'attendance_correction.approve.department',
        'leave.approve.department',
        'leave.read.department',
        'on_duty.approve.department',
        'on_duty.read.department',
      ].sort(),
    );
    const day = iso(today);
    const attendance = await t.request(
      'GET',
      `/attendance?date=${day}&employeeId=${teacher.id}`,
      deputy.token,
    );
    assert.ok(
      attendance.data.every(
        (row: { employeeId: string }) => row.employeeId === deputy.id,
      ),
    );
    for (const [method, path] of [
      ['POST', '/users'],
      ['GET', '/account-requests'],
      ['GET', '/reports/summary'],
      ['POST', '/acting-hod'],
      ['GET', '/appraisals/550e8400-e29b-41d4-a716-446655440000/review'],
      ['POST', '/exits/550e8400-e29b-41d4-a716-446655440000/decision'],
    ] as const) {
      const { status } = await t.request(
        method,
        path,
        deputy.token,
        method === 'GET' ? undefined : {},
      );
      assert.equal(status, 403, `${method} ${path}`);
    }
  });

  test('a delegation past its last day is shown as ended', async () => {
    await delegate(deputy, headed, -5, -1);
    await delegate(deputy, headed, 0, 1);
    await delegate(deputy, headed, 5, 6);
    const { data } = await t.request('GET', '/acting-hod', principal.token);
    const byStart = new Map(
      data.map((row: { startDate: string; status: string }) => [
        row.startDate.slice(0, 10),
        row.status,
      ]),
    );
    assert.equal(byStart.get(iso(dayFromNow(-5))), 'EXPIRED');
    assert.equal(byStart.get(iso(today)), 'ACTIVE');
    assert.equal(byStart.get(iso(dayFromNow(5))), 'UPCOMING');
  });

  test('only those concerned read why an HOD is away', async () => {
    const saved = await delegate(deputy, headed, 0, 0);
    await t.prisma.actingHodDelegation.update({
      where: { id: saved.id },
      data: { reason: 'Private reason' },
    });
    const reasonFor = async (who: Person) => {
      const { data } = await t.request('GET', '/acting-hod', who.token);
      const row = data.find(({ id }: { id: string }) => id === saved.id);
      assert.equal(row.actingEmployee.id, deputy.id);
      return row.reason as string | null;
    };
    for (const who of [hod, deputy, hr, principal])
      assert.equal(await reasonFor(who), 'Private reason');
    for (const who of [teacher, lone]) assert.equal(await reasonFor(who), null);
  });
});
