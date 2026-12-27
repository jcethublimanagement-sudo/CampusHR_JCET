import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import {
  SessionReplacedError,
  type AuthRepository,
  type AuthSession,
  type AuthUser,
} from '../src/modules/auth/auth.repository.js';

type StoredUser = Omit<AuthUser, 'employeeId' | 'departmentId'> &
  Partial<Pick<AuthUser, 'employeeId' | 'departmentId'>> & {
    passwordHash: string;
    employeeCode?: string;
  };
type StoredSession = AuthSession & { tokenHash: string };

// In-memory AuthRepository with the same semantics as the Prisma one.
export function createMemoryAuthRepository(users: StoredUser[] = []) {
  const sessions: StoredSession[] = [];
  const signInAttempts = new Map<string, { count: number; startedAt: Date }>();
  const repo: AuthRepository = {
    async findLogin(identifier) {
      const id = identifier.toLowerCase();
      const user = users.find(
        (candidate) =>
          candidate.email === id ||
          candidate.employeeCode?.toLowerCase() === id,
      );
      return user ?? null;
    },
    async findUserById(id) {
      const user = users.find((candidate) => candidate.id === id);
      return user
        ? {
            id: user.id,
            email: user.email,
            status: user.status,
            authVersion: user.authVersion ?? 0,
            role: user.role,
            permissions: user.permissions,
            employeeId: user.employeeId ?? null,
            departmentId: user.departmentId ?? null,
            ...(user.name && { name: user.name }),
          }
        : null;
    },
    async recordLogin() {},
    async createSession(
      { userId, tokenHash, expiresAt, persistent },
      replaces,
    ) {
      if (replaces) {
        const old = sessions.find((session) => session.id === replaces.id);
        if (!old || old.revokedAt || old.expiresAt <= replaces.at)
          throw new SessionReplacedError();
        old.revokedAt = replaces.at;
      }
      sessions.push({
        id: randomUUID(),
        userId,
        tokenHash,
        expiresAt,
        persistent,
        revokedAt: null,
      });
    },
    async findSessionByHash(tokenHash) {
      return (
        sessions.find((session) => session.tokenHash === tokenHash) ?? null
      );
    },
    async endSession(id, at) {
      const session = sessions.find((candidate) => candidate.id === id);
      if (session) Object.assign(session, { revokedAt: at, expiresAt: at });
    },
    async revokeAllSessions(userId, at) {
      for (const session of sessions) {
        if (session.userId === userId && session.expiresAt > at) {
          Object.assign(session, { revokedAt: at, expiresAt: at });
        }
      }
    },
    async findPasswordHash(userId) {
      return users.find((user) => user.id === userId)?.passwordHash ?? null;
    },
    async countSignInAttempt(key, at, windowMs) {
      const row = signInAttempts.get(key);
      const isOpen = row && +row.startedAt > +at - windowMs;
      const count = isOpen ? row.count + 1 : 1;
      signInAttempts.set(key, {
        count,
        startedAt: isOpen ? row.startedAt : at,
      });
      return count;
    },
    async clearSignInAttempts(key) {
      signInAttempts.delete(key);
    },
    async upgradePasswordHash(userId, oldHash, newHash) {
      const user = users.find((candidate) => candidate.id === userId);
      if (user?.passwordHash === oldHash) user.passwordHash = newHash;
    },
    async changePassword(userId, passwordHash, keepSessionId, at, expected) {
      const user = users.find((candidate) => candidate.id === userId);
      if (
        expected &&
        (!user ||
          user.passwordHash !== expected.passwordHash ||
          (user.authVersion ?? 0) !== expected.authVersion)
      )
        throw new Error('Password changed while request was pending.');
      if (user) {
        user.passwordHash = passwordHash;
        user.authVersion = (user.authVersion ?? 0) + 1;
      }
      for (const session of sessions) {
        if (
          session.userId === userId &&
          session.id !== keepSessionId &&
          session.expiresAt > at
        ) {
          Object.assign(session, { revokedAt: at, expiresAt: at });
        }
      }
    },
  };
  return { repo, sessions };
}

// For tests that only exercise auth: domain routes are mounted but never called.
export const unusedPrisma = new Proxy({} as PrismaClient, {
  get() {
    throw new Error('This test should not reach the database.');
  },
});
