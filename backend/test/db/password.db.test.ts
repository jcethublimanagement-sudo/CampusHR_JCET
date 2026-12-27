// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import bcrypt from 'bcrypt';
import { createPrismaAuthRepository } from '../../src/modules/auth/auth.repository.js';
import { SIGN_IN_WINDOW_MS } from '../../src/modules/auth/auth.service.js';
import { password, startTestApp } from './helpers.js';

describe('own password change (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let userId: string;

  /** Signs in like a browser: access token plus the refresh cookie. */
  const signIn = async (secret: string) => {
    const response = await fetch(`${t.base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'PW-CSE-021', password: secret }),
    });
    const body = (await response.json()) as { accessToken?: string };
    const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return { status: response.status, token: body.accessToken, cookie };
  };
  const change = (
    session: { token?: string; cookie: string },
    body: Record<string, unknown>,
  ) =>
    fetch(`${t.base}/auth/password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}),
        Cookie: session.cookie,
      },
      body: JSON.stringify(body),
    });
  const refresh = (cookie: string) =>
    fetch(`${t.base}/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });

  before(async () => {
    t = await startTestApp();
    const employeeId = (
      await t.person({
        key: 'pwfac',
        role: 'Faculty',
        code: 'PW-CSE-021',
        department: 'CSE',
      })
    ).id;
    userId = (await t.prisma.user.findUniqueOrThrow({ where: { employeeId } }))
      .id;
  });
  after(() => t.stop());

  test('an old bcrypt login is upgraded, and stays signed in', async () => {
    const stored = async () =>
      t.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { passwordHash: true, authVersion: true },
      });
    const old = await bcrypt.hash(password, 4);
    await t.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: old },
    });
    const { authVersion } = await stored();
    const first = await signIn(password);
    assert.equal(first.status, 200);
    const upgraded = await stored();
    assert.match(upgraded.passwordHash, /^\$argon2id\$/);
    assert.equal(upgraded.authVersion, authVersion);
    assert.equal((await refresh(first.cookie)).status, 200);
    assert.equal((await signIn(password)).status, 200);
    assert.deepEqual(await stored(), upgraded);
  });

  test('tries are counted in the database and forgotten later', async () => {
    const repo = createPrismaAuthRepository(t.prisma);
    const count = (at: Date) =>
      repo.countSignInAttempt('k', at, SIGN_IN_WINDOW_MS);
    const at = new Date();
    const together = await Promise.all([1, 2, 3, 4, 5, 6].map(() => count(at)));
    assert.deepEqual(
      together.sort(),
      [1, 2, 3, 4, 5, 6],
      'tries at the same moment each get their own number',
    );
    assert.equal(await count(new Date(+at + SIGN_IN_WINDOW_MS)), 1);
    await repo.clearSignInAttempts('k');
    assert.equal(await count(at), 1);
  });

  test('a password change reopens sign-in after five wrong ones', async () => {
    for (let i = 0; i < 5; i += 1)
      assert.equal((await signIn('wrong')).status, 401);
    assert.equal((await signIn(password)).status, 429);
    await t.prisma.user.update({
      where: { id: userId },
      data: { authVersion: { increment: 1 } },
    });
    assert.equal((await signIn(password)).status, 200);
  });

  test('the current password is checked and the new one validated', async () => {
    const here = await signIn(password);
    assert.equal(
      (
        await change(
          { cookie: '' },
          { currentPassword: password, newPassword: 'x'.repeat(12) },
        )
      ).status,
      401,
    );
    const wrong = await change(here, {
      currentPassword: 'not-the-password',
      newPassword: 'BrandNewPassword42!',
    });
    assert.equal(wrong.status, 400);
    assert.equal(
      ((await wrong.json()) as { error: { code: string } }).error.code,
      'WRONG_PASSWORD',
    );
    const short = await change(here, {
      currentPassword: password,
      newPassword: 'short',
    });
    assert.equal(short.status, 400);
  });

  test('a change keeps this browser signed in and signs out the others', async () => {
    const here = await signIn(password);
    const laptop = await signIn(password);
    const done = await change(here, {
      currentPassword: password,
      newPassword: 'BrandNewPassword42!',
    });
    assert.equal(done.status, 204);
    assert.equal(
      (await refresh(here.cookie)).status,
      200,
      'this browser stays',
    );
    assert.equal(
      (await refresh(laptop.cookie)).status,
      401,
      'others are signed out',
    );
    assert.equal((await signIn(password)).status, 401);
    assert.equal((await signIn('BrandNewPassword42!')).status, 200);
    const audit = await t.prisma.auditLog.findFirst({
      where: { action: 'user.password_change', resourceId: userId },
    });
    assert.equal(audit?.actorUserId, userId);
    assert.ok(!JSON.stringify(audit?.afterJson).includes('passwordHash'));
  });
});
