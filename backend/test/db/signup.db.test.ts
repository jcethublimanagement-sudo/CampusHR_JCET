// Runs only through `npm run test:db` (see test/db/run.ts).
import { RelayMailError } from '../../src/modules/auth/password-reset.mail.js';
import assert from 'node:assert/strict';
import { campusDay } from '../../src/common/campus-time.js';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { EmailService } from '../../src/modules/email/email.service.js';
import { createSignupService } from '../../src/modules/signup/signup.service.js';
import {
  createPasswordResetService,
  dailyShares,
  deliverResetMail,
  reserve,
} from '../../src/modules/auth/password-reset.service.js';
import type { SignupInput } from '../../src/modules/signup/signup.schema.js';
import { startTestApp } from './helpers.js';

const chosen = 'ChosenPassword123!';

describe('create account (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let admin: Person, hr: Person;
  let adminUserId: string;
  let base: SignupInput;
  const codes: { to: string; otp: string }[] = [];
  const notices: { to: string; title: string; body: string }[] = [];
  const alerts: string[] = [];
  let mailIsDown: boolean | Error = false;
  const mailbox: EmailService = {
    isConfigured: () => true,
    send: async () => ({ id: 'x' }),
    sendPasswordReset: async () => ({ id: 'x' }),
    async sendCode(to, otp) {
      if (mailIsDown)
        throw mailIsDown === true ? new Error('down') : mailIsDown;
      codes.push({ to, otp });
      return { id: 'x' };
    },
    async sendNotification(to, title, body) {
      notices.push({ to, title, body });
      return { id: 'x' };
    },
    sendNotifications: async () => {},
  };
  const service = (settings: { enabled?: boolean; limit?: number } = {}) =>
    createSignupService(
      t.prisma,
      {
        SIGNUP_ENABLED: settings.enabled ?? true,
        JWT_ACCESS_SECRET: 'a'.repeat(32),
        PASSWORD_RESET_DAILY_LIMIT: settings.limit ?? 80,
      },
      mailbox,
      {
        notifyRole: async (role) => void alerts.push(role),
        notifyEmployee: async () => {},
      },
    );
  const details = (email: string, more: Partial<SignupInput> = {}) => ({
    ...base,
    email,
    ...more,
  });
  /** Signs up and confirms the email; returns the request's id. */
  async function confirmed(email: string, more?: Partial<SignupInput>) {
    const { requestId } = await service().request(details(email, more), 'ip');
    await service().verify(requestId, codes.at(-1)!.otp, 'ip');
    return requestId;
  }
  const approval = (more = {}) => ({
    firstName: 'Asha',
    lastName: 'Rao',
    phone: base.phone,
    departmentId: base.departmentId,
    designationId: base.designationId!,
    employmentType: 'PERMANENT' as const,
    joiningDate: '2019-07-01',
    biometricPin: null,
    ...more,
  });
  const signIn = async (identifier: string) =>
    (
      await fetch(`${t.base}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password: chosen }),
      })
    ).status;
  const isError = (code: string) => (error: unknown) =>
    (error as { code?: string }).code === code;

  before(async () => {
    t = await startTestApp();
    admin = await t.person({
      key: 'suadmin',
      role: 'Super Admin',
      code: 'SU-ADM-001',
      department: 'ADMIN',
      designation: 'System Administrator',
    });
    hr = await t.person({
      key: 'suhr',
      role: 'HR Admin',
      code: 'SU-ADM-002',
      department: 'ADMIN',
      designation: 'Assistant Registrar / HR Officer',
    });
    adminUserId = (
      await t.prisma.user.findUniqueOrThrow({
        where: { employeeId: admin.id },
      })
    ).id;
    base = {
      firstName: 'Asha',
      lastName: 'Rao',
      email: '',
      phone: '9876543210',
      departmentId: await t.department('MBA'),
      designationId: await t.designation('Assistant Professor'),
      password: chosen,
    };
  });
  beforeEach(async () => {
    codes.length = notices.length = alerts.length = 0;
    mailIsDown = false;
    await t.prisma.accountRequest.deleteMany();
    await t.prisma.institutionConfig.deleteMany({
      where: { id: { in: ['signup', 'hod-link'] } },
    });
    await t.prisma.passwordResetThrottle.deleteMany();
    // Files share one database: password-reset leaves unsent emails behind.
    await t.prisma.passwordResetChallenge.deleteMany();
  });
  after(() => t.stop());

  test('approval creates the record, the code and an ordinary login together', async () => {
    const { requestId } = await service().request(
      details('signup-asha@jcet.test'),
      'ip',
    );
    assert.equal(codes[0]?.to, 'signup-asha@jcet.test');
    assert.deepEqual(await service().list(), [], 'hidden until confirmed');
    await service().verify(requestId, codes[0]!.otp, 'ip');
    assert.deepEqual(alerts, ['Super Admin', 'Principal']);
    assert.equal(
      await signIn('signup-asha@jcet.test'),
      401,
      'not before approval',
    );

    const [waiting] = await service().list();
    assert.equal(waiting?.email, 'signup-asha@jcet.test');
    assert.ok(!JSON.stringify(waiting).includes('$2'), 'no password hash');

    const result = await service().approve(
      adminUserId,
      requestId,
      approval({ biometricPin: 'SU77' }),
    );
    assert.match(result.employeeCode, /^JCET-MBA-\d{3}$/);
    const saved = await t.prisma.employee.findUniqueOrThrow({
      where: { id: result.employeeId },
      include: { user: { include: { role: true } }, serviceEvents: true },
    });
    assert.equal(saved.user?.role.name, 'Faculty');
    assert.equal(saved.biometricPin, 'SU77');
    assert.equal(saved.joiningDate.toISOString().slice(0, 10), '2019-07-01');
    assert.equal(saved.serviceEvents[0]?.kind, 'JOINED');
    assert.equal(await signIn('signup-asha@jcet.test'), 200);
    assert.equal(await signIn(result.employeeCode), 200);
    // The approval itself sends no email, which leaves the day's emails for codes.
    assert.equal(notices.length, 0);
    await assert.rejects(
      service().approve(adminUserId, requestId, approval()),
      isError('NOT_FOUND'),
    );
  });

  test('a blank joining date becomes the approval day', async () => {
    const requestId = await confirmed('undated@jcet.test');
    const { employeeId } = await service().approve(
      adminUserId,
      requestId,
      approval({ joiningDate: null }),
    );
    const saved = await t.prisma.employee.findUniqueOrThrow({
      where: { id: employeeId },
      include: { serviceEvents: true },
    });
    assert.deepEqual(saved.joiningDate, campusDay());
    assert.deepEqual(saved.serviceEvents[0]?.effectiveDate, campusDay());
    // Later files rank every active faculty member.
    await t.prisma.employee.update({
      where: { id: employeeId },
      data: { status: 'ARCHIVED' },
    });
  });

  test('someone already in the staff list only gets a login', async () => {
    const employee = await t.prisma.employee.create({
      data: {
        employeeCode: 'SU-LIB-001',
        firstName: 'Listed',
        lastName: 'Person',
        email: 'listed@jcet.test',
        departmentId: await t.department('ADMIN'),
        designationId: await t.designation('Librarian'),
        employmentType: 'PERMANENT',
        joiningDate: new Date('2015-01-01'),
      },
    });
    const id = await confirmed('listed@jcet.test');
    assert.equal(
      (await service().list())[0]?.existingEmployee?.employeeCode,
      'SU-LIB-001',
    );
    const result = await service().approve(adminUserId, id, undefined);
    assert.equal(result.employeeId, employee.id);
    const login = await t.prisma.user.findUniqueOrThrow({
      where: { employeeId: employee.id },
      include: { role: true, employee: true },
    });
    assert.equal(login.role.name, 'Non-Teaching Staff');
    assert.equal(login.employee?.firstName, 'Listed');
  });

  test('five wrong codes end the request, and an old code expires', async () => {
    const { requestId } = await service().request(
      details('wrong@jcet.test'),
      'ip',
    );
    const right = codes[0]!.otp;
    const wrong = right === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++)
      await assert.rejects(
        service().verify(requestId, wrong, 'ip'),
        isError('INVALID_CODE'),
      );
    await assert.rejects(
      service().verify(requestId, right, 'ip'),
      isError('INVALID_CODE'),
    );
    await t.prisma.accountRequest.update({
      where: { id: requestId },
      data: { otpAttempts: 0, otpExpiresAt: new Date(0) },
    });
    await assert.rejects(
      service().verify(requestId, right, 'ip'),
      isError('INVALID_CODE'),
    );
  });

  test('refuses Principal, quick resends and a full day', async () => {
    await assert.rejects(
      service().request(
        details('a@jcet.test', {
          designationId: await t.designation('Principal'),
        }),
        'ip',
      ),
      isError('VALIDATION_ERROR'),
    );
    assert.equal(codes.length, 0);
    await service().request(details('a@jcet.test'), 'ip');
    await assert.rejects(
      service().request(details('a@jcet.test'), 'ip'),
      isError('RESET_RATE_LIMIT'),
    );
    await assert.rejects(
      service({ limit: 1 }).request(details('b@jcet.test'), 'ip'),
      /Today’s limit/,
    );
  });

  test('a person with a login is told so only after confirming the email', async () => {
    const { requestId } = await service().request(
      details('suhr@jcet.test'),
      'ip',
    );
    await assert.rejects(
      service().verify(requestId, codes[0]!.otp, 'ip'),
      isError('ALREADY_EXISTS'),
    );
    assert.equal(await t.prisma.accountRequest.count(), 0);
  });

  test('a login under an older email, or one turned off, is explained', async () => {
    await t.prisma.employee.update({
      where: { id: hr.id },
      data: { email: 'suhr.new@jcet.test' },
    });
    const { requestId } = await service().request(
      details('suhr.new@jcet.test'),
      'ip',
    );
    await assert.rejects(
      service().verify(requestId, codes[0]!.otp, 'ip'),
      /employee ID/,
    );
    await t.prisma.user.update({
      where: { employeeId: hr.id },
      data: { status: 'INACTIVE' },
    });
    try {
      await t.prisma.passwordResetThrottle.deleteMany();
      const second = await service().request(
        details('suhr.new@jcet.test'),
        'ip',
      );
      await assert.rejects(
        service().verify(second.requestId, codes[1]!.otp, 'ip'),
        /turned off/,
      );
    } finally {
      await t.prisma.user.update({
        where: { employeeId: hr.id },
        data: { status: 'ACTIVE' },
      });
      await t.prisma.employee.update({
        where: { id: hr.id },
        data: { email: 'suhr@jcet.test' },
      });
    }
  });

  test('someone else asking for the same email does not cancel the code', async () => {
    const mine = await service().request(details('mine@jcet.test'), 'ip');
    const myCode = codes[0]!.otp;
    await t.prisma.passwordResetThrottle.deleteMany();
    await service().request(details('mine@jcet.test'), 'other');
    await service().verify(mine.requestId, myCode, 'ip');
    assert.equal((await service().list()).length, 1);
  });

  test('requests that overlap are not taken for a full day', async () => {
    const bucket = { key: 'test-overlap', max: 5, window: 1e6, cooldown: 0 };
    const now = Date.now();
    for (const at of [now + 50, now])
      await t.prisma.$transaction((tx) => reserve(tx, [bucket], new Date(at)));
    const row = await t.prisma.passwordResetThrottle.findUniqueOrThrow({
      where: { key: bucket.key },
    });
    assert.equal(row.count, 2);
  });

  test('splits the day between one address, all sign-ups and password reset', () => {
    for (const [limit, addressSignup, addressReset, signup] of [
      [1, 1, 1, 1],
      [2, 1, 1, 2],
      [3, 1, 2, 3],
      [9, 7, 8, 9],
      [10, 8, 9, 9],
      [15, 11, 13, 14],
      [80, 64, 72, 72],
      [100, 80, 90, 90],
      [1000, 800, 900, 900],
    ] as const)
      assert.deepEqual(dailyShares(limit), {
        addressSignup,
        addressReset,
        signup,
      });
  });

  test('one address cannot use up the day for everyone, or for password reset', async () => {
    const signup = service({ limit: 10 });
    // At once, as an attacker would: 8 of the 10 is one address's share.
    const flood = await Promise.allSettled(
      Array.from({ length: 11 }, (_, i) =>
        signup.request(details(`made-up-${i}@jcet.test`), 'outsider'),
      ),
    );
    const refused = flood.filter((result) => result.status === 'rejected');
    assert.equal(codes.length, 8);
    assert.equal(refused.length, 3);
    for (const { reason } of refused)
      assert.match(reason.message, /mobile data/);
    // A refusal costs nothing, so someone on another address still gets in.
    await signup.request(details('real@jcet.test'), 'college');
    assert.equal(codes.at(-1)!.to, 'real@jcet.test');
    // All sign-ups are now used up, so mobile data would not help.
    for (const ip of ['college', 'outsider', 'phone'])
      await assert.rejects(
        signup.request(details('late@jcet.test'), ip),
        /Today’s limit/,
      );

    const config = {
      PASSWORD_RESET_ENABLED: true,
      PASSWORD_RESET_SCRIPT_URL: 'https://script.google.com/macros/s/test/exec',
      PASSWORD_RESET_SCRIPT_SECRET: 'b'.repeat(32),
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      PASSWORD_RESET_DAILY_LIMIT: 10,
    };
    await createPasswordResetService(t.prisma, config).request(
      'suhr@jcet.test',
      'outsider',
    );
    const sent: string[] = [];
    await deliverResetMail(t.prisma, config, async ({ to }) => {
      sent.push(to);
    });
    assert.deepEqual(sent, ['suhr@jcet.test']);
  });

  test('gives the day back only when the script certainly sent nothing', async () => {
    const signup = service({ limit: 10 });
    const counts = async () =>
      Object.fromEntries(
        (
          await t.prisma.passwordResetThrottle.findMany({
            where: { key: { not: { startsWith: 'signup-ip:' } } },
          })
        ).map(({ key, count }) => [key.split(':')[0], count]),
      );
    await signup.request(details('sent@jcet.test'), 'ip');
    for (const [reason, day] of [
      ['BUSY', 1],
      ['MAIL_LIMIT_REACHED', 1],
      ['UNAUTHORIZED', 1],
      // These may have been sent.
      ['DELIVERY_UNCONFIRMED', 2],
      [undefined, 3],
    ] as const) {
      await t.prisma.passwordResetThrottle.deleteMany({
        where: { key: { startsWith: 'signup-email:' } },
      });
      mailIsDown = new RelayMailError(reason);
      await assert.rejects(
        signup.request(details('unsent@jcet.test'), 'ip'),
        isError('EMAIL_FAILED'),
      );
      assert.deepEqual(
        await counts(),
        { 'signup-email': 1, 'signup-global': day, 'today-ip': day },
        reason,
      );
    }
  });

  test('a network at its hourly limit is told to use mobile data', async () => {
    const { requestId } = await service().request(
      details('hourly@jcet.test'),
      'college',
    );
    await assert.rejects(service().verify(requestId, 'wrong', 'college'));
    await t.prisma.passwordResetThrottle.updateMany({ data: { count: 500 } });
    const busy = /this network.*mobile data/;
    await assert.rejects(
      service().request(details('hourly2@jcet.test'), 'college'),
      busy,
    );
    await assert.rejects(service().verify(requestId, 'wrong', 'college'), busy);
  });

  test('many addresses at once cannot pass the total for sign-ups', async () => {
    const signup = service({ limit: 10 });
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) =>
        signup.request(details(`many-${i}@jcet.test`), `address-${i % 4}`),
      ),
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 9);
    assert.equal(codes.length, 9);
  });

  test('the same phone or name in the staff list is pointed out', async () => {
    await t.prisma.employee.update({
      where: { id: hr.id },
      data: { phone: '+91 99000 11223' },
    });
    await confirmed('other.address@jcet.test', {
      firstName: 'Unlisted',
      phone: '9900011223',
    });
    const [row] = await service().list();
    assert.deepEqual(
      row?.possibleDuplicates.map((person) => person.employeeCode),
      ['SU-ADM-002'],
    );
  });

  test('a new unconfirmed request cannot replace a confirmed one', async () => {
    const first = await confirmed('twice@jcet.test');
    await t.prisma.passwordResetThrottle.deleteMany();
    const { requestId } = await service().request(
      details('twice@jcet.test', { firstName: 'Second' }),
      'ip',
    );
    assert.equal((await service().list())[0]?.id, first);
    await service().verify(requestId, codes.at(-1)!.otp, 'ip');
    const list = await service().list();
    assert.deepEqual(
      list.map((row) => row.firstName),
      ['Second'],
    );
  });

  test('a failed approval keeps the request; a taken machine ID is explained', async () => {
    await t.prisma.employee.update({
      where: { id: hr.id },
      data: { biometricPin: 'SU88' },
    });
    const id = await confirmed('pin@jcet.test');
    await assert.rejects(
      service().approve(adminUserId, id, approval({ biometricPin: 'SU88' })),
      /Machine ID SU88/,
    );
    await assert.rejects(
      service().approve(adminUserId, id, undefined),
      isError('VALIDATION_ERROR'),
    );
    assert.equal((await service().list()).length, 1);
  });

  test('rejecting emails the reason and removes the request', async () => {
    const id = await confirmed('no@jcet.test');
    await service().reject(adminUserId, id, 'Not on the staff roll.');
    assert.match(notices[0]!.body, /Not on the staff roll/);
    assert.equal(await t.prisma.accountRequest.count(), 0);
    assert.equal(
      await t.prisma.auditLog.count({
        where: { action: 'account_request.reject', resourceId: id },
      }),
      1,
    );
  });

  test('leaves nothing behind when the email cannot be sent', async () => {
    mailIsDown = true;
    await assert.rejects(
      service().request(details('down@jcet.test'), 'ip'),
      isError('EMAIL_FAILED'),
    );
    assert.equal(await t.prisma.accountRequest.count(), 0);
  });

  test('says why the script did not send the code', async () => {
    for (const [reason, message] of [
      ['MAIL_LIMIT_REACHED', /Try again tomorrow/],
      ['BUSY', /Many people are signing up/],
      ['UNAUTHORIZED', /We could not send the code/],
    ] as const) {
      mailIsDown = new RelayMailError(reason);
      await assert.rejects(
        service().request(details(`${reason.toLowerCase()}@jcet.test`), 'ip'),
        { message },
      );
    }
    assert.equal(await t.prisma.accountRequest.count(), 0);
  });

  test('the page can be closed and opened, and a code already sent still works', async () => {
    const { requestId } = await service().request(
      details('early@jcet.test'),
      'ip',
    );
    const path = '/account-requests/signup';
    assert.equal(
      (await t.request('PUT', path, hr.token, { open: false })).status,
      403,
    );
    assert.equal((await t.request('GET', path)).status, 401);
    assert.equal(
      (await t.request('PUT', path, admin.token, { open: 'no' })).status,
      400,
    );
    assert.equal((await service().options()).enabled, true, 'open at first');

    const closed = await t.request('PUT', path, admin.token, { open: false });
    assert.equal(closed.status, 200);
    assert.equal(closed.data.open, false);
    assert.equal((await service().options()).enabled, false);
    await assert.rejects(
      service().request(details('late@jcet.test'), 'ip'),
      isError('SIGNUP_UNAVAILABLE'),
    );
    await service().verify(requestId, codes[0]!.otp, 'ip');
    assert.equal((await service().list()).length, 1);

    await t.request('PUT', path, admin.token, { open: true });
    await service().request(details('late@jcet.test'), 'ip');
    assert.equal(codes.length, 2);
    const audits = await t.prisma.auditLog.findMany({
      where: { action: { in: ['signup.close', 'signup.open'] } },
      select: { action: true, actorUserId: true },
      orderBy: { createdAt: 'asc' },
    });
    assert.deepEqual(audits, [
      { action: 'signup.close', actorUserId: adminUserId },
      { action: 'signup.open', actorUserId: adminUserId },
    ]);
  });

  test('can be switched off, and only a Super Admin decides', async () => {
    await assert.rejects(
      service({ enabled: false }).request(details('x@jcet.test'), 'ip'),
      isError('SIGNUP_UNAVAILABLE'),
    );
    const options = await t.request('GET', '/auth/signup/options');
    assert.equal(options.data.enabled, false);
    const names = (await service().options()).designations.map((d) => d.name);
    assert.ok(names.includes('Professor') && !names.includes('Principal'));

    const id = await confirmed('role@jcet.test');
    assert.equal((await t.request('GET', '/account-requests')).status, 401);
    for (const [method, path] of [
      ['GET', ''],
      ['POST', `/${id}/approve`],
      ['POST', `/${id}/reject`],
    ] as const)
      assert.equal(
        (
          await t.request(
            method,
            `/account-requests${path}`,
            hr.token,
            method === 'POST' ? { reason: 'No thanks' } : undefined,
          )
        ).status,
        403,
      );
    const list = await t.request('GET', '/account-requests', admin.token);
    assert.equal(list.data.length, 1);
    const approved = await t.request(
      'POST',
      `/account-requests/${id}/approve`,
      admin.token,
      approval(),
    );
    assert.equal(approved.status, 201);
  });
});
