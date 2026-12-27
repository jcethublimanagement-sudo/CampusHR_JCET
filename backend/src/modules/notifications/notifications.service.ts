import { randomUUID } from 'node:crypto';
import { HttpError } from '../../common/http-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Access } from '../auth/auth.service.js';
import type {
  NewNotification,
  NotificationRepository,
} from './notifications.repository.js';
import type { AnnouncementInput, ListQuery } from './notifications.schema.js';
import type { EmailService } from '../email/email.service.js';

/** What other modules use to tell people something happened. */
export interface Notifier {
  /**
   * Everyone with `role` (an HOD only in `departmentId`), except one employee.
   * Requests an Acting HOD decides also reach the Acting HOD.
   */
  notifyRole(
    role: string,
    departmentId: number | null,
    notification: NewNotification,
    exceptEmployeeId?: string,
  ): Promise<void>;
  /** The login of one employee, if they have an active one. */
  notifyEmployee(
    employeeId: string,
    notification: NewNotification,
  ): Promise<void>;
}

/** One bulk alert for many people. A failure is logged, never thrown. */
export interface GroupNotifier {
  /** Every login that matches; `email` also emails them. */
  notifyUsers(
    where: Prisma.UserWhereInput,
    notification: NewNotification,
    options?: { email?: boolean },
  ): Promise<void>;
  /** The logins of several employees, each with their own alert. */
  notifyEmployees(
    alerts: Array<NewNotification & { employeeId: string }>,
  ): Promise<void>;
}

// Emailed as well as shown in the app: requests waiting for a decision and
// their outcomes. Everything else stays in the app, so password reset codes
// keep room in the small daily email allowance.
const EMAILED_KINDS = [
  'leave.waiting',
  'leave.progress',
  'leave.approved',
  'leave.rejected',
  'leave.cancelled',
  'on_duty_',
  'attendance.correction.',
  'substitution.',
  'exam.duty.swap_',
  'work.submitted',
  'work.approved',
  'work.revision_requested',
  'onboarding_approval',
  'onboarding_decision',
  'department.acting_hod_',
  'appraisal.',
  'exit',
  'account_request',
];
// Requests that an Acting HOD may decide, so the alert reaches them too.
const ACTING_HOD_KINDS = [
  'leave.waiting',
  'on_duty_applied',
  'attendance.correction.requested',
];
const isEmailed = (kind: string) =>
  EMAILED_KINDS.some((prefix) => kind.startsWith(prefix));

export interface NotificationPrefs {
  emailAlerts: boolean;
  inAppNotifications: boolean;
}

/**
 * Larger groups go out in batches: one by one, a college-wide urgent circular
 * would outlast the server's 30 seconds.
 */
const ONE_BY_ONE_LIMIT = 10;

type Alert = NewNotification & { userId: string };

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : error;

