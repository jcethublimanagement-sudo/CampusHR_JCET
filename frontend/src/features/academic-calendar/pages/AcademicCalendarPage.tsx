import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Filter,
  Grid,
  Layers,
  List,
  Plus,
  Settings2,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { Button } from '@/components/ui/button';
import { useCan } from '@/features/auth/hooks/useCan';
import { usePendingAction } from '@/lib/usePendingAction';
import {
  type AcademicYear,
  type CalendarDay,
  type RestrictedHoliday,
  type Semester,
  deleteAcademicYear,
  deleteSemester,
  fetchAcademicYears,
  fetchCalendarOverview,
  fetchMonthDays,
  fetchRestrictedHolidays,
  fetchSemesters,
  fetchWeeklyPatterns,
  setCurrentAcademicYear,
  setCurrentSemester,
  updateWeeklyPatterns,
} from '../api/academicCalendar';
import { CalendarDayDialog } from '../components/CalendarDayDialog';
import {
  CalendarEntryDialog,
  CalendarRangeDialog,
} from '../components/CalendarEntryDialogs';
import {
  HolidayListDialog,
  RestrictedHolidayDialog,
} from '../components/HolidayDialogs';
import { AcademicYearDialog, SemesterDialog } from '../components/YearDialogs';
import {
  appliesTo,
  AUDIENCE_LABEL,
  DAY_TYPE_CONFIG,
  groupByDate,
} from '../utils/dayTypes';

type OpenDialog =
  | { kind: 'entry'; day?: CalendarDay }
  | { kind: 'range' }
  | { kind: 'holidays' }
  | { kind: 'day'; day: CalendarDay }
  | { kind: 'year'; year?: AcademicYear }
  | { kind: 'semester'; semester?: Semester }
  | { kind: 'restricted'; holiday?: RestrictedHoliday };

