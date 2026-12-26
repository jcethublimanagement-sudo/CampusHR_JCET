import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { sendStaffReminders } from '../employees/staff-reminders.js';
import {
  copyPoliciesToYear,
  targetPolicyYear,
} from '../leave/leave-policy-year.js';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function matchesBearerSecret(
  header: string | undefined,
  secret: string,
): boolean {
  if (!header?.startsWith('Bearer ')) return false;
  const candidate = Buffer.from(header.slice('Bearer '.length));
  const expected = Buffer.from(secret);
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

export function createCronCleanupRouter(
  prisma: PrismaClient,
  cronSecret?: string,
) {
  return Router().get('/cleanup', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!cronSecret) {
      res.status(503).json({
        error: {
          code: 'CRON_DISABLED',
          message: 'CRON_SECRET is not configured.',
        },
      });
      return;
    }
    if (!matchesBearerSecret(req.headers.authorization, cronSecret)) {
      res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Invalid cron authorization.',
        },
      });
      return;
    }

    const now = Date.now();
    const thirtyDaysAgo = new Date(now - THIRTY_DAYS_MS);
    const sevenDaysAgo = new Date(now - SEVEN_DAYS_MS);

    const [sessions, challenges, throttles, unverified] = await Promise.all([
      prisma.refreshSession.deleteMany({
        where: {
          OR: [
            { expiresAt: { lt: thirtyDaysAgo } },
            { revokedAt: { lt: thirtyDaysAgo } },
          ],
        },
      }),
      prisma.passwordResetChallenge.deleteMany({
        where: { expiresAt: { lt: thirtyDaysAgo } },
      }),
      prisma.passwordResetThrottle.deleteMany({
        where: { lastAttempt: { lt: sevenDaysAgo } },
      }),
      // Sign-ups whose emailed code was never entered.
      prisma.accountRequest.deleteMany({
        where: {
          verifiedAt: null,
          createdAt: { lt: new Date(now - ONE_DAY_MS) },
        },
      }),
    ]);

    // Last, so a failure here (logged, 500) never stops the purge, and neither
    // of these two stops the other.
    const [policies, reminders] = await Promise.allSettled([
      copyPoliciesToYear(prisma, targetPolicyYear(new Date(now))),
      sendStaffReminders(prisma, new Date(now)),
    ]);
    if (policies.status === 'rejected') {
      if (reminders.status === 'rejected') {
        console.error('Staff reminders failed.', reminders.reason);
      }
      throw policies.reason;
    }
    if (reminders.status === 'rejected') throw reminders.reason;

    res.json({
      status: 'ok',
      purged: {
        refreshSessions: sessions.count,
        passwordResetChallenges: challenges.count,
        passwordResetThrottles: throttles.count,
        unverifiedAccountRequests: unverified.count,
      },
      policiesCreated: policies.value,
      remindersSent: reminders.value,
    });
  });
}
