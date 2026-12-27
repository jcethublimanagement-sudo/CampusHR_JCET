import bcrypt from 'bcrypt';
import { createPrismaAuthRepository } from '../../src/modules/auth/auth.repository.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { startTestApp, password } from './helpers.js';
import {
  createPasswordResetService,
  deliverResetMail,
} from '../../src/modules/auth/password-reset.service.js';
import type { ResetMail } from '../../src/modules/auth/password-reset.crypto.js';

const secret = 'test-only-reset-secret-with-at-least-32-characters';
const config = {
  PASSWORD_RESET_ENABLED: true,
  PASSWORD_RESET_SCRIPT_URL: 'https://script.google.com/macros/s/test/exec',
  PASSWORD_RESET_SCRIPT_SECRET: secret,
  PASSWORD_RESET_DAILY_LIMIT: 80,
};
describe('password recovery (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>,
    employee: { id: string; token: string };
  const inbox: ResetMail[] = [];
  const post = async (path: string, body: unknown) => {
    const r = await fetch(t.base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
  const cooldown = () =>
    t.prisma.passwordResetThrottle.updateMany({
      data: { lastAttempt: new Date(0), count: 0 },
    });
  const requestCode = () =>
    post('/auth/password-reset/request', { email: 'resetfaculty@jcet.test' });
  const confirm = (id: string, code: string) =>
    post('/auth/password-reset/confirm', {
      challengeId: id,
      code,
      newPassword: 'NewTestPassword2026!',
    });
  before(async () => {
    t = await startTestApp({
      PASSWORD_RESET_ENABLED: 'true',
      PASSWORD_RESET_SCRIPT_URL: config.PASSWORD_RESET_SCRIPT_URL,
      PASSWORD_RESET_SCRIPT_SECRET: secret,
    });
    employee = await t.person({
      key: 'resetfaculty',
      role: 'Faculty',
      code: 'RESET-CSE-021',
      department: 'CSE',
    });
  });
  // The files share one database, and a substitute list shows only 25 people.
  after(async () => {
    try {
      const mine = { employeeCode: { startsWith: 'RESET-' } };
      await t.prisma.user.deleteMany({ where: { employee: mine } });
      await t.prisma.employee.deleteMany({ where: mine });
    } finally {
      await t.stop();
    }
  });

  test('known/unknown accounts have the same response; durable queue stores no plaintext and limits resends', async () => {
    const known = await requestCode();
    const unknown = await post('/auth/password-reset/request', {
      email: 'not-registered@jcet.test',
    });
    assert.equal(known.status, 202);
    assert.equal(unknown.status, 202);
    assert.deepEqual(Object.keys(known.body), Object.keys(unknown.body));
    assert.equal(known.body.message, unknown.body.message);
    assert.equal((await requestCode()).status, 429);
    assert.equal(
      await deliverResetMail(t.prisma, config, async (mail) => {
        inbox.push(mail);
      }),
      true,
    );
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].to, 'resetfaculty@jcet.test');
    const row = await t.prisma.passwordResetChallenge.findUniqueOrThrow({
      where: { id: known.body.challengeId },
    });
    assert.notEqual(row.otpHash, inbox[0].otp);
    assert.equal(row.encryptedMail, null);
    assert.ok(row.deliveredAt);
    assert.equal(
      (await confirm(unknown.body.challengeId, '000000')).status,
      400,
    );
    for (let i = 0; i < 5; i++)
      assert.equal(
        (
          await confirm(
            known.body.challengeId,
            inbox[0].otp === '000000' ? '111111' : '000000',
          )
        ).status,
        400,
      );
    assert.equal(
      (await confirm(known.body.challengeId, inbox[0].otp)).status,
      400,
      'Guessing limit cannot be bypassed with a later correct code',
    );
  });
  test('one-use atomic reset works for website and native login, and revokes old access/refresh sessions', async () => {
    await cooldown();
    const native = await post('/auth/native/login', {
      identifier: 'resetfaculty@jcet.test',
      password,
    });
    assert.equal(native.status, 200);
    const oldSnapshot = await t.prisma.user.findUniqueOrThrow({
      where: { email: 'resetfaculty@jcet.test' },
    });
    const issued = await requestCode();
    await deliverResetMail(t.prisma, config, async (mail) => {
      inbox.push(mail);
    });
    const code = inbox.at(-1)!.otp;
    const completed = await Promise.all([
      confirm(issued.body.challengeId, code),
      confirm(issued.body.challengeId, code),
    ]);
    assert.deepEqual(completed.map((r) => r.status).sort(), [200, 400]);
    for (const token of [employee.token, native.body.accessToken]) {
      const r = await fetch(t.base + '/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(r.status, 401);
    }
    assert.equal(
      (
        await post('/auth/native/refresh', {
          refreshToken: native.body.refreshToken,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await post('/auth/login', {
          identifier: 'resetfaculty@jcet.test',
          password,
        })
      ).status,
      401,
    );
    for (const route of ['/auth/login', '/auth/native/login']) {
      const signed = await post(route, {
        identifier: 'resetfaculty@jcet.test',
        password: 'NewTestPassword2026!',
      });
      assert.equal(signed.status, 200);
      assert.equal(signed.body.user.email, 'resetfaculty@jcet.test');
    }
    await assert.rejects(
      createPrismaAuthRepository(t.prisma).changePassword(
        oldSnapshot.id,
        await bcrypt.hash('attacker-selected-password-2026', 4),
        null,
        new Date(),
        {
          passwordHash: oldSnapshot.passwordHash,
          authVersion: oldSnapshot.authVersion,
        },
      ),
      /password changed|Sign in again/i,
    );
    assert.equal(
      (
        await post('/auth/login', {
          identifier: 'resetfaculty@jcet.test',
          password: 'NewTestPassword2026!',
        })
      ).status,
      200,
      'An in-flight old-credential write cannot overwrite recovery',
    );
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email: 'resetfaculty@jcet.test' },
    });
    assert.equal(user.authVersion, 1);
    assert.equal(
      await t.prisma.auditLog.count({
        where: { action: 'user.password_reset', actorUserId: user.id },
      }),
      1,
    );
  });
  test('a pending challenge cannot overwrite a later authenticated password change', async () => {
    await cooldown();
    const requested = await requestCode();
    await deliverResetMail(t.prisma, config, async (mail) => {
      inbox.push(mail);
    });
    const signed = await post('/auth/native/login', {
      identifier: 'resetfaculty@jcet.test',
      password: 'NewTestPassword2026!',
    });
    assert.equal(signed.status, 200);
    const response = await fetch(t.base + '/auth/native/password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signed.body.accessToken}`,
      },
      body: JSON.stringify({
        currentPassword: 'NewTestPassword2026!',
        newPassword: 'NewerTestPassword2026!',
        refreshToken: signed.body.refreshToken,
      }),
    });
    assert.equal(response.status, 204);
    assert.equal(
      (await confirm(requested.body.challengeId, inbox.at(-1)!.otp)).status,
      400,
    );
  });
  test('delivery leases prevent duplicate claims; encrypted mail survives a failed attempt', async () => {
    await cooldown();
    const issued = await requestCode();
    const attempts: ResetMail[] = [];
    const results = await Promise.all(
      [1, 2].map(() =>
        deliverResetMail(t.prisma, config, async (mail) => {
          attempts.push(mail);
          await new Promise((resolve) => setTimeout(resolve, 20));
          throw new Error('Provider unavailable');
        }),
      ),
    );
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(attempts.length, 1);
    const pending = await t.prisma.passwordResetChallenge.findUniqueOrThrow({
      where: { id: issued.body.challengeId },
    });
    assert.ok(pending.encryptedMail);
    assert.equal(pending.deliveryAttempts, 1);
    await t.prisma.passwordResetChallenge.update({
      where: { id: pending.id },
      data: { nextDeliveryAt: new Date(0) },
    });
    await deliverResetMail(t.prisma, config, async (mail) => {
      assert.deepEqual(mail, attempts[0]);
    });
    const delivered = await t.prisma.passwordResetChallenge.findUniqueOrThrow({
      where: { id: pending.id },
    });
    assert.equal(delivered.encryptedMail, null);
    assert.ok(delivered.deliveredAt);
  });
  test('expired challenges and deactivated users cannot change passwords', async () => {
    await cooldown();
    const request = await requestCode();
    await deliverResetMail(t.prisma, config, async (mail) => {
      inbox.push(mail);
    });
    await t.prisma.passwordResetChallenge.update({
      where: { id: request.body.challengeId },
      data: { expiresAt: new Date(0) },
    });
    assert.equal(
      (await confirm(request.body.challengeId, inbox.at(-1)!.otp)).status,
      400,
    );
    await cooldown();
    const active = await requestCode();
    await deliverResetMail(t.prisma, config, async (mail) => {
      inbox.push(mail);
    });
    await t.prisma.user.update({
      where: { email: 'resetfaculty@jcet.test' },
      data: { status: 'INACTIVE' },
    });
    assert.equal(
      (await confirm(active.body.challengeId, inbox.at(-1)!.otp)).status,
      400,
    );
  });
  test('weak new passwords are rejected before consuming the OTP; a compliant password succeeds', async () => {
    await cooldown();
    const person = await t.person({
      key: 'policyperson',
      role: 'Faculty',
      code: 'POLICY-CSE-021',
      department: 'CSE',
    });
    const requested = await post('/auth/password-reset/request', {
      email: 'policyperson@jcet.test',
    });
    assert.equal(requested.status, 202);
    let mail: ResetMail | undefined;
    await deliverResetMail(t.prisma, config, async (message) => {
      mail = message;
    });
    assert.ok(mail);
    for (const newPassword of [
      'alllowercase123!',
      'ALLUPPERCASE123!',
      'NoDigitsHere!!',
      'NoSymbolsHere123',
    ]) {
      const rejected = await post('/auth/password-reset/confirm', {
        challengeId: requested.body.challengeId,
        code: mail.otp,
        newPassword,
      });
      assert.equal(rejected.status, 400);
      assert.equal(rejected.body.error.code, 'VALIDATION_ERROR');
    }
    const row = await t.prisma.passwordResetChallenge.findUniqueOrThrow({
      where: { id: requested.body.challengeId },
    });
    assert.equal(row.attempts, 0);
    assert.equal(row.consumedAt, null);
    assert.equal(
      (
        await post('/auth/password-reset/confirm', {
          challengeId: requested.body.challengeId,
          code: mail.otp,
          newPassword: 'PolicyReady42!',
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await post('/auth/native/login', {
          identifier: 'policyperson@jcet.test',
          password: 'PolicyReady42!',
        })
      ).status,
      200,
    );
    assert.ok(person.id);
  });
  test('outsiders cannot cancel a code or use up the day for everyone', async () => {
    await cooldown();
    await t.prisma.passwordResetThrottle.deleteMany();
    const victim = await t.person({
      key: 'resetvictim',
      role: 'Faculty',
      code: 'RESET-CSE-022',
      department: 'CSE',
    });
    const told: string[] = [];
    const service = createPasswordResetService(
      t.prisma,
      { ...config, PASSWORD_RESET_DAILY_LIMIT: 2 },
      undefined,
      (to) => void told.push(to),
    );
    const email = 'resetvictim@jcet.test';
    const mails: ResetMail[] = [];
    const deliver = () =>
      deliverResetMail(t.prisma, config, async (mail) => {
        mails.push(mail);
      });
    // Clears what earlier tests left waiting.
    while (await deliver());
    mails.length = 0;

    // Made-up emails do not count towards the college's limit.
    for (const name of ['a', 'b', 'c'])
      await service.request(`made-up-${name}@jcet.test`, 'outsider');
    const mine = await service.request(email, 'mine');
    assert.equal(await deliver(), true);
    const retry = () =>
      t.prisma.passwordResetThrottle.updateMany({
        where: { key: { startsWith: 'account:' } },
        data: { lastAttempt: new Date(0) },
      });
    await retry();
    const theirs = await service.request(email, 'outsider');
    assert.equal(await deliver(), true);

    // The limit is now spent: the same reply, and no email.
    await retry();
    const full = await service.request(email, 'phone');
    assert.equal(full.message, mine.message);
    assert.equal(await deliver(), false);
    assert.equal(mails.length, 2);

    await service.confirm(
      mine.challengeId,
      mails[0]!.otp,
      'VictimPassword2026!',
      'mine',
    );
    assert.deepEqual(told, [email]);
    await assert.rejects(
      service.confirm(
        theirs.challengeId,
        mails[1]!.otp,
        'OutsiderPassword2026!',
        'outsider',
      ),
      /invalid, expired or already used/,
    );
    assert.equal(
      await t.prisma.passwordResetChallenge.count({
        where: { user: { email }, consumedAt: null },
      }),
      0,
    );

    // A code for an address the login no longer has is worthless.
    await t.prisma.passwordResetThrottle.deleteMany();
    const old = await service.request(email, 'mine');
    await deliver();
    await t.prisma.user.update({
      where: { employeeId: victim.id },
      data: { email: 'resetvictim2@jcet.test' },
    });
    await assert.rejects(
      service.confirm(
        old.challengeId,
        mails[2]!.otp,
        'OutsiderPassword2026!',
        'outsider',
      ),
      /invalid, expired or already used/,
    );
    await t.prisma.user.update({
      where: { employeeId: victim.id },
      data: { status: 'INACTIVE' },
    });
    await t.prisma.employee.update({
      where: { id: victim.id },
      data: { status: 'ARCHIVED' },
    });
  });

  test('a shared college address has room, and is told what to do when full', async () => {
    await t.prisma.passwordResetThrottle.deleteMany();
    await t.person({
      key: 'resetnetwork',
      role: 'Faculty',
      code: 'RESET-CSE-024',
      department: 'CSE',
    });
    const service = createPasswordResetService(t.prisma, config);
    const known = 'resetnetwork@jcet.test';
    const wrongCode = (ip: string) =>
      service.confirm(randomUUID(), '000000', 'NetworkPassword2026!', ip);
    const setCount = (prefix: string, count: number) =>
      t.prisma.passwordResetThrottle.updateMany({
        where: { key: { startsWith: prefix } },
        data: { count },
      });
    const busy = { status: 429, message: /this network.*mobile data/ };

    await service.request('made-up-f@jcet.test', 'college');
    await setCount('request-ip:', 199);
    // Two at once for the last place: one gets it.
    const last = await Promise.allSettled(
      ['made-up-g@jcet.test', 'made-up-h@jcet.test'].map((email) =>
        service.request(email, 'college'),
      ),
    );
    assert.deepEqual(last.map((result) => result.status).sort(), [
      'fulfilled',
      'rejected',
    ]);
    // The same words with or without an account.
    for (const email of [known, 'made-up-i@jcet.test'])
      await assert.rejects(service.request(email, 'college'), busy);
    // Being refused did not use up the person's own tries.
    await service.request(known, 'phone');
    await assert.rejects(service.request(known, 'phone'), /once a minute/);

    await assert.rejects(wrongCode('college'), /invalid, expired/);
    await setCount('verify-ip:', 499);
    await assert.rejects(wrongCode('college'), /invalid, expired/);
    await assert.rejects(wrongCode('college'), busy);
    await assert.rejects(wrongCode('phone'), /invalid, expired/);
  });

  test('sign-up and password reset share one address’s day', async () => {
    await t.prisma.passwordResetThrottle.deleteMany();
    await t.person({
      key: 'resetshare',
      role: 'Faculty',
      code: 'RESET-CSE-025',
      department: 'CSE',
    });
    const applicant = {
      firstName: 'Asha',
      lastName: 'Rao',
      phone: '9876543210',
      departmentId: await t.department('MBA'),
      designationId: await t.designation('Assistant Professor'),
      password: 'ChosenPassword123!',
    };
    // Stands in for the Google script, so nothing leaves this computer.
    const realFetch = globalThis.fetch;
    let problem: string | undefined;
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith(t.base)) return realFetch(url, init);
      assert.equal(String(url), config.PASSWORD_RESET_SCRIPT_URL);
      const { payload } = JSON.parse(String(init?.body));
      return Response.json(
        problem
          ? { ok: false, error: problem }
          : { ok: true, requestId: JSON.parse(payload).requestId },
      );
    };
    const signUp = (name: string) =>
      post('/auth/signup/request', {
        ...applicant,
        email: `${name}@jcet.test`,
      });
    /** Whether a code was queued; the answer must be the same either way. */
    const reset = async (name: string) => {
      await t.prisma.passwordResetThrottle.deleteMany({
        where: { key: { startsWith: 'account:' } },
      });
      const { status, body } = await post('/auth/password-reset/request', {
        email: `${name}@jcet.test`,
      });
      assert.equal(status, 202);
      assert.match(body.message, /^If an active account uses this email/);
      const row = await t.prisma.passwordResetChallenge.findUniqueOrThrow({
        where: { id: body.challengeId },
      });
      return row.encryptedMail !== null;
    };
    const today = { key: { startsWith: 'today-ip:' } };
    const used = async () =>
      (await t.prisma.passwordResetThrottle.findMany({ where: today })).map(
        ({ count }) => count,
      );
    const setUsed = (count: number) =>
      t.prisma.passwordResetThrottle.updateMany({
        where: today,
        data: { count },
      });
    const resetsCounted = async () =>
      (
        await t.prisma.passwordResetThrottle.findUniqueOrThrow({
          where: {
            key: `global-request:${new Date().toISOString().slice(0, 10)}`,
          },
        })
      ).count;
    try {
      assert.equal((await signUp('share-1')).status, 202);
      assert.equal(await reset('resetshare'), true);
      assert.equal(await reset('made-up-share'), false);
      assert.deepEqual(await used(), [2], 'one counter, real accounts only');

      // The limit is 100: sign-ups stop at 80, resets at 90.
      await setUsed(79);
      assert.equal((await signUp('share-2')).status, 202);
      const refused = await signUp('share-3');
      assert.equal(refused.status, 429);
      assert.match(refused.body.error.message, /mobile data/);
      assert.equal(await reset('resetshare'), true);
      await setUsed(89);
      assert.equal(await reset('resetshare'), true);
      const before = await resetsCounted();
      assert.equal(await reset('resetshare'), false);
      assert.deepEqual(await used(), [90]);
      assert.equal(await resetsCounted(), before, 'the total is not used up');
      assert.equal((await signUp('share-4')).status, 429);

      // Another address still gets its code.
      await t.prisma.passwordResetThrottle.deleteMany({
        where: { key: { startsWith: 'account:' } },
      });
      const other = await createPasswordResetService(t.prisma, {
        ...config,
        JWT_ACCESS_SECRET: 'a'.repeat(32),
      }).request('resetshare@jcet.test', 'phone');
      const row = await t.prisma.passwordResetChallenge.findUniqueOrThrow({
        where: { id: other.challengeId },
      });
      assert.ok(row.encryptedMail);

      // An email the script did not send costs nothing.
      await t.prisma.passwordResetThrottle.deleteMany({ where: today });
      problem = 'BUSY';
      assert.equal((await signUp('share-5')).status, 502);
      assert.deepEqual(await used(), [0]);
    } finally {
      globalThis.fetch = realFetch;
    }
    await t.prisma.accountRequest.deleteMany();
    await t.prisma.user.update({
      where: { email: 'resetshare@jcet.test' },
      data: { status: 'INACTIVE' },
    });
    await t.prisma.employee.update({
      where: { email: 'resetshare@jcet.test' },
      data: { status: 'ARCHIVED' },
    });
  });

  test('a request runs the same queries with or without an account, and a code locks the login first', async () => {
    await t.prisma.passwordResetThrottle.deleteMany();
    const { id } = await t.person({
      key: 'resetqueries',
      role: 'Faculty',
      code: 'RESET-CSE-023',
      department: 'CSE',
    });
    let queries: string[] = [];
    const recorded = t.prisma.$extends({
      query: {
        $allOperations({ model, operation, args, query }) {
          queries.push(`${model ?? ''}.${operation}`);
          return query(args);
        },
      },
    }) as unknown as typeof t.prisma;
    const service = createPasswordResetService(recorded, {
      ...config,
      PASSWORD_RESET_DAILY_LIMIT: 1,
    });
    const ask = async (name: string) => {
      queries = [];
      const { challengeId } = await service.request(`${name}@jcet.test`, 'ip');
      return { challengeId, queries };
    };
    const known = await ask('resetqueries');
    const unknown = await ask('made-up-d');
    assert.ok(known.queries.length > 0);
    assert.deepEqual(unknown.queries, known.queries);
    // A third made-up email is past the college's limit of one, and no warning.
    assert.deepEqual((await ask('made-up-e')).queries, known.queries);
    // Nor does an account whose network has had its share look different.
    await t.prisma.passwordResetThrottle.deleteMany({
      where: { key: { startsWith: 'account:' } },
    });
    assert.deepEqual((await ask('resetqueries')).queries, known.queries);

    // Changing the login's email locks the login and then its codes.
    for (const { challengeId } of [known, unknown]) {
      queries = [];
      await assert.rejects(
        service.confirm(challengeId, 'wrong', 'QueriesPassword2026!', 'ip'),
      );
      const lock = queries.indexOf('.$queryRaw');
      assert.ok(lock >= 0);
      assert.ok(
        lock < queries.indexOf('PasswordResetChallenge.updateMany'),
        queries.join(),
      );
    }
    await t.prisma.user.update({
      where: { employeeId: id },
      data: { status: 'INACTIVE' },
    });
    await t.prisma.employee.update({
      where: { id },
      data: { status: 'ARCHIVED' },
    });
  });

  test('one address cannot spend the total on both sides of midnight', async (context) => {
    const keys = Array.from({ length: 11 }, (_, index) => `midnight${index}`);
    for (const [index, key] of keys.entries())
      await t.person({
        key,
        role: 'Faculty',
        code: `PR-MID-${index}`,
        department: 'CSE',
      });
    await t.prisma.passwordResetThrottle.deleteMany();
    const service = createPasswordResetService(t.prisma, {
      PASSWORD_RESET_ENABLED: true,
      PASSWORD_RESET_SCRIPT_URL: 'https://script.test',
      PASSWORD_RESET_SCRIPT_SECRET: 'b'.repeat(32),
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      PASSWORD_RESET_DAILY_LIMIT: 10,
    } as Parameters<typeof createPasswordResetService>[1]);
    const isSent = async (key: string, ip: string) => {
      const { challengeId } = await service.request(`${key}@jcet.test`, ip);
      const row = await t.prisma.passwordResetChallenge.findUniqueOrThrow({
        where: { id: challengeId },
      });
      return row.encryptedMail !== null;
    };
    context.mock.timers.enable({
      apis: ['Date'],
      now: new Date('2027-01-05T23:55:00Z'),
    });
    try {
      for (const key of keys.slice(0, 9))
        assert.equal(await isSent(key, 'outsider'), true);
      context.mock.timers.setTime(+new Date('2027-01-06T00:01:00Z'));
      assert.equal(await isSent(keys[9]!, 'outsider'), true);
      context.mock.timers.setTime(+new Date('2027-01-06T12:00:00Z'));
      assert.equal(await isSent(keys[10]!, 'college'), true);
    } finally {
      context.mock.timers.reset();
      await t.prisma.passwordResetThrottle.deleteMany();
      await t.prisma.passwordResetChallenge.deleteMany();
      const mine = { employeeCode: { startsWith: 'PR-MID-' } };
      await t.prisma.user.deleteMany({ where: { employee: mine } });
      await t.prisma.employee.deleteMany({ where: mine });
    }
  });
});