export function createNotificationService(
  repo: NotificationRepository,
  emailService?: EmailService,
  getPrefs?: () => Promise<NotificationPrefs>,
  // Keeps the emails alive after the response (waitUntil on Vercel).
  defer: (work: Promise<unknown>) => void = (work) => void work,
) {
  async function sendEmails(alerts: Alert[], service: EmailService) {
    try {
      const users = await repo.emailsOfUsers(alerts.map((a) => a.userId));
      const emailOf = new Map(users.map((user) => [user.id, user.email]));
      if (alerts.length > ONE_BY_ONE_LIMIT) {
        await service.sendNotifications(
          alerts.flatMap(({ userId, title, body, link }) => {
            const to = emailOf.get(userId);
            return to ? [{ to, title, body, link }] : [];
          }),
        );
        return;
      }
      for (const { userId, title, body, link } of alerts) {
        const email = emailOf.get(userId);
        if (!email) continue;
        await service
          .sendNotification(email, title, body, link)
          .catch((error: unknown) =>
            console.warn('An alert email was not sent.', messageOf(error)),
          );
      }
    } catch (error) {
      console.warn('Alert emails were not sent.', messageOf(error));
    }
  }

  async function sendEach(alerts: Alert[], isEmailWanted: boolean) {
    if (alerts.length === 0) return;

    let prefs: NotificationPrefs = {
      emailAlerts: true,
      inAppNotifications: true,
    };
    if (getPrefs) {
      try {
        prefs = await getPrefs();
      } catch {
        // Default to enabled when settings storage is unavailable in unit fakes.
      }
    }

    // Emails do not wait on the in-app save, so one failing keeps the other.
    if (isEmailWanted && prefs.emailAlerts && emailService?.isConfigured())
      defer(sendEmails(alerts, emailService));
    if (prefs.inAppNotifications) await repo.createEach(alerts);
  }

  const send = (
    userIds: string[],
    notification: NewNotification,
    isEmailWanted = isEmailed(notification.kind),
  ) =>
    sendEach(
      [...new Set(userIds)].map((userId) => ({ userId, ...notification })),
      isEmailWanted,
    );

  // A failed notification must never undo the leave decision or
  // assignment that caused it; it is logged instead.
  const safely =
    <A extends unknown[]>(run: (...args: A) => Promise<void>) =>
    async (...args: A) => {
      try {
        await run(...args);
      } catch (error) {
        console.error(
          'Notification could not be recorded; the business operation remains saved.',
          messageOf(error),
        );
      }
    };

  const notifier: Notifier & GroupNotifier = {
    notifyRole: safely(
      async (role, departmentId, notification, exceptEmployeeId) => {
        const users =
          role === 'HOD' &&
          departmentId !== null &&
          ACTING_HOD_KINDS.includes(notification.kind)
            ? await repo.hodReviewers(departmentId)
            : await repo.usersWithRole(
                role,
                role === 'HOD' ? departmentId : null,
              );
        await send(
          users
            .filter((user) => user.employeeId !== exceptEmployeeId)
            .map((user) => user.id),
          notification,
        );
      },
    ),
    notifyEmployee: safely(async (employeeId, notification) => {
      const userId = await repo.userOfEmployee(employeeId);
      if (userId) await send([userId], notification);
    }),
    notifyUsers: safely(async (where, notification, options) => {
      await send(
        await repo.userIdsWhere(where),
        notification,
        options?.email ?? isEmailed(notification.kind),
      );
    }),
    notifyEmployees: safely(async (alerts) => {
      if (alerts.length === 0) return;
      const users = await repo.usersOfEmployees(
        alerts.map(({ employeeId }) => employeeId),
      );
      const userOf = new Map(users.map((user) => [user.employeeId, user.id]));
      await sendEach(
        alerts.flatMap(({ employeeId, ...alert }) => {
          const userId = userOf.get(employeeId);
          return userId ? [{ userId, ...alert }] : [];
        }),
        alerts.some(({ kind }) => isEmailed(kind)),
      );
    }),
  };

  return {
    notifier,

    async sendDirect(userId: string, notification: NewNotification) {
      await send([userId], notification);
    },

    async list(access: Access, query: ListQuery) {
      const rows = await repo.list(access.userId, query.after, query.limit + 1);
      return {
        data: rows.slice(0, query.limit),
        hasMore: rows.length > query.limit,
      };
    },

    async find(access: Access, id: string) {
      const row = await repo.find(access.userId, id);
      if (!row)
        throw new HttpError(404, 'NOT_FOUND', 'Notification not found.');
      return row;
    },
    unread(access: Access) {
      return repo.unread(access.userId);
    },

    async markRead(access: Access, id: string) {
      if (!(await repo.exists(access.userId, id))) {
        throw new HttpError(404, 'NOT_FOUND', 'Notification not found.');
      }
      await repo.markRead(access.userId, id);
    },

    async markAllRead(access: Access) {
      await repo.markAllRead(access.userId);
    },

    /** HR, Principal or Super Admin to everyone or a department; HOD to theirs. */
    async announce(access: Access, input: AnnouncementInput, ip?: string) {
      const departmentId =
        access.scope === 'all' ? input.departmentId : access.departmentId;
      if (access.scope !== 'all') {
        if (departmentId === null || departmentId === undefined) {
          throw new HttpError(
            403,
            'FORBIDDEN',
            'Your login is not linked to a department.',
          );
        }
        if (input.departmentId && input.departmentId !== departmentId) {
          throw new HttpError(
            403,
            'FORBIDDEN',
            'You can only send announcements to your own department.',
          );
        }
      }
      const department = departmentId
        ? await repo.findDepartment(departmentId)
        : null;
      if (departmentId && !department) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Choose a valid department.',
        );
      }
      const recipients = (
        await repo.activeUsers(departmentId ?? undefined)
      ).filter((userId) => userId !== access.userId);
      await send(recipients, {
        kind: 'announcement',
        title: input.title,
        body: input.body,
      });
      await repo.audit({
        actorUserId: access.userId,
        action: 'announcement.send',
        resourceId: randomUUID(),
        after: {
          title: input.title,
          body: input.body,
          department: department?.name ?? 'Everyone',
          recipients: recipients.length,
        },
        ip,
      });
      return { recipients: recipients.length };
    },
  };
}

export type NotificationService = ReturnType<typeof createNotificationService>;
