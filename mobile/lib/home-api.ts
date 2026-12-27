import { z } from 'zod';
import { apiFetch, type AuthUser } from './session';
import {
  actsAsHod,
  canAccessApprovals,
  canDecideAccountRequests,
  canDecideRequests,
  canSeePersonalAttendanceAndLeaveTabs,
  canSeeTimetableTab,
  isNonTeachingStaff,
} from './roles';
import {
  getPeriods,
  getTimetableEntries,
  type DayOfWeek,
} from './timetable-api';

export function canReadHome(user: AuthUser | null, permission: string) {
  return !!user?.permissions.some(
    (grant) =>
      grant === permission ||
      ['own', 'department', 'all'].some(
        (scope) => grant === `${permission}.${scope}`,
      ),
  );
}
export function homeUnavailable(
  user: AuthUser | null,
  token: string | null,
  permission: string,
) {
  if (!user || !token) return 'Sign in to view your summary.';
  if (token.startsWith('demo-'))
    return 'Sign in with a real account to view this summary.';
  if (permission !== 'notification.read' && !user.employeeId)
    return 'This login has no staff record, so it has no personal details to show.';
  if (!canReadHome(user, permission))
    return 'This summary is not available for your account.';
  return null;
}
function requireHome(
  user: AuthUser | null,
  token: string | null,
  permission: string,
) {
  const reason = homeUnavailable(user, token, permission);
  if (reason) throw new Error(reason);
  return user!;
}
const timestamp = z.iso.datetime({ offset: true });
export const attendanceSchema = z.object({
  employeeId: z.uuid(),
  date: timestamp,
  checkIn: timestamp.nullable(),
  checkOut: timestamp.nullable(),
  status: z.enum([
    'PRESENT',
    'ABSENT',
    'HALF_DAY',
    'ON_LEAVE',
    'LATE',
    'ON_DUTY',
    // Worked out for today by the attendance list; never a stored record.
    'NOT_PUNCHED',
  ]),
});
const balanceSchema = z.object({
  leaveType: z.object({
    id: z.number().int(),
    code: z.string(),
    name: z.string(),
  }),
  active: z.boolean(),
  year: z.number().int(),
  remaining: z.number().nullable(),
  pending: z.number().nonnegative(),
});
const workloadSchema = z.object({
  faculty: z.object({ id: z.uuid() }),
  totalHours: z.number().nonnegative(),
  minHours: z.number().nonnegative().nullable(),
  maxHours: z.number().nonnegative().nullable(),
  status: z.enum(['UNDERLOADED', 'NORMAL', 'OVERLOADED']).nullable(),
});
export const notificationSchema = z.object({
  kind: z.string().min(1),
  id: z.uuid(),
  title: z.string(),
  body: z.string(),
  link: z.string().nullable(),
  readAt: timestamp.nullable(),
  createdAt: timestamp,
});
export async function getHomeAttendance(
  user: AuthUser | null,
  token: string | null,
  date: string,
) {
  const own = requireHome(user, token, 'attendance.read');
  const response = await apiFetch('/attendance/today?workedOut=true');
  const { data } = z
    .object({ data: attendanceSchema.nullable() })
    .parse(await response.json());
  if (data && data.employeeId !== own.employeeId)
    throw new Error('Attendance does not belong to your employee record.');
  if (data && data.date.slice(0, 10) !== date)
    throw new Error(
      'Attendance returned a different date. Refresh later or check attendance on the web.',
    );
  return data;
}
export async function getHomeBalances(
  user: AuthUser | null,
  token: string | null,
  year: number,
) {
  const own = requireHome(user, token, 'leave.read');
  const response = await apiFetch(
    `/leave/balances?${new URLSearchParams({ employeeId: own.employeeId!, year: String(year) })}`,
  );
  const { data } = z
    .object({ data: z.array(balanceSchema) })
    .parse(await response.json());
  if (data.some((row) => row.year !== year))
    throw new Error('Leave balances are for a different year.');
  return data.filter((row) => row.active);
}
export async function getHomeWorkload(
  user: AuthUser | null,
  token: string | null,
) {
  const own = requireHome(user, token, 'workload.read');
  const response = await apiFetch(
    `/workload/faculty/${encodeURIComponent(own.employeeId!)}`,
  );
  const { data } = z
    .object({ data: workloadSchema })
    .parse(await response.json());
  if (data.faculty.id !== own.employeeId)
    throw new Error('Workload does not belong to your employee record.');
  return data;
}
export async function getHomeNotifications(
  user: AuthUser | null,
  token: string | null,
) {
  requireHome(user, token, 'notification.read');
  const response = await apiFetch('/notifications?limit=3');
  return z
    .object({ data: z.array(notificationSchema).max(3), hasMore: z.boolean() })
    .parse(await response.json()).data;
}
export async function getHomeUnread(
  user: AuthUser | null,
  token: string | null,
) {
  requireHome(user, token, 'notification.read');
  const response = await apiFetch('/notifications/unread-count');
  return z
    .object({ data: z.object({ count: z.number().int().nonnegative() }) })
    .parse(await response.json()).data.count;
}
export async function getHomeSchedule(
  user: AuthUser | null,
  token: string | null,
  day: DayOfWeek | null,
) {
  requireHome(user, token, 'timetable.read');
  if (!day) return { periods: [], entries: [] };
  const [periods, entries] = await Promise.all([
    getPeriods(token),
    getTimetableEntries(token, { day, facultyId: user!.employeeId! }),
  ]);
  if (entries.some((entry) => entry.faculty.id !== user!.employeeId))
    throw new Error('Schedule does not belong to your employee record.');
  if (
    entries.some(
      (entry) =>
        !periods.some((period) => period.number === entry.startPeriod) ||
        !periods.some((period) => period.number === entry.endPeriod),
    )
  )
    throw new Error('Period timings are missing. Refresh your schedule.');
  return { periods, entries };
}

