import { hashPassword } from '../../common/password-hash.js';
import { randomInt, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../common/http-error.js';
import { writeAudit } from '../../common/audit.js';
import type { PasswordNotice } from '../email/password-notice.js';
import {
  openResetMail,
  sealResetMail,
  otpDigest,
  passwordStamp,
  resetKey,
  type ResetMail,
} from './password-reset.crypto.js';
import { sendResetMail, sendResendResetMail } from './password-reset.mail.js';

const TTL = 600000;
const HOUR = 3600000;
// An hour, here and for sign-up. The whole college can share one address, so
// these are generous.
export const REQUESTS_PER_IP = 200;
export const VERIFIES_PER_IP = 500;
export const NETWORK_BUSY =
  'Too many attempts from this network. Try again in an hour, or use mobile data.';
// The largest count the database column holds.
const NO_LIMIT = 2 ** 31 - 1;

/**
 * How much of the day's email limit each part may use. One internet address
 * shares one count between sign-up and password reset: sign-up may take it to
 * 80%, so a network that used its sign-ups can still reset passwords, and reset
 * to 90%, so one address never takes the last tenth. All sign-ups together stop
 * at 90%. A tenth is rounded up for an address, and each share is at least one,
 * so a limit of 1 or 2 has no room to keep anything back.
 * ponytail: someone with several addresses can still use up the day; add a
 * CAPTCHA if that happens.
 */
export function dailyShares(limit: number) {
  const tenth = Math.ceil(limit / 10);
  return {
    addressSignup: Math.max(1, limit - 2 * tenth),
    addressReset: Math.max(1, limit - tenth),
    signup: limit - Math.floor(limit / 10),
  };
}
/**
 * One address's emails today, from sign-up and password reset together. Both
 * must pass JWT_ACCESS_SECRET, or they would count separately. The Google
 * script counts by UTC day too, so an address cannot carry its share over.
 */
export const addressDayKey = (ip: string, secret: string, now: Date) =>
  `today-ip:${now.toISOString().slice(0, 10)}:${resetKey('ip', ip, secret)}`;
const invalid = () =>
  new HttpError(
    400,
    'INVALID_RESET_CODE',
    'This code is invalid, expired or already used. Request a new code.',
  );
export interface ResetSettings {
  PASSWORD_RESET_ENABLED: boolean;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  PASSWORD_RESET_SCRIPT_URL?: string;
  PASSWORD_RESET_SCRIPT_SECRET?: string;
  PASSWORD_RESET_DAILY_LIMIT: number;
  JWT_ACCESS_SECRET?: string;
}
/** Counts one attempt in each bucket, or answers 429 if one is full. */
export async function reserve(
  tx: Prisma.TransactionClient,
  buckets: {
    key: string;
    max: number;
    window: number;
    cooldown: number;
    message?: string;
  }[],
  now: Date,
) {
  for (const bucket of buckets.sort((a, b) => a.key.localeCompare(b.key))) {
    await tx.passwordResetThrottle.upsert({
      where: { key: bucket.key },
      create: { key: bucket.key, startedAt: now, lastAttempt: new Date(0) },
      update: {},
    });
    await tx.passwordResetThrottle.updateMany({
      where: {
        key: bucket.key,
        startedAt: { lte: new Date(+now - bucket.window) },
      },
      data: { startedAt: now, lastAttempt: new Date(0), count: 0 },
    });
    const { count } = await tx.passwordResetThrottle.updateMany({
      where: {
        key: bucket.key,
        count: { lt: bucket.max },
        // Only with a cooldown: overlapping requests reserve out of order.
        ...(bucket.cooldown > 0 && {
          lastAttempt: { lte: new Date(+now - bucket.cooldown) },
        }),
      },
      data: { count: { increment: 1 }, lastAttempt: now },
    });
    if (!count)
      throw new HttpError(
        429,
        'RESET_RATE_LIMIT',
        bucket.message ??
          'Please wait before trying again. Email codes can be requested once a minute and five times an hour.',
      );
  }
}
/** Counts one reset email against a daily limit; false when it is used up. */
async function hasMailLeft(
  tx: Prisma.TransactionClient,
  bucket: { key: string; max: number },
  now: Date,
) {
  try {
    await reserve(tx, [{ ...bucket, window: 24 * HOUR, cooldown: 0 }], now);
    return true;
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 429)) throw error;
    console.warn(
      `Today’s limit for password-reset emails is reached (${bucket.key.split(':')[0]}).`,
    );
    return false;
  }
}
export function createPasswordResetService(
  prisma: PrismaClient,
  env: ResetSettings,
  // Keeps the mail send alive after the response (waitUntil on Vercel).
  defer: (work: Promise<unknown>) => void = (work) => void work,
  tellPasswordChanged?: PasswordNotice,
) {
  const enabled = !!(
    env.PASSWORD_RESET_ENABLED &&
    (env.RESEND_API_KEY ||
      (env.PASSWORD_RESET_SCRIPT_URL && env.PASSWORD_RESET_SCRIPT_SECRET))
  );
  const secret =
    env.PASSWORD_RESET_SCRIPT_SECRET ||
    env.JWT_ACCESS_SECRET ||
    env.RESEND_API_KEY ||
    '';
  const requireEnabled = () => {
    if (!enabled)
      throw new HttpError(
        503,
        'RESET_UNAVAILABLE',
        'Email password reset is temporarily unavailable. Contact the college office.',
      );
  };
  return {
    enabled,
    async request(email: string, ip: string) {
      requireEnabled();
      const now = new Date(),
        id = randomUUID(),
        otp = randomInt(1000000).toString().padStart(6, '0');
      const accountKey = resetKey('account', email, secret);
      await prisma.$transaction(
        async (tx) => {
          await reserve(
            tx,
            [
              {
                key: 'account:' + accountKey,
                max: 5,
                window: HOUR,
                cooldown: 60000,
              },
              {
                key: 'request-ip:' + resetKey('ip', ip, secret),
                max: REQUESTS_PER_IP,
                window: HOUR,
                cooldown: 0,
                message: NETWORK_BUSY,
              },
            ],
            now,
          );
          const user = await tx.user.findUnique({
            where: { email },
            select: { id: true, email: true, status: true, passwordHash: true },
          });
          const isActive = user?.status === 'ACTIVE';
          // Made-up emails count in a bucket that never fills, so they cannot
          // use up the day. The reply and the queries are the same either way,
          // so neither tells who has an account.
          const uncounted = { key: 'global-unknown', max: NO_LIMIT };
          const { addressReset } = dailyShares(env.PASSWORD_RESET_DAILY_LIMIT);
          const hasShare = await hasMailLeft(
            tx,
            isActive
              ? {
                  key: addressDayKey(ip, env.JWT_ACCESS_SECRET || secret, now),
                  max: addressReset,
                }
              : uncounted,
            now,
          );
          // An address past its share must not use up the total either.
          const hasMail = await hasMailLeft(
            tx,
            isActive && hasShare
              ? {
                  // The same UTC day as the share, or an address could spend
                  // two shares of one total around midnight.
                  key: `global-request:${now.toISOString().slice(0, 10)}`,
                  max: env.PASSWORD_RESET_DAILY_LIMIT,
                }
              : uncounted,
            now,
          );
          const active = isActive && hasShare && hasMail ? user : null;
          const mail: ResetMail = {
            action: 'password-reset',
            requestId: id,
            to: email,
            otp,
            issuedAt: +now,
            expiresAt: +now + TTL,
          };
          const encrypted = sealResetMail(mail, secret);
          // Earlier codes keep working, so nobody can cancel someone else's.
          await tx.passwordResetChallenge.create({
            data: {
              id,
              accountKey,
              userId: active?.id,
              otpHash: otpDigest(id, otp, secret),
              passwordStamp: active ? passwordStamp(active.passwordHash) : null,
              expiresAt: new Date(+now + TTL),
              encryptedMail: active ? encrypted : null,
            },
          });
        },
        { timeout: 20000, maxWait: 10000 },
      );
      if (process.env.NODE_ENV !== 'test') {
        defer(drainResetMail(prisma, env));
      }
      return {
        challengeId: id,
        expiresIn: 600,
        resendAfter: 60,
        message:
          'If an active account uses this email, a six-digit code will arrive shortly. Check your inbox and spam folder.',
      };
    },
    async confirm(id: string, code: string, newPassword: string, ip: string) {
      requireEnabled();
      const now = new Date();
      await prisma.$transaction(
        (tx) =>
          reserve(
            tx,
            [
              {
                key: 'verify-ip:' + resetKey('ip', ip, secret),
                max: VERIFIES_PER_IP,
                window: HOUR,
                cooldown: 0,
                message: NETWORK_BUSY,
              },
            ],
            now,
          ),
        { timeout: 20000, maxWait: 10000 },
      );
      const hash = await hashPassword(newPassword);
      const changed = await prisma.$transaction(
        async (tx) => {
          // The login first, as when its email changes, so the two cannot lock
          // each other. Runs for every code, with or without an account.
          await tx.$queryRaw`
            SELECT id FROM users
            WHERE id = (
              SELECT user_id FROM password_reset_challenges
              WHERE id = ${id}::uuid
            )
            FOR NO KEY UPDATE`;
          // Conditional update locks this challenge; wrong attempts commit, while
          // concurrent valid submissions cannot both consume the same code.
          const attempt = await tx.passwordResetChallenge.updateMany({
            where: {
              id,
              consumedAt: null,
              expiresAt: { gt: now },
              attempts: { lt: 5 },
            },
            data: { attempts: { increment: 1 } },
          });
          if (!attempt.count) return null;
          const row = await tx.passwordResetChallenge.findUniqueOrThrow({
            where: { id },
            include: { user: true },
          });
          if (
            row.otpHash !== otpDigest(id, code, secret) ||
            !row.user ||
            row.user.status !== 'ACTIVE' ||
            // The login has moved to another email since.
            row.accountKey !== resetKey('account', row.user.email, secret) ||
            row.passwordStamp !== passwordStamp(row.user.passwordHash)
          )
            return null;
          const updated = await tx.user.updateMany({
            where: {
              id: row.user.id,
              passwordHash: row.user.passwordHash,
              status: 'ACTIVE',
            },
            data: { passwordHash: hash, authVersion: { increment: 1 } },
          });
          if (!updated.count) return null;
          await tx.passwordResetChallenge.updateMany({
            where: { userId: row.user.id, consumedAt: null },
            data: { consumedAt: now, encryptedMail: null },
          });
          await tx.refreshSession.updateMany({
            where: { userId: row.user.id },
            data: { expiresAt: now, revokedAt: now },
          });
          await tx.pushDevice.deleteMany({ where: { userId: row.user.id } });
          await writeAudit(tx, {
            actorUserId: row.user.id,
            action: 'user.password_reset',
            resource: 'user',
            resourceId: row.user.id,
            after: { passwordReset: true },
          });
          return row.user.email;
        },
        { timeout: 20000, maxWait: 10000 },
      );
      if (!changed) throw invalid();
      tellPasswordChanged?.(changed);
      return {
        passwordUpdated: true,
        message: 'Password updated. Sign in with your new password.',
      };
    },
  };
}

