import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Express } from 'express';
import { hashPassword } from '../src/common/password-hash.js';
import { createApp } from '../src/app.js';
import { envSchema } from '../src/config/env.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createAuthService } from '../src/modules/auth/auth.service.js';
import { createMemoryAuthRepository } from './fakes.js';

const SECRET = 'x'.repeat(32);
const ID = '00000000-0000-4000-8000-000000000000';

/** Open without signing in, on purpose. Anything else must answer 401. */
const PUBLIC = [
  'GET /api/v1/health',
  'GET /api/v1/app-version',
  'GET /api/v1/ready',
  'GET /api/v1/auth/password-reset/options',
  'POST /api/v1/auth/password-reset/request',
  'POST /api/v1/auth/password-reset/confirm',
  'GET /api/v1/auth/signup/options',
  // Needs the token from the HOD link; answers only with the form's choices.
  'POST /api/v1/auth/signup/hod-options',
  'POST /api/v1/auth/signup/request',
  'POST /api/v1/auth/signup/verify',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/refresh',
  'POST /api/v1/auth/logout',
  'POST /api/v1/auth/native/login',
  'POST /api/v1/auth/native/refresh',
  'POST /api/v1/auth/native/logout',
  // Have their own secret or machine check instead of a sign-in.
  'GET /api/v1/cron/cleanup',
  'GET /iclock/cdata',
  'POST /iclock/cdata',
  'GET /iclock/getrequest',
  'POST /iclock/devicecmd',
];

/** Need a sign-in but no permission: these only reach the person's own data. */
const ANY_SIGNED_IN = [
  'POST /api/v1/auth/password',
  'POST /api/v1/auth/native/password',
  'GET /api/v1/auth/me',
  'GET /api/v1/settings/',
  'DELETE /api/v1/notifications/push/devices',
  'POST /api/v1/exits/:id/withdraw',
];

interface Layer {
  route?: { path: string | string[]; methods: Record<string, boolean> };
  handle: { stack?: Layer[] };
  match(path: string): boolean;
}

/** Every route of the app. Express 5 hides mount paths, so read app.ts too. */
function routesOf(app: Express) {
  const source = readFileSync(
    new URL('../src/app.ts', import.meta.url),
    'utf8',
  );
  const mounts = [
    ...source.matchAll(/app\.use\(\s*'(\/[^']+)',\s*create/g),
  ].map((match) => match[1]!);
  const found: string[] = [];
  const add = (prefix: string, { route }: Layer) => {
    for (const path of [route!.path].flat())
      for (const method of Object.keys(route!.methods))
        found.push(`${method.toUpperCase()} ${prefix}${path}`);
  };
  const walk = (prefix: string, stack: Layer[]) => {
    for (const layer of stack) {
      if (layer.route) add(prefix, layer);
      // The one router inside another (employees → personal details).
      else if (layer.handle.stack)
        walk(
          layer.match(`/${ID}/personal`) && prefix.endsWith('/employees')
            ? `${prefix}/:id/personal`
            : assert.fail(`Unknown router inside ${prefix}`),
          layer.handle.stack,
        );
    }
  };
  let next = 0;
  for (const layer of (app.router as unknown as { stack: Layer[] }).stack) {
    if (layer.route) add('', layer);
    else if (layer.handle.stack) {
      const prefix = mounts[next++];
      assert.ok(
        prefix && layer.match(`${prefix}/x`),
        `Mount ${next}: ${prefix}`,
      );
      walk(prefix, layer.handle.stack);
    }
  }
  assert.equal(next, mounts.length, 'Every mounted router was walked');
  return found;
}

async function start(limits?: Parameters<typeof createApp>[1]['limits']) {
  const { repo } = createMemoryAuthRepository([
    {
      id: ID,
      email: 'nobody@jcet.test',
      passwordHash: await hashPassword('test-password-123'),
      status: 'ACTIVE',
      role: 'No permissions',
      permissions: [],
    },
  ]);
  const env = envSchema.parse({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://localhost/test',
    JWT_ACCESS_SECRET: SECRET,
    CORS_ORIGIN: 'http://localhost:5173',
  });
  const app = createApp(env, {
    prisma: {} as PrismaClient,
    authRepository: repo,
    limits,
  });
  const { accessToken } = await createAuthService(repo, SECRET).login(
    'nobody@jcet.test',
    'test-password-123',
    {},
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const call = (route: string, token?: string) => {
    const [method, path] = route.split(' ') as [string, string];
    return fetch(
      `http://127.0.0.1:${address.port}${path.replace(/:\w+/g, ID)}`,
      {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
  };
  return { app, call, accessToken, stop: () => server.close() };
}

test('every route needs a sign-in and a permission, unless listed here', async () => {
  const generous = { perUser: 1e4, changesPerUser: 1e4, perAddress: 1e4 };
  const { app, call, accessToken, stop } = await start(generous);
  try {
    const routes = routesOf(app);
    assert.ok(routes.length > 200, `found ${routes.length} routes`);
    for (const listed of [...PUBLIC, ...ANY_SIGNED_IN])
      assert.ok(routes.includes(listed), `${listed} no longer exists`);

    /** Routes that answered anything but `expected`. */
    const others = async (open: string[], expected: number, token?: string) => {
      const wrong: string[] = [];
      for (const route of routes.filter((each) => !open.includes(each))) {
        const { status } = await call(route, token);
        if (status !== expected) wrong.push(`${route} → ${status}`);
      }
      return wrong;
    };
    assert.deepEqual(await others(PUBLIC, 401), [], 'not signed in');
    assert.deepEqual(
      await others([...PUBLIC, ...ANY_SIGNED_IN], 403, accessToken),
      [],
      'signed in without any permission',
    );
  } finally {
    stop();
  }
});

test('requests are capped per person, and per address when signed out', async () => {
  const { call, accessToken, stop } = await start({
    perUser: 4,
    changesPerUser: 1,
    perAddress: 3,
  });
  const statuses = async (route: string, times: number, token?: string) => {
    const all: number[] = [];
    for (let i = 0; i < times; i += 1)
      all.push((await call(route, token)).status);
    return all;
  };
  try {
    assert.deepEqual(
      await statuses('GET /api/v1/health', 4),
      [200, 200, 200, 429],
    );
    // A full address still lets people there sign in and renew their session.
    assert.deepEqual(
      await statuses('POST /api/v1/auth/refresh', 4),
      [401, 401, 401, 429],
    );
    // The full address does not stop someone who is signed in there.
    assert.deepEqual(
      await statuses('GET /api/v1/auth/me', 1, accessToken),
      [200],
    );
    assert.deepEqual(
      await statuses('POST /api/v1/employees', 2, accessToken),
      [403, 429],
      'changes have a smaller share',
    );
    assert.deepEqual(
      await statuses('GET /api/v1/auth/me', 3, accessToken),
      [200, 200, 429],
    );
    const blocked = await call('GET /api/v1/auth/me', accessToken);
    assert.equal(blocked.headers.get('retry-after'), '60');
    assert.match(
      ((await blocked.json()) as { error: { message: string } }).error.message,
      /Wait a minute/,
    );
    // A made-up token does not open a fresh share.
    assert.deepEqual(
      await statuses('GET /api/v1/auth/me', 1, 'made.up.token'),
      [429],
    );
  } finally {
    stop();
  }
});
