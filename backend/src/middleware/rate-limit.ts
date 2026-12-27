import type { RequestHandler } from 'express';
import { HttpError } from '../common/http-error.js';
import type { AuthService } from '../modules/auth/auth.service.js';

// Counts attempts per key in a fixed window.
// ponytail: in-memory, per process, so each server instance counts on its own.
// Wrong passwords, reset codes and sign-ups are also counted in the database.
export function createFailureLimiter(max: number, windowMs: number) {
  const counts = new Map<string, { count: number; resetAt: number }>();
  // Expired keys are dropped once a minute so the map cannot grow without bound.
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of counts) {
      if (entry.resetAt <= now) counts.delete(key);
    }
  }, 60_000).unref();

  function current(key: string, now: number) {
    const entry = counts.get(key);
    if (entry && entry.resetAt <= now) counts.delete(key);
    return counts.get(key);
  }

  return {
    isBlocked(key: string, now = Date.now()) {
      return (current(key, now)?.count ?? 0) >= max;
    },
    /** Count an attempt. Call before the slow check so parallel requests count. */
    hit(key: string, now = Date.now()) {
      const entry = current(key, now);
      counts.set(key, {
        count: (entry?.count ?? 0) + 1,
        resetAt: entry?.resetAt ?? now + windowMs,
      });
    },
    /** Undo one counted attempt (it succeeded). */
    forgive(key: string, now = Date.now()) {
      const entry = current(key, now);
      if (entry) entry.count = Math.max(0, entry.count - 1);
    },
    reset(key: string) {
      counts.delete(key);
    },
  };
}

const MINUTE_MS = 60_000;
/** Signing in, renewing a session every 15 minutes, and signing out. */
const SESSION_ROUTE = /^\/auth\/(native\/)?(login|refresh|logout)\/?$/i;
export const REQUEST_LIMITS = {
  /** Everything one signed-in person does; a busy screen makes about 15. */
  perUser: 300,
  /** Of those, saves and deletes. */
  changesPerUser: 100,
  /**
   * Signed out. The whole campus shares one address, so this is generous, and
   * session routes have as many again of their own.
   */
  perAddress: 1000,
} as const;

/**
 * Caps requests a minute on every route. Signed-in people are counted by
 * account, so nobody on the campus network can use up someone else's share.
 */
export function limitRequests(
  auth: AuthService,
  limits: Record<keyof typeof REQUEST_LIMITS, number> = REQUEST_LIMITS,
): RequestHandler {
  const people = createFailureLimiter(limits.perUser, MINUTE_MS);
  const changes = createFailureLimiter(limits.changesPerUser, MINUTE_MS);
  const addresses = createFailureLimiter(limits.perAddress, MINUTE_MS);
  // Apart, so other traffic cannot stop the campus signing in or staying in.
  const sessions = createFailureLimiter(limits.perAddress, MINUTE_MS);

  /** Whose token this is by its signature; the route still checks the account. */
  function holder(authorization: string | undefined) {
    const [scheme, token] = authorization?.split(' ') ?? [];
    if (scheme !== 'Bearer' || !token) return undefined;
    try {
      return auth.verifyAccessToken(token).userId;
    } catch {
      return undefined;
    }
  }

  return (req, res, next) => {
    const userId = holder(req.get('authorization'));
    const key = userId ?? req.ip ?? 'unknown';
    const counters = !userId
      ? [SESSION_ROUTE.test(req.path) ? sessions : addresses]
      : ['GET', 'HEAD', 'OPTIONS'].includes(req.method)
        ? [people]
        : [people, changes];
    if (counters.some((counter) => counter.isBlocked(key))) {
      res.set('Retry-After', String(MINUTE_MS / 1000));
      throw new HttpError(
        429,
        'TOO_MANY_REQUESTS',
        'Too many requests in a short time. Wait a minute and try again.',
      );
    }
    for (const counter of counters) counter.hit(key);
    next();
  };
}
