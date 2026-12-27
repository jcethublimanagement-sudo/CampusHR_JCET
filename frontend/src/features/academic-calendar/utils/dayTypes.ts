import type { CalendarDay, CalendarDayType } from '../api/academicCalendar';

export const DAY_TYPE_CONFIG: Record<
  CalendarDayType,
  {
    label: string;
    badgeClass: string;
    borderClass: string;
    bgClass: string;
    textClass: string;
  }
> = {
  WORKING_DAY: {
    label: 'Working Day',
    badgeClass: 'bg-muted text-foreground border-border',
    borderClass: 'border-border',
    bgClass: 'bg-muted/60',
    textClass: 'text-foreground',
  },
  WEEKLY_OFF: {
    label: 'Weekly Off',
    badgeClass: 'bg-muted text-muted-foreground border-border',
    borderClass: 'border-border',
    bgClass: 'bg-muted/60',
    textClass: 'text-muted-foreground',
  },
  PUBLIC_HOLIDAY: {
    label: 'Public Holiday',
    badgeClass: 'bg-negative-surface text-negative-ink border-negative-ink/25',
    borderClass: 'border-negative-ink/25',
    bgClass: 'bg-negative-surface/70',
    textClass: 'text-negative-ink',
  },
  RESTRICTED_HOLIDAY: {
    label: 'Restricted Holiday',
    badgeClass: 'bg-warning-surface text-warning-ink border-warning-ink/25',
    borderClass: 'border-warning-ink/25',
    bgClass: 'bg-warning-surface/70',
    textClass: 'text-warning-ink',
  },
  VACATION: {
    label: 'Vacation',
    badgeClass: 'bg-interactive-surface text-interactive border-interactive/25',
    borderClass: 'border-interactive/25',
    bgClass: 'bg-interactive-surface/70',
    textClass: 'text-interactive',
  },
  EXAMINATION: {
    label: 'Examination',
    badgeClass: 'bg-interactive-surface text-interactive border-interactive/25',
    borderClass: 'border-interactive/25',
    bgClass: 'bg-interactive-surface/70',
    textClass: 'text-interactive',
  },
  INSTITUTIONAL_EVENT: {
    label: 'Institutional Event',
    badgeClass: 'bg-positive-surface text-positive-ink border-positive-ink/25',
    borderClass: 'border-positive-ink/25',
    bgClass: 'bg-positive-surface/70',
    textClass: 'text-positive-ink',
  },
  ACADEMIC_EVENT: {
    label: 'Academic Event',
    badgeClass: 'bg-interactive-surface text-interactive border-interactive/25',
    borderClass: 'border-interactive/25',
    bgClass: 'bg-interactive-surface/70',
    textClass: 'text-interactive',
  },
  SPECIAL_WORKING_DAY: {
    label: 'Special Working Day',
    badgeClass: 'bg-positive-surface text-positive-ink border-positive-ink/25',
    borderClass: 'border-positive-ink/25',
    bgClass: 'bg-positive-surface/70',
    textClass: 'text-positive-ink',
  },
};

/** Whether a new entry of this type is a working day unless HR says otherwise. */
export const worksByDefault = (dayType: CalendarDayType) =>
  !['PUBLIC_HOLIDAY', 'WEEKLY_OFF', 'VACATION'].includes(dayType);

/** Types that decide it themselves, so there is nothing to choose. */
export const hasFixedWorkingStatus = (dayType: CalendarDayType) =>
  [
    'PUBLIC_HOLIDAY',
    'WEEKLY_OFF',
    'SPECIAL_WORKING_DAY',
    'RESTRICTED_HOLIDAY',
  ].includes(dayType);

/** Vacations are for teaching staff unless HR says otherwise. */
export const audienceByDefault = (dayType: CalendarDayType) =>
  dayType === 'VACATION' ? 'TEACHING' : 'ALL';

export const AUDIENCE_LABEL: Record<string, string> = {
  ALL: 'Everyone',
  TEACHING: 'Teaching',
  NON_TEACHING: 'Non-teaching',
};

/** Who an entry is for, e.g. "Teaching, CSE". */
export function appliesTo(day: CalendarDay) {
  const audience = AUDIENCE_LABEL[day.appliesToEmployeeType ?? 'ALL'];
  return [audience, day.department?.code].filter(Boolean).join(', ');
}

// Holidays decide over the vacation or exams around them, as on the server.
const RANK: CalendarDayType[] = [
  'PUBLIC_HOLIDAY',
  'SPECIAL_WORKING_DAY',
  'WEEKLY_OFF',
  'INSTITUTIONAL_EVENT',
  'WORKING_DAY',
  'VACATION',
  'EXAMINATION',
  'ACADEMIC_EVENT',
  'RESTRICTED_HOLIDAY',
];

/** Entries by date, the deciding one first. */
export function groupByDate(days: CalendarDay[]) {
  const map = new Map<string, CalendarDay[]>();
  for (const day of [...days].sort(
    (a, b) => RANK.indexOf(a.dayType) - RANK.indexOf(b.dayType),
  )) {
    const date = day.date.slice(0, 10);
    map.set(date, [...(map.get(date) ?? []), day]);
  }
  return map;
}
