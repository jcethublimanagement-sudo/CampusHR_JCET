// Calls every route the app registers, and reports how each one answers people
// who should be turned away. Used by route-permissions.test.ts.
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { envSchema } from '../src/config/env.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import type { AuthRepository } from '../src/modules/auth/auth.repository.js';

interface Layer {
  handle: unknown;
  route?: { path: string | string[]; methods: Record<string, boolean> };
}
type RouterLike = { stack: Layer[] };
type Use = (this: RouterLike, ...args: unknown[]) => unknown;

const ID = '00000000-0000-4000-8000-000000000001';
const SECRET = 'route-permissions-test-secret-0123456789';

/** Builds the app while noting the address each router is mounted at. */
function build(authRepository: AuthRepository) {
  const mounts: { parent: RouterLike; path: string; child: RouterLike }[] = [];
  const proto = express.Router.prototype as unknown as { use: Use };
  const original = proto.use;
  proto.use = function (...args) {
    const path = typeof args[0] === 'string' ? args[0] : '';
    for (const child of args)
      if (typeof child === 'function' && 'stack' in child)
        mounts.push({ parent: this, path, child: child as never });
    return original.apply(this, args);
  };
  try {
    const unused = new Proxy(
      {},
      {
        get: (_target, key) => {
          if (key === 'then') return undefined;
          throw new Error('The route reached the database.');
        },
      },
    ) as PrismaClient;
    const limit = Number.MAX_SAFE_INTEGER;
    const app = createApp(
      envSchema.parse({
        NODE_ENV: 'test',
        PORT: 4000,
        DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
        JWT_ACCESS_SECRET: SECRET,
        CORS_ORIGIN: 'http://localhost',
      }),
      {
        authRepository,
        prisma: unused,
        webDir: 'no-web-build',
        limits: { perUser: limit, changesPerUser: limit, perAddress: limit },
      },
    );
    const routes: string[] = [];
    const walk = (router: RouterLike, prefix: string) => {
      for (const layer of router.stack) {
        if (layer.route)
          for (const method of Object.keys(layer.route.methods))
            for (const end of [layer.route.path].flat()) {
              const path = `${prefix}${end}`.replace(/(.)\/$/, '$1');
              routes.push(`${method.toUpperCase()} ${path}`);
            }
        else
          for (const mount of mounts)
            if (mount.parent === router && mount.child === layer.handle)
              walk(mount.child, prefix + mount.path);
      }
    };
    walk(app.router as unknown as RouterLike, '');
    return { app, routes: [...new Set(routes)] };
  } finally {
    proto.use = original;
  }
}

export interface RouteAnswer {
  route: string;
  /** Status without signing in. */
  signedOut: number;
  /** Status for someone signed in who has been granted nothing. */
  withoutGrants: number;
  /** The permission it then asked for, such as `leave.read`. */
  asked: string | null;
}

export async function probeRoutes(): Promise<RouteAnswer[]> {
  const asked = new Set<string>();
  // Notes what is looked for, and grants none of it.
  const permissions = Object.assign([] as string[], {
    includes: (grant: string) => {
      asked.add(grant.replace(/\.[^.]+$/, ''));
      return false;
    },
  });
  const { app, routes } = build({
    findUserById: async () => ({
      id: ID,
      email: 'nobody@example.test',
      role: 'Faculty',
      status: 'ACTIVE',
      permissions,
      employeeId: ID,
      departmentId: 1,
    }),
  } as unknown as AuthRepository);
  const token = jwt.sign({ role: 'Faculty', version: 0 }, SECRET, {
    issuer: 'campushr-api',
    audience: 'campushr',
    subject: ID,
    expiresIn: 600,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const call = async (route: string, authorization?: string) => {
    const [method, path] = route.split(' ') as [string, string];
    const url = path.replace(/:[a-zA-Z]+/g, ID);
    const response = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(authorization && { authorization }),
      },
      body: method === 'GET' ? undefined : '{}',
    });
    await response.arrayBuffer();
    return response.status;
  };
  const answers: RouteAnswer[] = [];
  // A route that gets past its checks fails on the missing database; quietly.
  const { error } = console;
  console.error = () => {};
  try {
    for (const route of routes) {
      const signedOut = await call(route);
      asked.clear();
      const withoutGrants = await call(route, `Bearer ${token}`);
      answers.push({
        route,
        signedOut,
        withoutGrants,
        asked: [...asked].join(' + ') || null,
      });
    }
  } finally {
    console.error = error;
    server.close();
  }
  return answers;
}
