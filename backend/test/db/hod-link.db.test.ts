// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { EmailService } from '../../src/modules/email/email.service.js';
import { createSignupService } from '../../src/modules/signup/signup.service.js';
import {
  signupSchema,
  type SignupInput,
} from '../../src/modules/signup/signup.schema.js';
import { startTestApp } from './helpers.js';

const LINK = '/account-requests/hod-link';

describe('HOD link (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let admin: { id: string; token: string };
  let hr: { id: string; token: string };
  let adminUserId: string;
  let departmentId: number;
  let otherDepartmentId: number;
  let headsBefore: { id: number; hodEmployeeId: string | null }[] = [];
  let base: SignupInput;
  let code = '';
  const notices: { body: string; link: string | undefined }[] = [];
  const mailbox: EmailService = {
    isConfigured: () => true,
    send: async () => ({ id: 'x' }),
    sendPasswordReset: async () => ({ id: 'x' }),
    async sendCode(_to, otp) {
      code = otp;
      return { id: 'x' };
    },
    async sendNotification(_to, _title, body, link) {
      notices.push({ body, link });
      return { id: 'x' };
    },
    sendNotifications: async () => {},
  };
  const service = () =>
    createSignupService(
      t.prisma,
      {
        SIGNUP_ENABLED: true,
        JWT_ACCESS_SECRET: 'a'.repeat(32),
        PASSWORD_RESET_DAILY_LIMIT: 80,
      },
      mailbox,
    );
  const isError = (expected: string) => (error: unknown) =>
    (error as { code?: string }).code === expected;
  const token = async () => (await service().createHodLink(adminUserId)).token;
  async function confirmed(name: string, hodToken?: string) {
    const { requestId } = await service().request(
      { ...base, email: `${name}@hodlink.test`, hodToken },
      'ip',
    );
    await service().verify(requestId, code, 'ip');
    return requestId;
  }
  const approval = () => ({
    firstName: 'Head',
    lastName: 'Person',
    phone: base.phone,
    departmentId,
    designationId: base.designationId!,
    employmentType: 'PERMANENT' as const,
    joiningDate: '2019-07-01',
    biometricPin: null,
  });
  const asHod = (replacesHodId: string | null = null) => ({
    asHod: true,
    hodDepartmentId: departmentId,
    replacesHodId,
  });
  const headOf = async (id: number) =>
    (await t.prisma.department.findUniqueOrThrow({ where: { id } }))
      .hodEmployeeId;
  const roleOf = async (employeeId: string) =>
    (
      await t.prisma.user.findUniqueOrThrow({
        where: { employeeId },
        include: { role: true },
      })
    ).role.name;

  /** Leaves the shared database as the other files expect it. */
  async function cleanUp() {
    for (const { id, hodEmployeeId } of headsBefore)
      await t.prisma.department.update({
        where: { id },
        data: { hodEmployeeId },
      });
    const where = { email: { endsWith: '@hodlink.test' } };
    await t.prisma.user.deleteMany({ where });
    await t.prisma.employeeServiceEvent.deleteMany({
      where: { employee: where },
    });
    await t.prisma.employee.deleteMany({ where });
    await t.prisma.accountRequest.deleteMany();
    await t.prisma.passwordResetThrottle.deleteMany();
    await t.prisma.institutionConfig.deleteMany({
      where: { id: { in: ['signup', 'hod-link'] } },
    });
  }

  before(async () => {
    t = await startTestApp();
    admin = await t.person({
      key: 'hladmin',
      role: 'Super Admin',
      code: 'HL-ADM-001',
      department: 'ADMIN',
      designation: 'System Administrator',
    });
    hr = await t.person({
      key: 'hlhr',
      role: 'HR Admin',
      code: 'HL-ADM-002',
      department: 'ADMIN',
      designation: 'Assistant Registrar / HR Officer',
    });
    adminUserId = (
      await t.prisma.user.findUniqueOrThrow({
        where: { employeeId: admin.id },
      })
    ).id;
    departmentId = await t.department('MBA');
    otherDepartmentId = await t.department('ECE');
    headsBefore = await t.prisma.department.findMany({
      where: { id: { in: [departmentId, otherDepartmentId] } },
      select: { id: true, hodEmployeeId: true },
    });
    base = {
      firstName: 'Head',
      lastName: 'Person',
      email: '',
      phone: '9876501234',
      departmentId,
      designationId: await t.designation('Professor'),
      password: 'ChosenPassword123!',
    };
  });
  beforeEach(async () => {
    notices.length = 0;
    await cleanUp();
    await t.prisma.department.update({
      where: { id: departmentId },
      data: { hodEmployeeId: null },
    });
  });
  after(async () => {
    try {
      await cleanUp();
    } finally {
      await t.stop();
    }
  });

  test('approving makes the login, the HOD role and the department head together', async () => {
    const id = await confirmed('first', await token());
    assert.equal((await service().list())[0]?.forHod, true);
    const { employeeId } = await service().approve(
      adminUserId,
      id,
      approval(),
      asHod(),
    );
    assert.equal(await roleOf(employeeId), 'HOD');
    assert.equal(await headOf(departmentId), employeeId);
  });

  test('the HOD form needs no designation; the approver gives the real one', async () => {
    const hodToken = await token();
    const { designationId, ...withoutTitle } = base;
    const send = (more: object) =>
      signupSchema.safeParse({
        ...withoutTitle,
        email: 'untitled@hodlink.test',
        ...more,
      });
    assert.equal(send({}).success, false, 'the ordinary form still asks');
    const { requestId } = await service().request(
      send({ hodToken }).data!,
      'ip',
    );
    await service().verify(requestId, code, 'ip');
    const list = await t.request('GET', '/account-requests', admin.token);
    assert.equal(list.data[0].designation.id, 0);
    const { employeeId } = await service().approve(
      adminUserId,
      requestId,
      approval(),
      asHod(),
    );
    const saved = await t.prisma.employee.findUniqueOrThrow({
      where: { id: employeeId },
    });
    assert.equal(saved.designationId, designationId);
  });

  test('an approver can still give someone from the link an ordinary login', async () => {
    const id = await confirmed('forwarded', await token());
    const { employeeId } = await service().approve(
      adminUserId,
      id,
      approval(),
      {
        asHod: false,
      },
    );
    assert.equal(await roleOf(employeeId), 'Faculty');
    assert.equal(await headOf(departmentId), null);
  });

  test('approving must say whether they become HOD, and only for link requests', async () => {
    const fromLink = await confirmed('nochoice', await token());
    const ordinary = await confirmed('ordinary');
    const send = (id: string, more = {}) =>
      t.request('POST', `/account-requests/${id}/approve`, admin.token, {
        ...approval(),
        ...more,
      });
    assert.equal((await send(fromLink)).status, 400);
    assert.equal((await send(ordinary, asHod())).status, 400);
    assert.equal((await service().list()).length, 2, 'both still wait');
    assert.equal((await send(fromLink, asHod())).status, 201);
    assert.equal((await send(ordinary)).status, 201);
  });

  test('a head is replaced only when the approver saw who it was', async () => {
    const link = await token();
    const first = await service().approve(
      adminUserId,
      await confirmed('old', link),
      approval(),
      asHod(),
    );
    const id = await confirmed('new', link);
    await assert.rejects(
      service().approve(adminUserId, id, approval(), asHod()),
      isError('HOD_CHANGED'),
    );
    assert.equal(await headOf(departmentId), first.employeeId);
    assert.equal(
      await t.prisma.employee.count({
        where: { email: 'new@hodlink.test' },
      }),
      0,
      'nothing is half done',
    );
    const second = await service().approve(
      adminUserId,
      id,
      approval(),
      asHod(first.employeeId),
    );
    assert.equal(await headOf(departmentId), second.employeeId);
    assert.equal(await roleOf(first.employeeId), 'HOD', 'their login is kept');
  });

  test('two approvals at once make only one head', async () => {
    const link = await token();
    const ids: string[] = [];
    // Already in the staff list, so they can't clash over a new employee code.
    for (const name of ['race1', 'race2']) {
      await t.prisma.employee.create({
        data: {
          employeeCode: `HL-${name}`,
          firstName: name,
          lastName: 'Head',
          email: `${name}@hodlink.test`,
          departmentId,
          designationId: base.designationId!,
          employmentType: 'PERMANENT',
          joiningDate: new Date('2015-01-01'),
        },
      });
      ids.push(await confirmed(name, link));
    }
    const results = await Promise.allSettled(
      ids.map((id) => service().approve(adminUserId, id, undefined, asHod())),
    );
    const refused = results.filter((r) => r.status === 'rejected');
    assert.equal(refused.length, 1);
    assert.ok(isError('HOD_CHANGED')(refused[0]!.reason));
    assert.equal((await service().list()).length, 1);
  });

  test('someone in the staff list heads their own department, not an old one', async () => {
    const employee = await t.prisma.employee.create({
      data: {
        employeeCode: 'HL-MBA-001',
        firstName: 'Listed',
        lastName: 'Head',
        email: 'listed@hodlink.test',
        departmentId,
        designationId: base.designationId!,
        employmentType: 'PERMANENT',
        joiningDate: new Date('2015-01-01'),
      },
    });
    await t.prisma.department.update({
      where: { id: otherDepartmentId },
      data: { hodEmployeeId: employee.id },
    });
    base = { ...base, designationId: undefined };
    const id = await confirmed('listed', await token()).finally(() => {
      base = { ...base, designationId: employee.designationId };
    });
    assert.equal(
      (await service().list())[0]?.designation.name,
      'Professor',
      'from their staff record',
    );
    await assert.rejects(
      service().approve(adminUserId, id, undefined, {
        ...asHod(),
        hodDepartmentId: otherDepartmentId,
      }),
      isError('HOD_CHANGED'),
      'the approver was shown another department',
    );
    const approved = await t.request(
      'POST',
      `/account-requests/${id}/approve`,
      admin.token,
      asHod(),
    );
    assert.equal(approved.status, 201);
    assert.equal(await headOf(departmentId), employee.id);
    assert.equal(await headOf(otherDepartmentId), null);
    assert.equal(await roleOf(employee.id), 'HOD');
    const audited = await t.prisma.auditLog.findMany({
      where: {
        action: 'department.update',
        resourceId: { in: [String(departmentId), String(otherDepartmentId)] },
        actorUserId: adminUserId,
      },
      orderBy: { createdAt: 'desc' },
      take: 2,
    });
    assert.deepEqual(
      new Set(audited.map((row) => row.resourceId)),
      new Set([String(departmentId), String(otherDepartmentId)]),
      'losing the old post is on record too',
    );
  });

  test('a refused HOD is told to use the HOD link again', async () => {
    const id = await confirmed('refused', await token());
    await service().reject(adminUserId, id, 'Wrong department.');
    assert.match(notices[0]!.body, /open the HOD link again/);
    assert.equal(notices[0]!.link, undefined);
  });

  test('the link replaces an ordinary request, and explains an existing login', async () => {
    await confirmed('waiting');
    const link = await token();
    // Codes for one address are a minute apart.
    await t.prisma.passwordResetThrottle.deleteMany();
    const id = await confirmed('waiting', link);
    const waiting = await service().list();
    assert.deepEqual(
      waiting.map((row) => [row.id, row.forHod]),
      [[id, true]],
    );
    await service().approve(adminUserId, id, approval(), { asHod: false });
    await t.prisma.passwordResetThrottle.deleteMany();
    await assert.rejects(confirmed('waiting', link), (error: Error) =>
      /change its role to HOD/.test(error.message),
    );
  });

  test('works while the public page is closed, and stops when old, replaced or turned off', async () => {
    await t.prisma.institutionConfig.create({
      data: { id: 'signup', settings: { open: false } },
    });
    const first = await token();
    assert.equal((await service().options(first)).enabled, true);
    assert.equal((await service().options()).enabled, false);
    await assert.rejects(confirmed('shut'), isError('SIGNUP_UNAVAILABLE'));

    const second = await token();
    await assert.rejects(
      service().options(first),
      isError('HOD_LINK_EXPIRED'),
      'a new link ends the old one',
    );
    await assert.rejects(
      confirmed('stale', first),
      isError('HOD_LINK_EXPIRED'),
    );
    const row = await t.prisma.institutionConfig.findUniqueOrThrow({
      where: { id: 'hod-link' },
    });
    const { seed } = row.settings as { seed: string };
    await t.prisma.institutionConfig.update({
      where: { id: 'hod-link' },
      data: { settings: { seed, expiresAt: new Date().toISOString() } },
    });
    await assert.rejects(
      service().options(second),
      isError('HOD_LINK_EXPIRED'),
      'seven days are over',
    );
    assert.equal(await service().hodLink.read(), null);

    const third = await token();
    await service().hodLink.turnOff(adminUserId);
    await assert.rejects(service().options(third), isError('HOD_LINK_EXPIRED'));
  });

  test('only the Principal and Super Admin manage the link, and it is never saved', async () => {
    for (const method of ['GET', 'POST', 'DELETE'] as const) {
      assert.equal((await t.request(method, LINK)).status, 401);
      assert.equal((await t.request(method, LINK, hr.token)).status, 403);
    }
    const link = await token();
    const saved = JSON.stringify([
      await t.prisma.institutionConfig.findMany(),
      await t.prisma.auditLog.findMany({
        where: { action: { startsWith: 'hod_link' } },
      }),
    ]);
    assert.ok(saved.includes('hod_link.create'));
    assert.ok(!saved.includes(link));
    assert.equal((await t.request('DELETE', LINK, admin.token)).status, 204);
    assert.equal((await t.request('GET', LINK, admin.token)).data, null);
    const bad = await t.request('POST', '/auth/signup/hod-options', undefined, {
      token: 'short',
    });
    assert.equal(bad.status, 400);
  });
});
