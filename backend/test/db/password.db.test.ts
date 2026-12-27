// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import bcrypt from 'bcrypt';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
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

  test('a renewal that cannot save the new session leaves the old one usable', async () => {
    const { cookie } = await signIn(password);
    const old = await t.prisma.refreshSession.findFirstOrThrow({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    const { authVersion } = await t.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    // Fails after the old session is revoked, inside the same transaction.
    const failing = t.prisma.$extends({
      query: {
        refreshSession: {
          create() {
            throw new Error('database down');
          },
        },
      },
    }) as unknown as PrismaClient;
    await assert.rejects(
      createPrismaAuthRepository(failing).createSession(
        {
          userId,
          authVersion,
          tokenHash: 'f'.repeat(64),
          expiresAt: old.expiresAt,
          persistent: false,
        },
        { id: old.id, at: new Date() },
      ),
      /database down/,
    );
    const after = await t.prisma.refreshSession.findUniqueOrThrow({
      where: { id: old.id },
    });
    assert.equal(after.revokedAt, null);
    // Two renewals at once: one wins, and the other changes nothing.
    const statuses = await Promise.all([refresh(cookie), refresh(cookie)]);
    assert.deepEqual(statuses.map(({ status }) => status).sort(), [200, 409]);
  });

  test('a renewal whose save is not confirmed is checked, never guessed', async () => {
    const { authVersion } = await t.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    /** The commit answers with an error, whether or not it saved. */
    const lostReply = (outcome: 'saved' | 'check fails' | 'rolled back') =>
      new Proxy(t.prisma, {
        get(target, key) {
          if (key === '$transaction')
            return async (
              work: Parameters<PrismaClient['$transaction']>[0],
            ) => {
              await target.$transaction(async (tx) => {
                await work(tx);
                if (outcome === 'rolled back') throw new Error('rolled back');
              });
              throw new Error('connection reset');
            };
          if (key === 'refreshSession' && outcome === 'check fails')
            return {
              findUnique: async () => Promise.reject(new Error('down')),
            };
          return Reflect.get(target, key);
        },
      });
    for (const outcome of ['saved', 'check fails', 'rolled back'] as const) {
      await signIn(password);
      const old = await t.prisma.refreshSession.findFirstOrThrow({
        where: { userId, revokedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      const tokenHash = { saved: 'c', 'check fails': 'd', 'rolled back': 'e' }[
        outcome
      ].repeat(64);
      const renewal = createPrismaAuthRepository(
        lostReply(outcome),
      ).createSession(
        {
          userId,
          authVersion,
          tokenHash,
          expiresAt: old.expiresAt,
          persistent: false,
        },
        { id: old.id, at: new Date() },
      );
      if (outcome === 'saved') await renewal;
      else await assert.rejects(renewal, { code: 'RENEWAL_UNCONFIRMED' });
      const isSaved = outcome !== 'rolled back';
      assert.equal(
        await t.prisma.refreshSession.count({ where: { tokenHash } }),
        isSaved ? 1 : 0,
      );
      const { revokedAt } = await t.prisma.refreshSession.findUniqueOrThrow({
        where: { id: old.id },
      });
      assert.equal(revokedAt !== null, isSaved);
    }
  });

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