export type NotificationRoute =
  | '/(tabs)'
  | '/(tabs)/approvals'
  | '/(tabs)/approvals?category=ATTENDANCE'
  | '/(tabs)/leave'
  | '/(tabs)/timetable'
  | '/(tabs)/attendance'
  | '/(tabs)/profile'
  | '/notifications'
  | '/on-duty'
  | `/on-duty?request=${string}`
  | '/exam-duty'
  | '/work-assignments'
  | `/work-assignments?assignment=${string}`
  | '/leave/coverage'
  | `/leave/${string}`
  | '/calendar'
  | '/circulars'
  | '/helpdesk'
  | '/class-swaps'
  | '/account-requests';

export const UUID_PARAM_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Only protected native destinations; validate query parameters and never open arbitrary URLs.
export function homeNotificationRoute(
  link: string | null,
  user: AuthUser | null,
): NotificationRoute | null {
  if (!user || !link || link.includes('#') || link.startsWith('//'))
    return null;
  const [rawPath, rawQuery = ''] = link.split('?');
  const path = rawPath?.trim();
  if (!path || !path.startsWith('/')) return null;

  const params = new URLSearchParams(rawQuery);

  if (path === '/notifications') {
    return canReadHome(user, 'notification.read') ? '/notifications' : null;
  }
  if (path === '/employees' && params.get('requests') === 'open') {
    return canDecideAccountRequests(user) ? '/account-requests' : null;
  }
  if (path === '/dashboard') {
    return '/(tabs)';
  }
  if (path === '/substitution') {
    if (
      params.get('view') === 'swaps' &&
      canReadHome(user, 'substitution.read')
    )
      return '/class-swaps';
    if (canReadHome(user, 'substitution.assign') && canAccessApprovals(user)) {
      return '/leave/coverage';
    }
    if (
      user.employeeId &&
      canSeeTimetableTab(user) &&
      canReadHome(user, 'substitution.read') &&
      canReadHome(user, 'timetable.read')
    ) {
      return '/(tabs)/timetable';
    }
    return null;
  }
  if (path === '/leave') {
    const requestId = params.get('request');
    if (
      requestId &&
      UUID_PARAM_RE.test(requestId) &&
      canReadHome(user, 'leave.read')
    ) {
      return `/leave/${requestId}`;
    }
    if (
      params.get('tab') !== 'mine' &&
      canDecideRequests(user) &&
      canReadHome(user, 'leave.approve')
    ) {
      return '/(tabs)/approvals';
    }
    if (user.employeeId && canReadHome(user, 'leave.read')) {
      return '/(tabs)/leave';
    }
    return null;
  }
  if (path === '/attendance') {
    if (
      // An Acting HOD also has attendance of their own to open.
      (canAccessApprovals(user) ||
        (actsAsHod(user) && params.get('view') === 'corrections')) &&
      canReadHome(user, 'attendance_correction.approve')
    ) {
      return '/(tabs)/approvals?category=ATTENDANCE';
    }
    if (
      user.employeeId &&
      canSeePersonalAttendanceAndLeaveTabs(user) &&
      canReadHome(user, 'attendance.read')
    ) {
      return '/(tabs)/attendance';
    }
    return null;
  }
  if (path === '/on-duty') {
    if (
      !canReadHome(user, 'on_duty.read') &&
      !canReadHome(user, 'on_duty.approve')
    )
      return null;
    const requestId = params.get('request');
    return requestId && UUID_PARAM_RE.test(requestId)
      ? `/on-duty?request=${requestId}`
      : '/on-duty';
  }
  if (path === '/exam-duty') {
    if (isNonTeachingStaff(user)) return null;
    return canReadHome(user, 'exam_duty.read') ? '/exam-duty' : null;
  }
  if (path === '/work-assignments') {
    if (
      !canReadHome(user, 'work_assignment.read') &&
      !canReadHome(user, 'work_assignment.assign')
    )
      return null;
    const assignmentId = params.get('assignment');
    return assignmentId && UUID_PARAM_RE.test(assignmentId)
      ? `/work-assignments?assignment=${assignmentId}`
      : '/work-assignments';
  }
  if (path === '/timetable') {
    return user.employeeId &&
      canSeeTimetableTab(user) &&
      canReadHome(user, 'timetable.read')
      ? '/(tabs)/timetable'
      : null;
  }
  if (path === '/academic-calendar' || path === '/calendar') {
    return canReadHome(user, 'academic_calendar.read') ? '/calendar' : null;
  }
  if (path === '/circulars') {
    return canReadHome(user, 'circular.read') ? '/circulars' : null;
  }
  if (path === '/helpdesk') {
    return canReadHome(user, 'helpdesk.create') ? '/helpdesk' : null;
  }
  return null;
}

export function campusClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (name: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === name)!.value;
  const weekday = part('weekday').toUpperCase();
  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    year: Number(part('year')),
    day: weekday === 'SUN' ? null : (weekday as DayOfWeek),
    minutes: Number(part('hour')) * 60 + Number(part('minute')),
  };
}
