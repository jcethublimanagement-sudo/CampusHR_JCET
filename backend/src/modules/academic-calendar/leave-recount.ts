// Counts the days of saved leave again when the calendar changes.
import { writeAudit, type AuditEntry } from '../../common/audit.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { readNotificationPrefs } from '../settings/settings.routes.js';
import type { AcademicCalendarRepository } from './academic-calendar.repository.js';
import type { AcademicCalendarService } from './academic-calendar.service.js';
import { cachedCalendar } from './cached-calendar.js';
import { isoDay } from './calendar-rules.js';

const recountSelect = {
  id: true,
  employeeId: true,
  departmentId: true,
  startDate: true,
  endDate: true,
  halfDay: true,
  days: true,
  status: true,
  policySnapshot: true,
  leaveType: { select: { code: true } },
  employee: { select: { designation: { select: { category: true } } } },
} satisfies Prisma.LeaveRequestSelect;
type LiveLeave = Prisma.LeaveRequestGetPayload<{
  select: typeof recountSelect;
}>;

const inCalendarDays = ({ policySnapshot }: LiveLeave) =>
  (policySnapshot as { entitlementUnit?: string } | null)?.entitlementUnit ===
  'CALENDAR_DAYS';

/** Counts with the same calendar functions as a new leave request. */
async function countDays(calendar: AcademicCalendarService, leave: LiveLeave) {
  const { startDate, endDate, halfDay, departmentId, employee } = leave;
  const context = {
    departmentId,
    employeeType: employee.designation.category,
  };
  let days: number;
  if (leave.leaveType.code === 'VL') {
    const counted = await calendar.countVacationDays(
      startDate,
      endDate,
      context,
    );
    // Working days outside a vacation were charged if none was declared then.
    days = counted.days + counted.outside.length;
  } else {
    days = await calendar.getWorkingDaysBetween(startDate, endDate, context);
  }
  return halfDay ? days / 2 : days;
}

const formatDays = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;

function messageFor(leave: LiveLeave, days: number) {
  const [start, end] = [isoDay(leave.startDate), isoDay(leave.endDate)];
  const dates = start === end ? `on ${start}` : `from ${start} to ${end}`;
  const change = Math.abs(leave.days - days);
  const isOne = change === 1;
  return {
    title: `Your leave now counts as ${formatDays(days)}`,
    body: `The college calendar has changed. Your leave ${dates} now counts as ${formatDays(days)} instead of ${formatDays(leave.days)}. ${
      days < leave.days
        ? `${formatDays(change)} ${isOne ? 'is' : 'are'} back in your leave balance.`
        : `${change} more ${isOne ? 'day is' : 'days are'} taken from your leave balance.`
    }`,
  };
}

/**
 * The most each request may be charged: its days before any recount. A recount
 * never goes above that, so it is the highest figure on record.
 */
async function firstCharged(tx: Prisma.TransactionClient, leaves: LiveLeave[]) {
  const charged = new Map(leaves.map(({ id, days }) => [id, days]));
  const records = await tx.auditLog.findMany({
    where: {
      resource: 'leave_request',
      resourceId: { in: [...charged.keys()] },
      action: 'leave.recount',
    },
    select: { resourceId: true, beforeJson: true },
  });
  for (const { resourceId, beforeJson } of records) {
    const { days } = beforeJson as { days: number };
    charged.set(resourceId, Math.max(charged.get(resourceId)!, days));
  }
  return charged;
}

/**
 * Counts waiting and approved leave that includes any of `dates` again, and
 * tells each person whose days changed. Removing an entry gives back what
 * adding it took off, but never more than was first charged. Run in the
 * transaction that changes the calendar: an approval made meanwhile then
 * fails and is asked to refresh, as the request has changed.
 */
export async function recountLeave(
  tx: Prisma.TransactionClient,
  repository: AcademicCalendarRepository,
  dates: Date[],
  by: Pick<AuditEntry, 'actorUserId' | 'ip'>,
) {
  const times = dates.map((date) => date.getTime()).sort((a, b) => a - b);
  const live = await tx.leaveRequest.findMany({
    where: {
      status: { in: ['PENDING', 'APPROVED'] },
      startDate: { lte: new Date(times.at(-1)!) },
      endDate: { gte: new Date(times[0]!) },
    },
    select: recountSelect,
  });
  const affected = live.filter(
    (leave) =>
      !inCalendarDays(leave) &&
      times.some(
        (time) =>
          leave.startDate.getTime() <= time && time <= leave.endDate.getTime(),
      ),
  );
  if (affected.length === 0) return;

  const starts = affected.map(({ startDate }) => startDate.getTime());
  const ends = affected.map(({ endDate }) => endDate.getTime());
  const calendar = await cachedCalendar(
    repository,
    new Date(Math.min(...starts)),
    new Date(Math.max(...ends)),
  );
  const charged = await firstCharged(tx, affected);
  const recounted: { leave: LiveLeave; days: number }[] = [];
  for (const leave of affected) {
    const days = Math.min(
      charged.get(leave.id)!,
      await countDays(calendar, leave),
    );
    if (days !== leave.days) recounted.push({ leave, days });
  }
  if (recounted.length === 0) return;

  for (const days of new Set(recounted.map((row) => row.days))) {
    await tx.leaveRequest.updateMany({
      where: {
        id: {
          in: recounted
            .filter((row) => row.days === days)
            .map(({ leave }) => leave.id),
        },
      },
      data: { days },
    });
  }
  for (const { leave, days } of recounted) {
    await writeAudit(tx, {
      ...by,
      action: 'leave.recount',
      resource: 'leave_request',
      resourceId: leave.id,
      before: { days: leave.days },
      after: { days },
    });
  }
  await notify(tx, recounted);
}

/** Saved with the change, so nobody is told of one that was undone. */
async function notify(
  tx: Prisma.TransactionClient,
  recounted: { leave: LiveLeave; days: number }[],
) {
  if (!(await readNotificationPrefs(tx as PrismaClient)).inAppNotifications)
    return;
  const users = await tx.user.findMany({
    where: {
      employeeId: { in: recounted.map(({ leave }) => leave.employeeId) },
      status: 'ACTIVE',
    },
    select: { id: true, employeeId: true },
  });
  const userOf = new Map(users.map((user) => [user.employeeId, user.id]));
  await tx.notification.createMany({
    data: recounted.flatMap(({ leave, days }) => {
      const userId = userOf.get(leave.employeeId);
      return userId
        ? [
            {
              userId,
              kind: 'leave.recounted',
              ...messageFor(leave, days),
              link: `/leave?tab=mine&request=${leave.id}`,
            },
          ]
        : [];
    }),
  });
}
