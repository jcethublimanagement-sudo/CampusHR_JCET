import { campusDayFromNow } from '@/lib/campusDate';
import type { LeaveRequest } from '../api/leave';

export const THIS_YEAR = String(new Date().getFullYear());
export const NEXT_YEAR = String(Number(THIS_YEAR) + 1);

/** Leave that JCET has to approve first, as the server also checks. */
export const needsApprovedPolicy = (code: string) =>
  ['COMP_OFF', 'MATERNITY', 'PATERNITY'].includes(code);

/** Maternity and paternity leave, whose details stay private. */
export const isParentalLeave = (code: string) =>
  code === 'MATERNITY' || code === 'PATERNITY';

export const countsCalendarDays = (unit: unknown) => unit === 'CALENDAR_DAYS';

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
export const formatLeaveDate = (iso: string) =>
  dateFormat.format(new Date(`${iso}T00:00:00Z`));

const weekdayFormat = new Intl.DateTimeFormat('en-IN', {
  weekday: 'long',
  timeZone: 'UTC',
});
export const weekdayOf = (iso: string) =>
  weekdayFormat.format(new Date(`${iso}T00:00:00Z`));

/** "12 Oct 2026", "12 Oct 2026 – 14 Oct 2026" or "12 Oct 2026 (first half)". */
export function leaveDates(
  request: Pick<LeaveRequest, 'startDate' | 'endDate' | 'halfDay'>,
) {
  const start = formatLeaveDate(request.startDate);
  if (request.halfDay) {
    return `${start} (${request.halfDay === 'FIRST' ? 'first' : 'second'} half)`;
  }
  return request.startDate === request.endDate
    ? start
    : `${start} – ${formatLeaveDate(request.endDate)}`;
}

export const formatDays = (days: number) =>
  `${days} ${days === 1 ? 'day' : 'days'}`;

/** Format annual entitlement: fixed number or "As per policy" (never "Unlimited"). */
export function formatEntitlement(quota: number | null | undefined): string {
  if (quota === null || quota === undefined) return 'As per policy';
  return `${quota} ${quota === 1 ? 'day' : 'days'}`;
}

/** Format remaining balance: returns "As per policy" for unmetered/rule-based categories. */
export function formatRemaining(
  remaining: number | null | undefined,
  entitled: number | null | undefined,
): string {
  if (
    remaining === null ||
    remaining === undefined ||
    entitled === null ||
    entitled === undefined
  ) {
    return 'As per policy';
  }
  return `${remaining} remaining`;
}

/** Official Duty options for On Official Duty (OOD). */
export const OOD_DUTY_TYPES = [
  'VTU Academic Work',
  'University Examination Work',
  'Official Academic Meeting',
  'Institutional Representation',
  'Academic Committee Duty',
  'Official Conference / Workshop',
  'Official Institutional Visit',
] as const;

/** Examination duty options for Official Duty / Examination Duty (ODE). */
export const ODE_DUTY_TYPES = [
  'VTU Examination Invigilation',
  'Central Valuation / Evaluation',
  'Flying Squad / Special Squad',
  'External Lab Examiner',
  'Deputy Chief Superintendent',
] as const;

/**
 * JCET Leave Color Badges & Tokens:
 * CL: Blue / Indigo
 * EL: Violet
 * SPL_ML: Rose / Coral
 * OOD: Green / Teal
 * ODE: Cyan / Teal
 * RH: Amber
 * VL: Sky / Cyan
 * COMP_OFF: Orange
 * MATERNITY: Pink
 * PATERNITY: Indigo
 */
export const LEAVE_TYPE_THEMES: Record<
  string,
  {
    bg: string;
    text: string;
    border: string;
    badgeVariant: 'default' | 'secondary' | 'outline' | 'destructive';
    dotColor: string;
  }
