import { HttpError } from '../../common/http-error.js';
import { z } from 'zod';
import { writeAudit } from '../../common/audit.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import {
  actingHodSelect,
  isActingHod,
  withActingHodGrants,
} from '../departments/acting-hod.js';

export interface AuthUser {
  id: string;
  email: string;
  status: 'ACTIVE' | 'INACTIVE';
  authVersion?: number;
  role: string;
  /** Granted permission keys, e.g. `leave.approve.department`. */
  permissions: string[];
  /** Linked employee record and its department; null for system accounts. */
  employeeId: string | null;
  departmentId: number | null;
  /** Acting HOD of their department today; the role does not change. */
  actingHod?: boolean;
  /** Employee display name; absent for system accounts. */
  name?: string;
}

/** What it takes to check a password, and nothing more. */
export interface Login {
  id: string;
  status: AuthUser['status'];
  authVersion?: number;
  passwordHash: string;
}

export interface AuthSession {
  id: string;
  userId: string;
  expiresAt: Date;
  persistent: boolean;
  revokedAt: Date | null;
}

export interface NewSession {
  authVersion?: number;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  persistent: boolean;
  userAgent?: string;
  ip?: string;
}

/** The session being replaced was already used or ended. */
export class SessionReplacedError extends Error {}

// The service depends on this shape; tests supply an in-memory version.
export interface AuthRepository {
  /** Finds by email (contains "@") or by employee ID. */
  findLogin(identifier: string): Promise<Login | null>;
  findUserById(id: string): Promise<AuthUser | null>;
  recordLogin(userId: string, at: Date): Promise<void>;
  /**
   * Saves a new session. `replaces` is revoked in the same transaction, so a
   * failure leaves it usable; throws SessionReplacedError if it was not active.
   * RENEWAL_UNCONFIRMED is the one failure where it may already be spent.
   */
  createSession(
    session: NewSession,
    replaces?: { id: string; at: Date },
  ): Promise<void>;
  findSessionByHash(tokenHash: string): Promise<AuthSession | null>;
  /** Ends a session for good (logout): revoked and expired. */
  endSession(id: string, at: Date): Promise<void>;
  /** Ends every session of a user (suspected token theft). */
  revokeAllSessions(userId: string, at: Date): Promise<void>;
  /** The stored hash, to check the current password. */
  findPasswordHash(userId: string): Promise<string | null>;
  /** Counts one more try under `key`; answers how many this window has had. */
  countSignInAttempt(key: string, at: Date, windowMs: number): Promise<number>;
  clearSignInAttempts(key: string): Promise<void>;
  /** Same password, stronger hash: nobody is signed out. */
  upgradePasswordHash(
    userId: string,
    oldHash: string,
    newHash: string,
  ): Promise<void>;
  /**
   * Saves a new password hash and ends every other session of the user;
   * `keepSessionId` (the one making the change) stays signed in.
   */
  changePassword(
    userId: string,
    passwordHash: string,
    keepSessionId: string | null,
    at: Date,
    expected?: { passwordHash: string; authVersion: number },
  ): Promise<void>;
}

// A function, because the Acting HOD dates depend on today.
const userSelect = () =>
  ({
    id: true,
    email: true,
    authVersion: true,
    status: true,
    role: {
      select: {
        name: true,
        permissions: { select: { permission: { select: { key: true } } } },
      },
    },
    employee: {
      select: {
        id: true,
        firstName: true,
        lastName: true,
        ...actingHodSelect(),
      },
    },
  }) as const;

type SelectedUser = {
  id: string;
  email: string;
  status: AuthUser['status'];
  authVersion: number;
  role: { name: string; permissions: { permission: { key: string } }[] };
  employee: {
    id: string;
    departmentId: number;
    firstName: string;
    lastName: string;
    status: string;
    hodDelegationsReceived: { departmentId: number }[];
  } | null;
};
const toAuthUser = <T extends SelectedUser>({ role, employee, ...rest }: T) => {
  const permissions = role.permissions.map(({ permission }) => permission.key);
  const actingHod = employee !== null && isActingHod(employee);
  return {
    ...rest,
    // Archiving turns the login off; this holds if it is turned on again.
    status: employee && employee.status !== 'ACTIVE' ? 'INACTIVE' : rest.status,
    role: role.name,
    permissions: actingHod ? withActingHodGrants(permissions) : permissions,
    ...(actingHod && { actingHod }),
    employeeId: employee?.id ?? null,
    departmentId: employee?.departmentId ?? null,
    ...(employee && {
      name: `${employee.firstName} ${employee.lastName}`.trim(),
    }),
  };
};

// Shares the table that counts reset and sign-up attempts.
const signInKey = (key: string) => `sign-in:${key}`;

