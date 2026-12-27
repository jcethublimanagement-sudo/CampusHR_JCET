import { createHash, createHmac, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { HttpError } from '../../common/http-error.js';
import {
  hashPassword,
  needsRehash,
  verifyLogin,
  verifyPassword,
} from '../../common/password-hash.js';
import type { PasswordNotice } from '../email/password-notice.js';
import {
  SessionReplacedError,
  type AuthRepository,
  type AuthUser,
} from './auth.repository.js';
import { widestScope, type Scope } from './permissions.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Two tabs or a network retry can refresh with the same token at once.
const REUSE_GRACE_MS = 10_000;
const JWT_OPTIONS = { issuer: 'campushr-api', audience: 'campushr' } as const;

/** Wrong passwords allowed for one email or employee ID from one address. */
export const SIGN_IN_ATTEMPTS = 5;
export const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;

export interface ClientMeta {
  userAgent?: string;
  ip?: string;
}

export interface PublicUser {
  id: string;
  email: string;
  role: string;
  permissions: string[];
  employeeId: string | null;
  departmentId: number | null;
  /** Present during the dates someone is Acting HOD of their department. */
  actingHod?: boolean;
  name?: string;
}

/** Who is acting and how far their permission reaches. */
export interface Access {
  scope: Scope;
  userId: string;
  role?: string;
  employeeId: string | null;
  departmentId: number | null;
  /** Acting HOD of `departmentId` today (departments/acting-hod.ts). */
  actingHod?: boolean;
}

export interface AuthResult {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  /** Whether the refresh cookie should outlive the browser session. */
  persistent: boolean;
  user: PublicUser;
}

export interface AccessClaims {
  userId: string;
  role: string;
}

const invalidCredentials = () =>
  new HttpError(
    401,
    'INVALID_CREDENTIALS',
    'Incorrect employee ID, email or password.',
  );
export const tooManySignIns = () =>
  new HttpError(
    429,
    'TOO_MANY_ATTEMPTS',
    'Too many sign-in attempts. Try again in 15 minutes.',
  );
const invalidSession = () =>
  new HttpError(
    401,
    'SESSION_EXPIRED',
    'Your session has ended. Sign in again.',
  );

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

const toPublic = ({
  id,
  email,
  role,
  permissions,
  employeeId,
  departmentId,
  actingHod,
  name,
}: AuthUser): PublicUser => ({
  id,
  email,
  role,
  permissions,
  employeeId,
  departmentId,
  ...(actingHod && { actingHod }),
  ...(name && { name }),
});

export function createAuthService(
  repo: AuthRepository,
  accessSecret: string,
  now: () => Date = () => new Date(),
  tellPasswordChanged?: PasswordNotice,
) {
  async function issue(
    user: AuthUser,
    meta: ClientMeta,
    persistent: boolean,
    replacesSessionId?: string,
  ): Promise<AuthResult> {
    const refreshToken = randomBytes(32).toString('base64url');
    // Signed first: nothing may fail once the old session is replaced.
    const accessToken = jwt.sign(
      { role: user.role, version: user.authVersion ?? 0 },
      accessSecret,
      {
        ...JWT_OPTIONS,
        subject: user.id,
        algorithm: 'HS256',
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      },
    );
    await repo.createSession(
      {
        userId: user.id,
        authVersion: user.authVersion ?? 0,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(now().getTime() + REFRESH_TOKEN_TTL_MS),
        persistent,
        userAgent: meta.userAgent?.slice(0, 512),
        ip: meta.ip,
      },
      replacesSessionId ? { id: replacesSessionId, at: now() } : undefined,
    );
    return {
      accessToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
      persistent,
      user: toPublic(user),
    };
  }

  return {
    async login(
      identifier: string,
      password: string,
      meta: ClientMeta,
      remember = false,
    ) {
      const found = await repo.findLogin(identifier);
      // A new login or password changes this, so the count starts afresh with it.
      const version = found ? (found.authVersion ?? 0) : 'none';
      const attemptKey = createHmac('sha256', accessSecret)
        .update(`sign-in\n${meta.ip ?? 'unknown'}\n${identifier}\n${version}`)
        .digest('hex');
      // Counted in the database and before the password is checked, so neither
      // several server instances nor guesses sent together get extra tries.
      const attempts = await repo.countSignInAttempt(
        attemptKey,
        now(),
        SIGN_IN_WINDOW_MS,
      );
      if (attempts > SIGN_IN_ATTEMPTS) throw tooManySignIns();
      // Deactivated accounts get the same answer as wrong passwords.
      const login = found?.status === 'ACTIVE' ? found : null;
      if (!(await verifyLogin(password, login?.passwordHash)) || !login)
        throw invalidCredentials();
      if (needsRehash(password, login.passwordHash)) {
        // The person is already in; a failure here only waits for next time.
        try {
          await repo.upgradePasswordHash(
            login.id,
            login.passwordHash,
            await hashPassword(password),
          );
        } catch (error) {
          console.error('Could not save the stronger password hash', error);
        }
      }
      const [user] = await Promise.all([
        repo.findUserById(login.id),
        repo.clearSignInAttempts(attemptKey),
        repo.recordLogin(login.id, now()),
      ]);
      // Deactivated, or given a new password, since it was checked.
      if (
        user?.status !== 'ACTIVE' ||
        (user.authVersion ?? 0) !== (login.authVersion ?? 0)
      )
        throw invalidCredentials();
      return issue(user, meta, remember);
    },

    async refresh(refreshToken: string | undefined, meta: ClientMeta) {
      if (!refreshToken) throw invalidSession();
      const session = await repo.findSessionByHash(hashToken(refreshToken));
      // Logged-out and theft-revoked sessions are expired, so they stop here.
      if (!session || session.expiresAt <= now()) throw invalidSession();
      if (!session.revokedAt) {
        const user = await repo.findUserById(session.userId);
        if (!user || user.status !== 'ACTIVE') throw invalidSession();
        try {
          return await issue(user, meta, session.persistent, session.id);
        } catch (error) {
          if (!(error instanceof SessionReplacedError)) throw error;
        }
      }
      // Already rotated. Within a few seconds this is a duplicate request
      // (two tabs, a retry); later it means the old token was stolen.
      const revokedAt = session.revokedAt?.getTime() ?? now().getTime();
      if (now().getTime() - revokedAt < REUSE_GRACE_MS) {
        throw new HttpError(
          409,
          'REFRESH_IN_PROGRESS',
          'Session is being refreshed. Retry the request.',
        );
      }
      await repo.revokeAllSessions(session.userId, now());
      throw invalidSession();
    },

    async logout(refreshToken: string | undefined) {
      if (!refreshToken) return;
      const session = await repo.findSessionByHash(hashToken(refreshToken));
      if (session) await repo.endSession(session.id, now());
    },

    /**
     * Checks `permission` (`resource.action`) against the database, so a
     * deactivated user or a changed role takes effect immediately.
     * Returns the widest granted scope and the user's employee context.
     * `loaded` is the user this same request has already read.
     */
    async authorize(
      userId: string,
      permission: string,
      loaded?: AuthUser,
    ): Promise<Access> {
      const user = loaded ?? (await repo.findUserById(userId));
      if (!user || user.status !== 'ACTIVE') throw invalidSession();
      const scope = widestScope(user.permissions, permission);
      if (!scope) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You don’t have permission to do this.',
        );
      }
      return {
        scope,
        userId,
        role: user.role,
        employeeId: user.employeeId,
        departmentId: user.departmentId,
        ...(user.actingHod && { actingHod: true }),
      };
    },

    /**
     * Changes the user's own password after checking the current one, and
     * signs out every other session; `refreshToken` (this browser) stays.
     */
    async changePassword(
      userId: string,
      currentPassword: string,
      newPassword: string,
      refreshToken: string | undefined,
    ) {
      const user = await repo.findUserById(userId);
      const hash = await repo.findPasswordHash(userId);
      if (!user || user.status !== 'ACTIVE' || !hash) throw invalidSession();
      if (!(await verifyPassword(currentPassword, hash))) {
        throw new HttpError(
          400,
          'WRONG_PASSWORD',
          'Your current password is not right.',
        );
      }
      if (currentPassword === newPassword) {
        throw new HttpError(
          400,
          'SAME_PASSWORD',
          'Choose a password different from your current one.',
        );
      }
      const session = refreshToken
        ? await repo.findSessionByHash(hashToken(refreshToken))
        : null;
      await repo.changePassword(
        userId,
        await hashPassword(newPassword),
        session?.userId === userId &&
          !session.revokedAt &&
          session.expiresAt > now()
          ? session.id
          : null,
        now(),
        { passwordHash: hash, authVersion: user.authVersion ?? 0 },
      );
      tellPasswordChanged?.(user.email);
    },

    async me(userId: string) {
      const user = await repo.findUserById(userId);
      if (!user || user.status !== 'ACTIVE') throw invalidSession();
      return toPublic(user);
    },

    async authenticateAccessToken(
      token: string,
    ): Promise<AccessClaims & { user: AuthUser }> {
      const access = this.verifyAccessToken(token);
      const claims = jwt.decode(token) as jwt.JwtPayload;
      const version = claims.version ?? 0;
      const user = await repo.findUserById(access.userId);
      if (
        !Number.isSafeInteger(version) ||
        !user ||
        user.status !== 'ACTIVE' ||
        (user.authVersion ?? 0) !== version
      )
        throw invalidSession();
      return { ...access, user };
    },

    verifyAccessToken(token: string): AccessClaims {
      try {
        const claims = jwt.verify(token, accessSecret, {
          ...JWT_OPTIONS,
          algorithms: ['HS256'],
        });
        if (
          typeof claims === 'string' ||
          typeof claims.sub !== 'string' ||
          typeof claims.role !== 'string'
        ) {
          throw new Error('Malformed claims');
        }
        return { userId: claims.sub, role: claims.role };
      } catch {
        throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
      }
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