/** One bounded durable-outbox tick, also used with a fake sender in DB tests. */
export async function deliverResetMail(
  prisma: PrismaClient,
  env: ResetSettings,
  sender: (mail: ResetMail) => Promise<void> = (mail) => {
    if (env.RESEND_API_KEY) {
      return sendResendResetMail(env.RESEND_API_KEY, env.RESEND_FROM, mail);
    }
    return sendResetMail(
      env.PASSWORD_RESET_SCRIPT_URL!,
      env.PASSWORD_RESET_SCRIPT_SECRET!,
      mail,
    );
  },
) {
  const secret =
    env.PASSWORD_RESET_SCRIPT_SECRET ||
    env.JWT_ACCESS_SECRET ||
    env.RESEND_API_KEY ||
    '';
  if (
    !env.PASSWORD_RESET_ENABLED ||
    !secret ||
    (!env.RESEND_API_KEY && !env.PASSWORD_RESET_SCRIPT_URL)
  )
    return false;
  const now = new Date();
  const due = {
    consumedAt: null,
    encryptedMail: { not: null },
    userId: { not: null },
    user: { status: 'ACTIVE' as const },
    expiresAt: { gt: now },
    deliveryAttempts: { lt: 3 },
    nextDeliveryAt: { lte: now },
    OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
  };
  const row = await prisma.passwordResetChallenge.findFirst({
    where: due,
    orderBy: { createdAt: 'asc' },
  });
  if (!row) return false;
  const lease = new Date(+now + 70000);
  const claimed = await prisma.passwordResetChallenge.updateMany({
    where: { ...due, id: row.id },
    data: { leaseUntil: lease, deliveryAttempts: { increment: 1 } },
  });
  if (!claimed.count) return false;
  try {
    const mail = openResetMail(row.encryptedMail!, secret);
    if (Date.now() - mail.issuedAt > 120000) throw new Error('Stale mail');
    await sender(mail);
    await prisma.passwordResetChallenge.updateMany({
      where: { id: row.id, leaseUntil: lease },
      data: { encryptedMail: null, deliveredAt: new Date(), leaseUntil: null },
    });
  } catch (error) {
    const exhausted =
      row.deliveryAttempts >= 2 || +now - +row.createdAt > 90000;
    await prisma.passwordResetChallenge.updateMany({
      where: { id: row.id, leaseUntil: lease },
      data: {
        leaseUntil: null,
        nextDeliveryAt: new Date(
          Date.now() + 15000 * (row.deliveryAttempts + 1),
        ),
        ...(exhausted ? { encryptedMail: null } : {}),
      },
    });
    console.warn(
      'Password-reset mail delivery was not confirmed. Check relay configuration and quota.',
      error,
    );
  }
  return true;
}
/**
 * Sends due reset mail (up to three) and purges expired challenges. Runs after
 * each reset request; never rejects, so it is safe to hand to waitUntil.
 * ponytail: a failed send is retried by the next reset request, since Vercel
 * Hobby cron runs once a day. Add a /api/cron route when on Pro.
 */
export async function drainResetMail(
  prisma: PrismaClient,
  env: ResetSettings,
): Promise<void> {
  try {
    for (let i = 0; i < 3; i++) {
      if (!(await deliverResetMail(prisma, env))) break;
    }
    const cutoff = new Date(Date.now() - 2 * 24 * HOUR);
    await prisma.passwordResetChallenge.deleteMany({
      where: { expiresAt: { lt: cutoff } },
    });
    await prisma.passwordResetThrottle.deleteMany({
      where: { lastAttempt: { lt: cutoff } },
    });
  } catch {
    console.warn('Password-reset delivery unavailable.');
  }
}