export function createPrismaAuthRepository(
  prisma: PrismaClient,
): AuthRepository {
  return {
    findLogin(identifier) {
      // One query with no relations, so finding someone takes no longer than
      // finding nobody.
      return prisma.user.findFirst({
        where: identifier.includes('@')
          ? { email: identifier.toLowerCase() }
          : { employee: { employeeCode: identifier.toUpperCase() } },
        select: {
          id: true,
          status: true,
          authVersion: true,
          passwordHash: true,
        },
      });
    },
    async findUserById(id) {
      // A token for a non-UUID subject is unknown, not a database error.
      if (!z.uuid().safeParse(id).success) return null;
      const user = await prisma.user.findUnique({
        where: { id },
        select: userSelect(),
      });
      return user && toAuthUser(user);
    },
    async recordLogin(userId, at) {
      await prisma.user.update({
        where: { id: userId },
        data: { lastLoginAt: at },
      });
    },
    async createSession(session, replaces) {
      let written = false;
      const save = prisma.$transaction(async (tx) => {
        const { authVersion, ...data } = session;
        // Serialize issuance with recovery, so an old login/refresh cannot
        // recreate a session after the password-reset transaction revoked it.
        const current = await tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT id FROM users WHERE id = ${session.userId}::uuid AND auth_version = ${authVersion ?? 0} AND status = 'ACTIVE' FOR UPDATE`;
        if (!current.length)
          throw new HttpError(401, 'INVALID_SESSION', 'Sign in again.');
        if (replaces) {
          // Conditional update: two concurrent refreshes cannot both succeed.
          const { count } = await tx.refreshSession.updateMany({
            where: {
              id: replaces.id,
              userId: session.userId,
              revokedAt: null,
              expiresAt: { gt: replaces.at },
            },
            data: { revokedAt: replaces.at, lastUsedAt: replaces.at },
          });
          if (!count) throw new SessionReplacedError();
        }
        const created = await tx.refreshSession.create({ data });
        if (replaces)
          await tx.pushDevice.updateMany({
            where: { sessionId: replaces.id, userId: session.userId },
            data: { sessionId: created.id },
          });
        written = true;
      });
      try {
        await save;
      } catch (error) {
        if (!written) throw error;
        // Only the commit's reply may be lost. A row here proves it was saved;
        // no row proves nothing, because a slow commit can still land.
        const saved = await prisma.refreshSession
          .findUnique({ where: { tokenHash: session.tokenHash } })
          .catch(() => null);
        if (!saved)
          throw new HttpError(
            503,
            'RENEWAL_UNCONFIRMED',
            'Sign-in could not be confirmed. Sign in again.',
          );
      }
    },
    findSessionByHash(tokenHash) {
      return prisma.refreshSession.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          persistent: true,
          revokedAt: true,
        },
      });
    },
    async endSession(id, at) {
      await prisma.$transaction([
        prisma.refreshSession.update({
          where: { id },
          data: { revokedAt: at, expiresAt: at },
        }),
        prisma.pushDevice.deleteMany({ where: { sessionId: id } }),
      ]);
    },
    async revokeAllSessions(userId, at) {
      await prisma.$transaction([
        prisma.refreshSession.updateMany({
          where: { userId, expiresAt: { gt: at } },
          data: { revokedAt: at, expiresAt: at },
        }),
        prisma.pushDevice.deleteMany({ where: { userId } }),
      ]);
    },
    async findPasswordHash(userId) {
      if (!z.uuid().safeParse(userId).success) return null;
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { passwordHash: true },
      });
      return user?.passwordHash ?? null;
    },
    async countSignInAttempt(key, at, windowMs) {
      const expired = new Date(at.getTime() - windowMs);
      // One statement, so tries at the same moment each get their own number.
      const [row] = await prisma.$queryRaw<{ count: number }[]>`
        INSERT INTO password_reset_throttles (key, started_at, last_attempt, count)
        VALUES (${signInKey(key)}, ${at}, ${at}, 1)
        ON CONFLICT (key) DO UPDATE SET
          count = CASE WHEN password_reset_throttles.started_at <= ${expired}
            THEN 1 ELSE password_reset_throttles.count + 1 END,
          started_at = CASE WHEN password_reset_throttles.started_at <= ${expired}
            THEN ${at} ELSE password_reset_throttles.started_at END,
          last_attempt = ${at}
        RETURNING count`;
      return row!.count;
    },
    async clearSignInAttempts(key) {
      await prisma.passwordResetThrottle.deleteMany({
        where: { key: signInKey(key) },
      });
    },
    async upgradePasswordHash(userId, oldHash, newHash) {
      await prisma.user.updateMany({
        where: { id: userId, passwordHash: oldHash },
        data: { passwordHash: newHash },
      });
    },
    async changePassword(userId, passwordHash, keepSessionId, at, expected) {
      await prisma.$transaction(async (tx) => {
        const changed = await tx.user.updateMany({
          where: {
            id: userId,
            status: 'ACTIVE',
            ...(expected
              ? {
                  passwordHash: expected.passwordHash,
                  authVersion: expected.authVersion,
                }
              : {}),
          },
          data: { passwordHash, authVersion: { increment: 1 } },
        });
        if (!changed.count)
          throw new HttpError(
            400,
            'PASSWORD_CHANGED',
            'Your password changed while this request was pending. Sign in again.',
          );
        await tx.refreshSession.updateMany({
          where: {
            userId,
            expiresAt: { gt: at },
            ...(keepSessionId ? { NOT: { id: keepSessionId } } : {}),
          },
          data: { revokedAt: at, expiresAt: at },
        });
        await tx.pushDevice.deleteMany({
          where: {
            userId,
            ...(keepSessionId ? { NOT: { sessionId: keepSessionId } } : {}),
          },
        });
        await writeAudit(tx, {
          actorUserId: userId,
          action: 'user.password_change',
          resource: 'user',
          resourceId: userId,
          after: { passwordChanged: true },
        });
      });
    },
  };
}
