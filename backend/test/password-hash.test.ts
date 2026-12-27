import assert from 'node:assert/strict';
import test from 'node:test';
import bcrypt from 'bcrypt';
import {
  hashPassword,
  needsRehash,
  verifyLogin,
  verifyPassword,
} from '../src/common/password-hash.js';
import { loginSchema } from '../src/modules/auth/auth.schema.js';
import { createAuthService } from '../src/modules/auth/auth.service.js';
import { createMemoryAuthRepository } from './fakes.js';

const PASSWORD = 'campus Password ಕನ್ನಡ 1';

test('new passwords are saved with Argon2id and a fresh salt', async () => {
  const [first, second] = await Promise.all([
    hashPassword(PASSWORD),
    hashPassword(PASSWORD),
  ]);
  assert.match(
    first,
    /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[^$]{22}\$[^$]{43}$/,
  );
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(PASSWORD, first), true);
  assert.equal(await verifyPassword(`${PASSWORD} `, first), false);
  assert.equal(needsRehash(PASSWORD, first), false);
});

test('checks a hash made by the reference Argon2 program', async () => {
  // From the argon2 command line: echo -n password | argon2 somesalt -id -t 2 -m 16 -p 1
  assert.equal(
    await verifyPassword(
      'password',
      '$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc',
    ),
    true,
  );
});

test('an old bcrypt login still works and is upgraded without signing out', async () => {
  const user = {
    id: 'u1',
    email: 'old@jcet.test',
    passwordHash: await bcrypt.hash(PASSWORD, 4),
    status: 'ACTIVE' as const,
    role: 'Faculty',
    permissions: [],
  };
  const { repo } = createMemoryAuthRepository([user]);
  const auth = createAuthService(repo, 'a'.repeat(32));
  await assert.rejects(auth.login(user.email, 'wrong', {}), { status: 401 });
  assert.match(user.passwordHash, /^\$2/, 'a wrong password upgrades nothing');

  const first = await auth.login(user.email, PASSWORD, {});
  assert.match(user.passwordHash, /^\$argon2id\$/);
  assert.equal((await auth.me('u1')).id, 'u1');
  await auth.authenticateAccessToken(first.accessToken);
  const upgraded = user.passwordHash;
  await auth.login(user.email, PASSWORD, {});
  assert.equal(user.passwordHash, upgraded, 'saved only once');
});

test('a failed upgrade never stops a sign-in', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { repo } = createMemoryAuthRepository([
    {
      id: 'u1',
      email: 'old@jcet.test',
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      status: 'ACTIVE',
      role: 'Faculty',
      permissions: [],
    },
  ]);
  repo.upgradePasswordHash = async () => {
    throw new Error('database is busy');
  };
  const auth = createAuthService(repo, 'a'.repeat(32));
  assert.ok((await auth.login('old@jcet.test', PASSWORD, {})).accessToken);
});

test('a wrong sign-in costs the same whoever it was for', async (t) => {
  const old = await bcrypt.hash(PASSWORD, 4);
  const current = await hashPassword(PASSWORD);
  const compare = t.mock.method(bcrypt, 'compare');
  // A saved bcrypt hash is that person's own check; the others get a stand-in.
  for (const stored of [undefined, old, current]) {
    compare.mock.resetCalls();
    assert.equal(await verifyLogin('wrong', stored), false);
    assert.equal(compare.mock.callCount(), 1);
  }
  compare.mock.resetCalls();
  assert.equal(await verifyLogin(PASSWORD, current), true);
  assert.equal(compare.mock.callCount(), 0, 'a right one does not wait');
});

test('wrong passwords are counted across server instances', async () => {
  const { repo } = createMemoryAuthRepository([
    {
      id: 'u1',
      email: 'a@jcet.test',
      passwordHash: await hashPassword(PASSWORD),
      status: 'ACTIVE',
      role: 'Faculty',
      permissions: [],
    },
  ]);
  let now = new Date('2026-12-27T10:00:00Z');
  const instance = () => createAuthService(repo, 'a'.repeat(32), () => now);
  const meta = { ip: '10.0.0.1' };
  for (let i = 0; i < 5; i += 1)
    await assert.rejects(instance().login('a@jcet.test', 'wrong', meta), {
      status: 401,
    });
  await assert.rejects(instance().login('a@jcet.test', PASSWORD, meta), {
    status: 429,
  });
  // Someone at another address is not locked out.
  await instance().login('a@jcet.test', PASSWORD, { ip: '10.0.0.2' });
  now = new Date(+now + 16 * 60_000);
  await instance().login('a@jcet.test', PASSWORD, meta);
});

test('guesses sent together share one count, and a new password starts afresh', async () => {
  const user = {
    id: 'u1',
    email: 'a@jcet.test',
    passwordHash: await hashPassword(PASSWORD),
    status: 'ACTIVE' as const,
    authVersion: 0,
    role: 'Faculty',
    permissions: [],
  };
  const { repo } = createMemoryAuthRepository([user]);
  const statuses = await Promise.all(
    Array.from({ length: 12 }, () =>
      createAuthService(repo, 'a'.repeat(32))
        .login(user.email, 'wrong', { ip: '10.0.0.1' })
        .catch((error: { status: number }) => error.status),
    ),
  );
  assert.equal(statuses.filter((status) => status === 401).length, 5);
  assert.equal(statuses.filter((status) => status === 429).length, 7);
  user.authVersion += 1;
  await createAuthService(repo, 'a'.repeat(32)).login(user.email, PASSWORD, {
    ip: '10.0.0.1',
  });
});

test('one employee ID cannot be spelt several ways to get more tries', () => {
  const read = (identifier: string) =>
    loginSchema.parse({ identifier, password: 'x' }).identifier;
  for (const spelling of ['JCET-CSE-021', 'jcet-c\u017fe-021'])
    assert.equal(read(spelling), 'jcet-cse-021');
  assert.equal(read('jcet-\u0131se-001'), 'jcet-ise-001');
});

test('tries made before a login exists do not count against it', async () => {
  const users: Parameters<typeof createMemoryAuthRepository>[0] = [];
  const { repo } = createMemoryAuthRepository(users);
  const auth = createAuthService(repo, 'a'.repeat(32));
  for (let i = 0; i < 5; i += 1)
    await assert.rejects(auth.login('new@jcet.test', PASSWORD, {}), {
      status: 401,
    });
  users.push({
    id: 'u1',
    email: 'new@jcet.test',
    passwordHash: await hashPassword(PASSWORD),
    status: 'ACTIVE',
    role: 'Faculty',
    permissions: [],
  });
  assert.ok((await auth.login('new@jcet.test', PASSWORD, {})).accessToken);
});

test('a password changed while it was being checked does not sign in', async () => {
  const user = {
    id: 'u1',
    email: 'a@jcet.test',
    passwordHash: await hashPassword(PASSWORD),
    status: 'ACTIVE' as const,
    authVersion: 0,
    role: 'Faculty',
    permissions: [],
  };
  const { repo, sessions } = createMemoryAuthRepository([user]);
  repo.findLogin = async () => ({ ...user, authVersion: 0 });
  user.authVersion = 1;
  await assert.rejects(
    createAuthService(repo, 'a'.repeat(32)).login(user.email, PASSWORD, {}),
    { status: 401 },
  );
  assert.equal(sessions.length, 0);
});