> = {
  CL: {
    bg: 'bg-blue-50 dark:bg-blue-950/40',
    text: 'text-blue-700 dark:text-blue-300',
    border: 'border-blue-200 dark:border-blue-800',
    badgeVariant: 'outline',
    dotColor: '#2563eb',
  },
  EL: {
    bg: 'bg-purple-50 dark:bg-purple-950/40',
    text: 'text-purple-700 dark:text-purple-300',
    border: 'border-purple-200 dark:border-purple-800',
    badgeVariant: 'outline',
    dotColor: '#7c3aed',
  },
  SPL_ML: {
    bg: 'bg-rose-50 dark:bg-rose-950/40',
    text: 'text-rose-700 dark:text-rose-300',
    border: 'border-rose-200 dark:border-rose-800',
    badgeVariant: 'outline',
    dotColor: '#e11d48',
  },
  OOD: {
    bg: 'bg-emerald-50 dark:bg-emerald-950/40',
    text: 'text-emerald-700 dark:text-emerald-300',
    border: 'border-emerald-200 dark:border-emerald-800',
    badgeVariant: 'outline',
    dotColor: '#059669',
  },
  ODE: {
    bg: 'bg-cyan-50 dark:bg-cyan-950/40',
    text: 'text-cyan-700 dark:text-cyan-300',
    border: 'border-cyan-200 dark:border-cyan-800',
    badgeVariant: 'outline',
    dotColor: '#0891b2',
  },
  RH: {
    bg: 'bg-amber-50 dark:bg-amber-950/40',
    text: 'text-amber-700 dark:text-amber-300',
    border: 'border-amber-200 dark:border-amber-800',
    badgeVariant: 'outline',
    dotColor: '#d97706',
  },
  VL: {
    bg: 'bg-sky-50 dark:bg-sky-950/40',
    text: 'text-sky-700 dark:text-sky-300',
    border: 'border-sky-200 dark:border-sky-800',
    badgeVariant: 'outline',
    dotColor: '#0284c7',
  },
  COMP_OFF: {
    bg: 'bg-orange-50 dark:bg-orange-950/40',
    text: 'text-orange-700 dark:text-orange-300',
    border: 'border-orange-200 dark:border-orange-800',
    badgeVariant: 'outline',
    dotColor: '#ea580c',
  },
  MATERNITY: {
    bg: 'bg-pink-50 dark:bg-pink-950/40',
    text: 'text-pink-700 dark:text-pink-300',
    border: 'border-pink-200 dark:border-pink-800',
    badgeVariant: 'outline',
    dotColor: '#db2777',
  },
  PATERNITY: {
    bg: 'bg-indigo-50 dark:bg-indigo-950/40',
    text: 'text-indigo-700 dark:text-indigo-300',
    border: 'border-indigo-200 dark:border-indigo-800',
    badgeVariant: 'outline',
    dotColor: '#4f46e5',
  },
};

export function getLeaveTheme(code: string) {
  return (
    LEAVE_TYPE_THEMES[code] ?? {
      bg: 'bg-muted/50',
      text: 'text-foreground',
      border: 'border-border',
      badgeVariant: 'outline',
      dotColor: '#64748b',
    }
  );
}

/** Attendance status mapped to each leave category. */
export const LEAVE_ATTENDANCE_STATUS: Record<string, string> = {
  CL: 'Leave',
  EL: 'Leave',
  SPL_ML: 'Medical / Special Leave',
  OOD: 'Official Duty',
  ODE: 'Official / Examination Duty',
  RH: 'Restricted Holiday',
  VL: 'Vacation Leave',
  COMP_OFF: 'Leave',
  MATERNITY: 'Leave',
  PATERNITY: 'Leave',
};

/** Every date in the range, for leave counted in calendar days. */
export function countCalendarDays(start: string, end: string) {
  if (!start || !end || end < start) return 0;
  return (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
}

export const thisMonth = () => campusDayFromNow().slice(0, 7);

/** YYYY-MM moved by `delta` months. */
export function shiftMonth(month: string, delta: number) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}