export default function AcademicCalendarPage() {
  const queryClient = useQueryClient();
  const { pending: actionPending, run: runAction } = usePendingAction();
  const can = useCan();
  const canManage = can('academic_calendar.manage');

  const [activeTab, setActiveTab] = useState<
    'calendar' | 'list' | 'holidays' | 'academic_years' | 'weekly_pattern'
  >('calendar');
  const [actionError, setError] = useState<string | null>(null);

  // Month navigation for Calendar View
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [typeFilter, setTypeFilter] = useState<string>('ALL');

  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const closeDialog = () => setDialog(null);

  const calendarQuery = useQuery({
    queryKey: ['academic-calendar', 'workspace'],
    queryFn: async () => {
      const [
        overview,
        academicYears,
        semesters,
        restrictedHolidays,
        weeklyPatterns,
      ] = await Promise.all([
        fetchCalendarOverview(),
        fetchAcademicYears(),
        fetchSemesters(),
        fetchRestrictedHolidays(),
        fetchWeeklyPatterns(),
      ]);
      return {
        overview,
        academicYears,
        semesters,
        restrictedHolidays,
        weeklyPatterns,
      };
    },
  });
  const {
    overview,
    academicYears = [],
    semesters = [],
    restrictedHolidays = [],
    weeklyPatterns = [],
  } = calendarQuery.data ?? {};
  const loading = calendarQuery.isPending;
  const calendarError = calendarQuery.isError;
  const loadData = calendarQuery.refetch;

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  const monthQuery = useQuery({
    queryKey: ['academic-calendar', 'month', monthKey],
    queryFn: () => fetchMonthDays(monthKey),
  });
  const calendarDays = monthQuery.data;
  const firstDayOfMonth = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const prevMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1));
  };

  const nextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1));
  };

  const goToToday = () => {
    setCurrentDate(new Date());
  };

  const dayMap = useMemo(() => groupByDate(calendarDays ?? []), [calendarDays]);

  // Leave uses the same dates, so its queries go stale too.
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['academic-calendar'] }),
      queryClient.invalidateQueries({ queryKey: ['leave'] }),
    ]);

  /** Runs a change made straight from the page, without a form. */
  const change = (action: () => Promise<unknown>) =>
    runAction(async () => {
      setError(null);
      try {
        await action();
        await refresh();
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : 'Could not save. Try again.',
        );
      }
    });

  const handleToggleWeeklyPattern = (dayOfWeek: number) =>
    change(() =>
      updateWeeklyPatterns(
        weeklyPatterns.map((pattern) =>
          pattern.dayOfWeek === dayOfWeek
            ? { ...pattern, isWorkingDay: !pattern.isWorkingDay }
            : pattern,
        ),
      ),
    );

  const monthNames = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  return (
    <PageTransition>
      <div className="min-w-0 space-y-6">
        <PageHeader
          title="Academic Calendar"
          description="Manage academic years, semesters, holidays, and institutional working days."
          action={
            canManage ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => setDialog({ kind: 'entry' })}>
                  <Plus className="size-4" />
                  Add Event / Holiday
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setDialog({ kind: 'range' })}
                >
                  <CalendarRange className="size-4" />
                  Date-Range Entry
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setDialog({ kind: 'holidays' })}
                >
                  <List className="size-4" />
                  Add Many Holidays
                </Button>
              </div>
            ) : undefined
          }
        />

        {loading && (
          <p role="status" className="sr-only">
            Loading calendar overview…
          </p>
        )}
        {calendarError && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert">Could not refresh the calendar overview.</p>
            <button
              type="button"
              className="min-h-11 underline"
              onClick={() => void loadData()}
            >
              Retry overview
            </button>
          </div>
        )}
        {actionError && (
          <p role="alert" className="text-sm">
            {actionError}
          </p>
        )}

        {/* Tabs */}
        <div className="border-b border-border">
          <nav className="flex gap-x-6 overflow-x-auto whitespace-nowrap md:flex-wrap">
            <button
              onClick={() => setActiveTab('calendar')}
              className={`py-3 text-sm font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
                activeTab === 'calendar'
                  ? 'border-interactive text-interactive'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Grid className="w-4 h-4" />
              Calendar View
            </button>
            <button
              onClick={() => setActiveTab('list')}
              className={`py-3 text-sm font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
                activeTab === 'list'
                  ? 'border-interactive text-interactive'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <List className="w-4 h-4" />
              List View
            </button>
            <button
              onClick={() => setActiveTab('holidays')}
              className={`py-3 text-sm font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
                activeTab === 'holidays'
                  ? 'border-interactive text-interactive'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              Holiday & RH Master
            </button>
            <button
              onClick={() => setActiveTab('academic_years')}
              className={`py-3 text-sm font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
                activeTab === 'academic_years'
                  ? 'border-interactive text-interactive'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Layers className="w-4 h-4" />
              Academic Years & Semesters
            </button>
            {canManage && (
              <button
                onClick={() => setActiveTab('weekly_pattern')}
                className={`py-3 text-sm font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
                  activeTab === 'weekly_pattern'
                    ? 'border-interactive text-interactive'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                <Settings2 className="w-4 h-4" />
                Weekly Working Rules
              </button>
            )}
          </nav>
        </div>

        {(activeTab === 'calendar' || activeTab === 'list') && (
          <>
            {monthQuery.isPending && (
              <p role="status" className="sr-only">
                Loading configured dates…
              </p>
            )}
            {monthQuery.isError && (
              <div className="flex flex-wrap items-center gap-2">
                <p role="alert">
                  {calendarDays
                    ? 'Showing previously loaded dates. Refresh failed.'
                    : 'Configured dates are unavailable.'}
                </p>
                <button
                  type="button"
                  className="min-h-11 underline"
                  onClick={() => void monthQuery.refetch()}
                >
                  Retry dates
                </button>
              </div>
            )}
          </>
        )}

        {/* TAB 1: CALENDAR VIEW */}
        {activeTab === 'calendar' && (
          <div className="space-y-4">
            {/* Controls & Filters */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-card p-3.5 rounded-xl border border-border">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={prevMonth}
                  className="grid size-11 place-items-center rounded-lg border border-border hover:bg-muted text-muted-foreground"
                  title="Previous Month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={goToToday}
                  className="min-h-11 px-3 text-xs font-medium border border-border rounded-lg hover:bg-muted text-foreground"
                >
                  Today
                </button>
                <button
                  onClick={nextMonth}
                  className="grid size-11 place-items-center rounded-lg border border-border hover:bg-muted text-muted-foreground"
                  title="Next Month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <h2 className="text-base font-semibold text-foreground ml-2">
                  {monthNames[month]} {year}
                </h2>
              </div>

              <label className="flex min-w-0 items-center gap-2">
                <Filter className="w-4 h-4 text-muted-foreground" />
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  aria-label="Filter events by day type"
                  className="min-h-11 min-w-0 text-xs border border-border rounded-lg px-2.5 bg-card text-foreground focus:outline-ring"
                >
                  <option value="ALL">All Event Types</option>
                  <option value="PUBLIC_HOLIDAY">Public Holidays</option>
                  <option value="RESTRICTED_HOLIDAY">
                    Restricted Holidays
                  </option>
                  <option value="VACATION">Vacations</option>
                  <option value="EXAMINATION">Examinations</option>
                  <option value="INSTITUTIONAL_EVENT">
                    Institutional Events
                  </option>
                  <option value="ACADEMIC_EVENT">Academic Events</option>
                  <option value="SPECIAL_WORKING_DAY">
                    Special Working Days
                  </option>
                  <option value="WORKING_DAY">Regular Working Days</option>
                </select>
              </label>
            </div>

            <ul
              aria-label="Configured dates this month"
              className="divide-y divide-border rounded-lg border bg-card md:hidden"
            >
              {monthQuery.isPending &&
                Array.from({ length: 3 }, (_, index) => (
                  <li key={index} aria-hidden="true" className="p-3">
                    <Skeleton className="h-8" />
                  </li>
                ))}
              {calendarDays
                ?.filter(
                  (day) => typeFilter === 'ALL' || day.dayType === typeFilter,
                )
                .map((day) => {
                  const date = day.date.slice(0, 10);
                  const label = DAY_TYPE_CONFIG[day.dayType].label;
                  return (
                    <li key={day.id}>
                      <button
                        type="button"
                        className="grid min-h-11 w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-3 py-2 text-left"
                        onClick={() => setDialog({ kind: 'day', day })}
                      >
                        <time
                          dateTime={date}
                          className="text-xs text-muted-foreground tabular-nums"
                        >
                          {date}
                        </time>
                        <span className="min-w-0 break-words text-sm font-medium">
                          {day.title || label}
                          {day.title && (
                            <span className="block text-xs font-normal text-muted-foreground">
                              {label}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              {calendarDays &&
                !calendarDays.some(
                  (day) => typeFilter === 'ALL' || day.dayType === typeFilter,
                ) && (
                  <li className="p-3 text-sm text-muted-foreground">
                    No configured dates match this filter.
                  </li>
                )}
            </ul>

            {/* Month Grid */}
            <div className="hidden min-w-0 bg-card rounded-xl border border-border md:block">
              {/* Weekday headers */}
              <div className="grid grid-cols-7 border-b border-border bg-muted/70 text-center py-2.5 text-xs font-semibold text-muted-foreground">
                <span className="text-negative-ink">Sun</span>
                <span>Mon</span>
                <span>Tue</span>
                <span>Wed</span>
                <span>Thu</span>
                <span>Fri</span>
                <span>Sat</span>
              </div>

              {/* Days grid */}
              <div className="grid grid-cols-7 auto-rows-fr divide-x divide-y divide-slate-200">
                {/* Empty padding cells for start of month */}
                {Array.from({ length: firstDayOfMonth }).map((_, i) => (
                  <div
                    key={`empty-${i}`}
                    className="min-h-[105px] bg-muted/30 p-2 text-muted-foreground select-none"
                  />
                ))}

                {/* Real month days */}
                {Array.from({ length: daysInMonth }).map((_, i) => {
                  const dayNum = i + 1;
                  const mStr = String(month + 1).padStart(2, '0');
                  const dStr = String(dayNum).padStart(2, '0');
                  const fullDateStr = `${year}-${mStr}-${dStr}`;
                  const entries = dayMap.get(fullDateStr) ?? [];
                  const entry =
                    entries.find((item) => item.dayType === typeFilter) ??
                    entries[0];
                  const isSunday = new Date(year, month, dayNum).getDay() === 0;

                  // Determine classification
                  const weekday = new Date(year, month, dayNum).getDay();
                  const pattern = weeklyPatterns.find(
                    (item) => item.dayOfWeek === weekday,
                  );
                  const displayType =
                    entry?.dayType ??
                    (pattern
                      ? pattern.isWorkingDay
                        ? 'WORKING_DAY'
                        : 'WEEKLY_OFF'
                      : undefined);

                  const config = DAY_TYPE_CONFIG[displayType ?? 'WORKING_DAY'];

                  // Filter check
                  const isFilteredOut =
                    typeFilter !== 'ALL' && displayType !== typeFilter;

                  return (
                    <div
                      key={fullDateStr}
                      className={`min-h-[105px] min-w-0 p-2 transition-colors relative flex flex-col justify-between ${
                        entry
                          ? `${config.bgClass} cursor-pointer hover:ring-1 hover:ring-indigo-400`
                          : 'bg-card hover:bg-muted/60'
                      } ${isFilteredOut ? 'opacity-30' : ''}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span
                          className={`text-xs font-semibold ${
                            isSunday ? 'text-negative-ink' : 'text-foreground'
                          }`}
                        >
                          {dayNum}
                        </span>
                        {entry && (
                          <span
                            className={`max-w-full break-words text-[10px] px-1 rounded font-medium border ${config.badgeClass}`}
                          >
                            {config.label}
                          </span>
                        )}
                      </div>

                      {entry && (
                        <button
                          type="button"
                          onClick={() => setDialog({ kind: 'day', day: entry })}
                          aria-label={`View ${entry.title || config.label} on ${fullDateStr}`}
                          className="absolute inset-0 z-10 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-ring"
                        />
                      )}
                      {/* Entry Title or Details */}
                      {entry ? (
                        <div className="mt-1">
                          <p
                            className={`text-xs font-medium truncate ${config.textClass}`}
                          >
                            {entry.title || config.label}
                          </p>
                          {entry.description && (
                            <p className="text-[10px] text-muted-foreground truncate">
                              {entry.description}
                            </p>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                            {entry.isWorkingDay ? (
                              <span className="text-positive-ink font-medium inline-flex items-center gap-0.5">
                                <CheckCircle2 className="w-2.5 h-2.5" /> Working
                              </span>
                            ) : (
                              <span className="text-negative-ink font-medium inline-flex items-center gap-0.5">
                                <XCircle className="w-2.5 h-2.5" /> Off
                              </span>
                            )}
                            {entries.length > 1 && (
                              <span className="text-foreground">
                                +{entries.length - 1} more
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="mt-auto text-[10px] text-muted-foreground">
                          {pattern
                            ? pattern.isWorkingDay
                              ? 'Working'
                              : 'Weekly Off'
                            : '—'}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: LIST VIEW */}
        {activeTab === 'list' && (
          <div className="bg-card rounded-xl border border-border overflow-hidden shadow-xs">
            <div className="p-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">
                Configured Calendar Dates{' '}
                {calendarDays && `(${calendarDays.length})`}
              </h3>
              <span className="text-xs text-muted-foreground">
                Filtered for {monthNames[month]} {year}
              </span>
            </div>

            <div className="overflow-x-auto">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-muted/75 border-b border-border text-muted-foreground font-semibold">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Title</th>
                      <th className="py-3 px-4">Working Status</th>
                      <th className="py-3 px-4">Applies to</th>
                      <th className="py-3 px-4">Source</th>
                      {canManage && (
                        <th className="py-3 px-4 text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {monthQuery.isPending ? (
                      <tr>
                        <td colSpan={7} className="p-4">
                          <LoadingRows label="Loading dates…" className="h-9" />
                        </td>
                      </tr>
                    ) : calendarDays?.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="py-8 text-center text-muted-foreground italic"
                        >
                          No custom calendar days created for this month.
                        </td>
                      </tr>
                    ) : (
                      calendarDays?.map((d) => {
                        const cfg =
                          DAY_TYPE_CONFIG[d.dayType] ||
                          DAY_TYPE_CONFIG.WORKING_DAY;
                        return (
                          <tr
                            key={d.id}
                            className="hover:bg-muted/70 transition-colors"
                          >
                            <td className="py-3 px-4 font-mono font-medium text-foreground">
                              {d.date.split('T')[0]}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded text-[11px] font-medium border ${cfg.badgeClass}`}
                              >
                                {cfg.label}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-medium text-foreground">
                              {d.title ?? '—'}
                            </td>
                            <td className="py-3 px-4">
                              {d.isWorkingDay ? (
                                <span className="inline-flex items-center gap-1 text-positive-ink font-medium">
                                  <CheckCircle2 className="w-3.5 h-3.5" />{' '}
                                  Working
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-negative-ink font-medium">
                                  <XCircle className="w-3.5 h-3.5" />{' '}
                                  Non-Working
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-muted-foreground">
                              {appliesTo(d)}
                            </td>
                            <td className="py-3 px-4 text-muted-foreground font-mono text-[10px]">
                              {d.source}
                            </td>
                            {canManage && (
                              <td className="py-3 px-4 text-right">
                                <Button
                                  variant="outline"
                                  aria-label={`Open ${d.title || cfg.label} on ${d.date.slice(0, 10)}`}
                                  onClick={() =>
                                    setDialog({ kind: 'day', day: d })
                                  }
                                >
                                  Edit or remove
                                </Button>
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: HOLIDAY & RH MASTER */}
        {activeTab === 'holidays' && (
          <div className="space-y-6">
            {/* Restricted Holiday Master */}
            <div className="bg-card rounded-xl border border-border overflow-hidden shadow-xs">
              <div className="p-4 border-b border-border flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Restricted Holidays (RH Master)
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Selectable annual restricted holidays for faculty and staff
                    leave allotment.
                  </p>
                </div>
                {canManage && (
                  <Button onClick={() => setDialog({ kind: 'restricted' })}>
                    <Plus /> Add Restricted Holiday
                  </Button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-muted/75 border-b border-border text-muted-foreground font-semibold">
                      <th className="py-3 px-4">Holiday Name</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Academic Year</th>
                      <th className="py-3 px-4">Applies to</th>
                      <th className="py-3 px-4">Status</th>
                      {canManage && (
                        <th className="py-3 px-4 text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {restrictedHolidays.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="py-6 text-center text-muted-foreground italic"
                        >
                          HR has not published the list yet.
                        </td>
                      </tr>
                    ) : (
                      restrictedHolidays.map((rh) => (
                        <tr key={rh.id} className="hover:bg-muted/70">
                          <td className="py-3 px-4 font-medium text-foreground">
                            {rh.name}
                          </td>
                          <td className="py-3 px-4 font-mono text-muted-foreground">
                            {rh.date.split('T')[0]}
                          </td>
                          <td className="py-3 px-4 text-muted-foreground">
                            {rh.annualYear}
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded text-[11px] bg-muted text-foreground">
                              {AUDIENCE_LABEL[
                                rh.eligibleEmployeeTypes || 'ALL'
                              ] ?? rh.eligibleEmployeeTypes}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            {rh.active ? (
                              <span className="inline-flex items-center gap-1 text-positive-ink font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Active
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-muted-foreground">
                                <XCircle className="w-3.5 h-3.5" /> Inactive
                              </span>
                            )}
                          </td>
                          {canManage && (
                            <td className="py-3 px-4 text-right">
                              <Button
                                variant="outline"
                                aria-label={`Edit ${rh.name}`}
                                onClick={() =>
                                  setDialog({ kind: 'restricted', holiday: rh })
                                }
                              >
                                Edit
                              </Button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: ACADEMIC YEARS & SEMESTERS */}
        {activeTab === 'academic_years' && (
          <div className="space-y-6">
            {/* Academic Years List */}
            <div className="bg-card rounded-xl border border-border overflow-hidden shadow-xs">
              <div className="p-4 border-b border-border flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Academic Years
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Configure institutional annual cycle and active academic
                    year.
                  </p>
                </div>
                {canManage && (
                  <Button onClick={() => setDialog({ kind: 'year' })}>
                    <Plus /> Add Academic Year
                  </Button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-muted/75 border-b border-border text-muted-foreground font-semibold">
                      <th className="py-3 px-4">Year Name</th>
                      <th className="py-3 px-4">Start Date</th>
                      <th className="py-3 px-4">End Date</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Current Year</th>
                      {canManage && (
                        <th className="py-3 px-4 text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {academicYears.map((ay) => (
                      <tr key={ay.id} className="hover:bg-muted/70">
                        <td className="py-3 px-4 font-bold text-foreground">
                          {ay.name}
                        </td>
                        <td className="py-3 px-4 font-mono text-muted-foreground">
                          {ay.startDate.split('T')[0]}
                        </td>
                        <td className="py-3 px-4 font-mono text-muted-foreground">
                          {ay.endDate.split('T')[0]}
                        </td>
                        <td className="py-3 px-4">
                          <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-positive-surface text-positive-ink border border-positive-ink/25">
                            {ay.status}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          {ay.isCurrent ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-interactive-surface text-interactive border border-interactive/25">
                              <Check className="w-3 h-3" /> Active Current
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        {canManage && (
                          <td className="py-3 px-4 text-right">
                            <div className="flex justify-end gap-2">
                              {!ay.isCurrent && (
                                <Button
                                  variant="outline"
                                  disabled={actionPending}
                                  aria-label={`Mark ${ay.name} as current`}
                                  onClick={() =>
                                    void change(() =>
                                      setCurrentAcademicYear(ay.id),
                                    )
                                  }
                                >
                                  Mark Current
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                aria-label={`Edit ${ay.name}`}
                                onClick={() =>
                                  setDialog({ kind: 'year', year: ay })
                                }
                              >
                                Edit
                              </Button>
                              <Button
                                variant="destructive"
                                disabled={actionPending}
                                aria-label={`Delete ${ay.name}`}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Delete academic year "${ay.name}"?`,
                                    )
                                  )
                                    void change(() =>
                                      deleteAcademicYear(ay.id),
                                    );
                                }}
                              >
                                Delete
                              </Button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Semesters List */}
            <div className="bg-card rounded-xl border border-border overflow-hidden shadow-xs">
              <div className="p-4 border-b border-border flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Semesters
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Odd/Even terms, teaching schedules and exam periods.
                  </p>
                </div>
                {canManage && (
                  <Button onClick={() => setDialog({ kind: 'semester' })}>
                    <Plus /> Add Semester
                  </Button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-muted/75 border-b border-border text-muted-foreground font-semibold">
                      <th className="py-3 px-4">Semester Name</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Term Dates</th>
                      <th className="py-3 px-4">Teaching Period</th>
                      <th className="py-3 px-4">Exam Period</th>
                      <th className="py-3 px-4">Current Term</th>
                      {canManage && (
                        <th className="py-3 px-4 text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {semesters.map((s) => (
                      <tr key={s.id} className="hover:bg-muted/70">
                        <td className="py-3 px-4 font-medium text-foreground">
                          {s.name}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                              s.type === 'ODD'
                                ? 'bg-warning-surface text-warning-ink border border-warning-ink/25'
                                : 'bg-interactive-surface text-interactive border border-interactive/25'
                            }`}
                          >
                            {s.type}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-muted-foreground">
                          {s.startDate.split('T')[0]} to{' '}
                          {s.endDate.split('T')[0]}
                        </td>
                        <td className="py-3 px-4 text-muted-foreground font-mono text-[11px]">
                          {s.teachingStartDate && s.teachingEndDate
                            ? `${s.teachingStartDate.split('T')[0]} to ${s.teachingEndDate.split('T')[0]}`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 text-muted-foreground font-mono text-[11px]">
                          {s.examStartDate && s.examEndDate
                            ? `${s.examStartDate.split('T')[0]} to ${s.examEndDate.split('T')[0]}`
                            : '—'}
                        </td>
                        <td className="py-3 px-4">
                          {s.isCurrent ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-positive-surface text-positive-ink border border-positive-ink/25">
                              <Check className="w-3 h-3" /> Current Term
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        {canManage && (
                          <td className="py-3 px-4 text-right">
                            <div className="flex justify-end gap-2">
                              {!s.isCurrent && (
                                <Button
                                  variant="outline"
                                  disabled={actionPending}
                                  aria-label={`Mark ${s.name} as current`}
                                  onClick={() =>
                                    void change(() => setCurrentSemester(s.id))
                                  }
                                >
                                  Mark Current
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                aria-label={`Edit ${s.name}`}
                                onClick={() =>
                                  setDialog({ kind: 'semester', semester: s })
                                }
                              >
                                Edit
                              </Button>
                              <Button
                                variant="destructive"
                                disabled={actionPending}
                                aria-label={`Delete ${s.name}`}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Delete semester "${s.name}"?`,
                                    )
                                  )
                                    void change(() => deleteSemester(s.id));
                                }}
                              >
                                Delete
                              </Button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: WEEKLY WORKING RULES */}
        {activeTab === 'weekly_pattern' && canManage && (
          <div className="bg-card rounded-xl border border-border overflow-hidden shadow-xs p-6 max-w-2xl">
            <h3 className="text-base font-semibold text-foreground">
              Institutional Weekly Working Pattern
            </h3>
            <p className="text-xs text-muted-foreground mt-1">
              Configure default working days vs weekly offs for the institution.
              Special Working Days and Public Holidays override this pattern
              automatically.
            </p>

            <div className="mt-5 divide-y divide-slate-100 border border-border rounded-xl overflow-hidden">
              {weeklyPatterns.map((p) => (
                <div
                  key={p.dayOfWeek}
                  className="flex items-center justify-between p-3.5 hover:bg-muted/60"
                >
                  <div>
                    <span className="text-sm font-semibold text-foreground">
                      {p.dayName}
                    </span>
                    <p className="text-xs text-muted-foreground">
                      {p.description ||
                        (p.isWorkingDay
                          ? 'Regular working day'
                          : 'Official institutional weekly off')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleWeeklyPattern(p.dayOfWeek)}
                    className={`px-3 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                      p.isWorkingDay
                        ? 'bg-positive-surface text-positive-ink border-positive-ink/25 hover:bg-positive-surface'
                        : 'bg-negative-surface text-negative-ink border-negative-ink/25 hover:bg-negative-surface'
                    }`}
                  >
                    {p.isWorkingDay ? 'Working Day' : 'Weekly Off'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border bg-card p-4 xl:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-sm text-muted-foreground">Academic year</dt>
            <dd className="font-semibold">
              {overview?.currentAcademicYear?.name ?? '—'}
            </dd>
            {overview?.currentAcademicYear && (
              <dd className="text-xs text-muted-foreground">
                {overview.currentAcademicYear.startDate.slice(0, 10)} to{' '}
                {overview.currentAcademicYear.endDate.slice(0, 10)}
              </dd>
            )}
          </div>
          <div className="min-w-0">
            <dt className="text-sm text-muted-foreground">Semester</dt>
            <dd className="font-semibold">
              {overview?.currentSemester?.name ?? '—'}
            </dd>
            {overview?.currentSemester && (
              <dd className="text-xs text-muted-foreground">
                {overview.currentSemester.startDate.slice(0, 10)} to{' '}
                {overview.currentSemester.endDate.slice(0, 10)}
              </dd>
            )}
          </div>
          <div className="min-w-0">
            <dt className="text-sm text-muted-foreground">
              Working days this term
            </dt>
            <dd className="font-semibold tabular-nums">
              {overview?.currentSemester ? overview.semesterWorkingDays : '—'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-sm text-muted-foreground">
              Restricted holidays
            </dt>
            <dd className="font-semibold tabular-nums">
              {overview?.restrictedHolidaysCount ?? '—'}
            </dd>
          </div>
        </dl>

        <div className="grid gap-4 md:grid-cols-2">
          {[
            {
              heading: 'Upcoming holidays',
              entries: overview?.upcomingHolidays,
              empty: 'No holidays scheduled in the next 30 days.',
            },
            {
              heading: 'Upcoming events and exams',
              entries: overview?.upcomingAcademicEvents,
              empty: 'No academic events or exams listed.',
            },
          ].map(({ heading, entries, empty }) => (
            <section key={heading} className="min-w-0 border-t pt-3">
              <h2 className="font-semibold">{heading}</h2>
              {entries?.length ? (
                <ul className="mt-1 divide-y">
                  {entries.map((day) => (
                    <li
                      key={day.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 py-2 text-sm"
                    >
                      <span className="break-words">
                        {day.title || DAY_TYPE_CONFIG[day.dayType].label}
                      </span>
                      <time
                        dateTime={day.date.slice(0, 10)}
                        className="text-muted-foreground tabular-nums"
                      >
                        {day.date.slice(0, 10)}
                      </time>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">
                  {entries ? empty : loading ? 'Loading…' : 'Unavailable'}
                </p>
              )}
            </section>
          ))}
        </div>

        {dialog?.kind === 'entry' && (
          <CalendarEntryDialog
            day={dialog.day}
            onSaved={refresh}
            onClose={closeDialog}
          />
        )}
        {dialog?.kind === 'range' && (
          <CalendarRangeDialog onSaved={refresh} onClose={closeDialog} />
        )}
        {dialog?.kind === 'holidays' && (
          <HolidayListDialog onSaved={refresh} onClose={closeDialog} />
        )}
        {dialog?.kind === 'year' && (
          <AcademicYearDialog
            year={dialog.year}
            onSaved={refresh}
            onClose={closeDialog}
          />
        )}
        {dialog?.kind === 'semester' && (
          <SemesterDialog
            semester={dialog.semester}
            academicYears={academicYears}
            onSaved={refresh}
            onClose={closeDialog}
          />
        )}
        {dialog?.kind === 'restricted' && (
          <RestrictedHolidayDialog
            holiday={dialog.holiday}
            onSaved={refresh}
            onClose={closeDialog}
          />
        )}
        {dialog?.kind === 'day' && (
          <CalendarDayDialog
            key={dialog.day.id}
            day={dialog.day}
            others={(dayMap.get(dialog.day.date.slice(0, 10)) ?? []).filter(
              ({ id }) => id !== dialog.day.id,
            )}
            canManage={canManage}
            onSelect={(day) => setDialog({ kind: 'day', day })}
            onEdit={() => setDialog({ kind: 'entry', day: dialog.day })}
            onSaved={refresh}
            onClose={closeDialog}
          />
        )}
      </div>
    </PageTransition>
  );
}
