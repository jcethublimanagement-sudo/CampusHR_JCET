import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Clock, Check } from 'lucide-react';
import { toast } from 'sonner';

import { Card, CardHeader, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { MetricCard } from '@/components/shared/MetricCard';
import { SectionHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useSession } from '@/features/auth/hooks/useSession';
import {
  getTodayAttendance,
  punchAttendance,
} from '@/features/attendance/api/attendance';
import { CorrectionRequestDialog } from '@/features/attendance/components/CorrectionRequestDialog';
import { listEntries, listPeriods } from '@/features/timetable/api/timetable';
import { useLeaveWaiting } from '@/features/leave/hooks/useLeaveWaiting';
import { balancesQuery } from '@/features/leave/api/leave';
import { facultyWorkloadQuery } from '@/features/workload/api/workload';

import { RecentLeaveRequests } from './RecentLeaveRequests';
import { TodayAtJcet } from './TodayAtJcet';
import { queueDetail } from './queueDetail';
import { useAssignedWorkSummary } from './useAssignedWorkSummary';
import { useCan } from '@/features/auth/hooks/useCan';
import { QuickActions } from './QuickActions';
import { NotificationsPreview } from './NotificationsPreview';

export function FacultyDashboard() {
  const session = useSession();
  const can = useCan();
  const work = useAssignedWorkSummary();
  const waiting = useLeaveWaiting();
  const queryClient = useQueryClient();
  const [correctionOpen, setCorrectionOpen] = useState(false);

  const user = session.status === 'signedIn' ? session.user : null;
  const employeeId = user?.employeeId ?? undefined;

  // 1. Attendance Query
  const {
    data: todayAttendance,
    isLoading: loadingAttendance,
    isError: attendanceError,
  } = useQuery({
    queryKey: ['attendance', 'today'],
    queryFn: getTodayAttendance,
    enabled: can('attendance.read'),
  });

  // 2. Punch Mutation
  const punchMutation = useMutation({
    mutationFn: () => punchAttendance({ source: 'WEB' }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['attendance'] });
      if (data?.checkOut) {
        toast.success('Punched out successfully. Have a pleasant evening!');
      } else {
        toast.success('Punched in successfully. Have a productive day!');
      }
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : 'Punch action failed.');
    },
  });

  // 3. Timetable Query
  const { data: periods, isError: periodsError } = useQuery({
    queryKey: ['timetable', 'periods'],
    queryFn: listPeriods,
    enabled: can('timetable.read'),
  });

  const { data: timetableEntries, isError: timetableError } = useQuery({
    queryKey: ['timetable', 'entries', { facultyId: employeeId }],
    queryFn: () => listEntries({ facultyId: employeeId! }),
    enabled: Boolean(employeeId) && can('timetable.read'),
  });

  // 4. Leave Balances Query
  const { data: leaveBalances, isError: leaveError } = useQuery({
    ...balancesQuery(new Date().getFullYear()),
    enabled: can('leave.read'),
  });

  // 5. Workload Query
  const { data: workloadData, isError: workloadError } = useQuery({
    ...facultyWorkloadQuery(employeeId ?? ''),
    enabled: Boolean(employeeId) && can('workload.read'),
  });

  const formatTime = (iso?: string | null) => {
    if (!iso) return '—';
    return new Date(iso).toLocaleTimeString([], {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const isCheckedIn = Boolean(todayAttendance?.checkIn);
  const isCheckedOut = Boolean(todayAttendance?.checkOut);
  // Approved leave or duty explains a day without a punch.
  const away =
    todayAttendance?.status === 'ON_DUTY'
      ? { label: 'On duty', detail: 'No punch is needed today' }
      : todayAttendance?.status === 'ON_LEAVE'
        ? { label: 'On leave', detail: 'You are on leave today' }
        : null;

  const departmentName = workloadData?.faculty?.department?.name;
  // Day mapping
  const todayDayKey = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  })
    .format(new Date())
    .toUpperCase();
  const campusTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());

  const scheduleSlots = useMemo(() => {
    if (timetableEntries && timetableEntries.length > 0) {
      const todayClasses = timetableEntries.filter(
        (e) => e.day === todayDayKey,
      );
      if (todayClasses.length > 0 && periods) {
        return periods.map((period) => {
          const match = todayClasses.find(
            (e) =>
              period.number >= e.startPeriod && period.number <= e.endPeriod,
          );
          return {
            periodNumber: period.number,
            time: `${period.startTime} – ${period.endTime}`,
            subjectCode: match?.subject.code ?? null,
            subjectName: match
              ? match.subject.name
              : 'Free Period / Course Prep',
            semester: match?.semester ?? null,
            section: match?.section ?? null,
            room: match?.room.name ?? '—',
            kind: match ? match.subject.kind : 'FREE',
            isCurrent:
              campusTime >= period.startTime && campusTime < period.endTime,
          };
        });
      }
    }
    return [];
  }, [timetableEntries, todayDayKey, campusTime, periods]);

  const classCount = timetableEntries?.filter(
    (entry) => entry.day === todayDayKey,
  ).length;
  const nextClass = scheduleSlots.find(
    (slot) => slot.kind !== 'FREE' && slot.time.split(' – ')[1]! > campusTime,
  );

  // Leave balances
  const clBalance = leaveBalances?.find((b) => b.leaveType.code === 'CL');
  const mlBalance = leaveBalances?.find((b) => b.leaveType.code === 'SPL_ML');
  const totalLeaveRemaining =
    leaveBalances && leaveBalances.length > 0
      ? leaveBalances.reduce((sum, b) => sum + (b.remaining ?? 0), 0)
      : null;

  return (
    <>
      {(attendanceError ||
        periodsError ||
        timetableError ||
        leaveError ||
        workloadError) && (
        <p role="alert">
          Some dashboard data could not be loaded. Refresh to retry; unavailable
          values are not estimated.
        </p>
      )}
      <TodayAtJcet
        context={
          departmentName
            ? `${departmentName} · JCET Hubballi`
            : 'Faculty · JCET Hubballi'
        }
        items={[
          {
            label: nextClass?.isCurrent
              ? 'Class in progress'
              : 'Upcoming classes',
            detail: nextClass
              ? `${nextClass.subjectName} · ${nextClass.time} · ${nextClass.room}`
              : timetableError || periodsError
                ? 'Timetable could not load'
                : timetableEntries && periods
                  ? 'No more classes in today’s timetable'
                  : 'Loading timetable…',
            href: '/timetable',
            permission: 'timetable.read',
            primary: true,
          },
          {
            label: 'Your attendance',
            detail: attendanceError
              ? 'Attendance could not load'
              : loadingAttendance
                ? 'Loading attendance…'
                : isCheckedOut
                  ? `Checked out at ${formatTime(todayAttendance?.checkOut)}`
                  : isCheckedIn
                    ? `Checked in at ${formatTime(todayAttendance?.checkIn)}`
                    : (away?.label ?? 'No check-in recorded'),
            href: '/attendance',
            permission: 'attendance.read',
          },
          {
            label: 'Leave to decide as Acting HOD',
            detail: queueDetail(
              waiting.data?.length,
              waiting.isPending,
              waiting.isError,
              'waiting',
            ),
            href: '/leave',
            permission: 'leave.approve',
          },
          {
            label: 'Assigned work',
            detail: queueDetail(
              work.count,
              work.isPending,
              work.isError,
              'to complete',
            ),
            href: '/work-assignments',
            permission: 'work_assignment.read',
          },
          {
            label: 'Leave and balances',
            detail:
              totalLeaveRemaining === null
                ? 'Open your leave records'
                : `${totalLeaveRemaining} days remaining across balances`,
            href: '/leave?tab=mine',
            permission: 'leave.read',
          },
        ]}
      />

      {/* 2. 4-Card Faculty Metrics Grid */}
      <section aria-label="Faculty key indicators" className="metrics-grid">
        <MetricCard
          label="Today's attendance"
          value={
            isCheckedOut
              ? 'Completed'
              : isCheckedIn
                ? 'Present'
                : (away?.label ??
                  (todayAttendance === undefined ? '—' : 'Not marked'))
          }
          detail={
            isCheckedOut
              ? `Out at ${formatTime(todayAttendance?.checkOut)}`
              : isCheckedIn
                ? `In at ${formatTime(todayAttendance?.checkIn)}`
                : attendanceError
                  ? 'Attendance could not load'
                  : loadingAttendance
                    ? 'Loading attendance…'
                    : (away?.detail ?? 'Not punched in yet')
          }
          href="/attendance"
        />

        <MetricCard
          label="Today's lectures"
          value={
            classCount !== undefined
              ? `${classCount} ${classCount === 1 ? 'class' : 'classes'}`
              : '—'
          }
          detail="Classes in your timetable today"

          href="/timetable"
        />

        <MetricCard
          label="Weekly workload"
          value={workloadData ? `${workloadData.totalHours} hrs` : '—'}
          detail={workloadData?.status ?? 'Workload band not available'}
          href="/workload"
        />

        <MetricCard
          label="Leaves"
          value={
            totalLeaveRemaining === null ? '—' : `${totalLeaveRemaining} days`
          }
          detail={`CL: ${clBalance?.remaining ?? '—'} · ML: ${mlBalance?.remaining ?? '—'} remaining`}
          href="/leave"
        />
      </section>

      {/* 3. Middle 2-Column Bento Row */}
      <div className="dashboard-charts">
        {/* Left Card: Apple Calendar Timeline for Today's Lecture Schedule */}
        <Card className="leave-card">
          <CardHeader>
            <SectionHeader
              title="Today's lecture schedule"
              description={
                periods
                  ? `${periods.length} configured periods · ${todayDayKey}`
                  : todayDayKey
              }
              action={
                <span className="chart-period">
                  {
                    scheduleSlots.filter(
                      (s) => s.kind === 'THEORY' || s.kind === 'LAB',
                    ).length
                  }{' '}
                  active sessions
                </span>
              }
            />
          </CardHeader>
          <CardContent className="space-y-2.5">
            {scheduleSlots.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                No classes to display for today.
              </div>
            ) : (
              scheduleSlots.map((slot) => {
                const isLab = slot.kind === 'LAB';
                const isTheory = slot.kind === 'THEORY';
                return (
                  <div
                    key={slot.periodNumber}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors ${
                      slot.isCurrent
                        ? 'border-primary/40 bg-primary/8'
                        : 'border-border/70 bg-muted/30 hover:bg-muted/50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`h-9 w-1.5 shrink-0 rounded-full ${
                          isLab
                            ? 'bg-[#5856d6]'
                            : isTheory
                              ? 'bg-[#0071e3]'
                              : 'bg-muted-foreground/35'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] font-bold text-primary">
                            P{slot.periodNumber}
                          </span>
                          <span className="font-mono text-xs text-muted-foreground">
                            {slot.time}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-sm font-semibold text-foreground">
                          {slot.subjectName}
                        </p>
                        {slot.subjectCode && (
                          <p className="text-xs text-muted-foreground">
                            {slot.subjectCode} · Sem {slot.semester}-
                            {slot.section}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      {isLab ? (
                        <StatusBadge status="Present" label="Lab" />
                      ) : isTheory ? (
                        <StatusBadge status="Approved" label="Theory" />
                      ) : (
                        <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                          Course Prep
                        </span>
                      )}
                      <span className="text-[11px] font-medium text-muted-foreground">
                        {slot.room}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Right Card: Apple Watch / Health Style Live Shift & Biometric Bento */}
        <Card className="leave-card">
          <CardHeader>
            <SectionHeader
              title="Daily shift & biometric punch"
              description="Live campus attendance & shift progress"
              action={
                <StatusBadge
                  status={
                    isCheckedOut
                      ? 'Present'
                      : isCheckedIn
                        ? 'Present'
                        : todayAttendance?.status === 'ON_LEAVE'
                          ? 'On Leave'
                          : away
                            ? 'Present'
                            : 'Absent'
                  }
                  label={
                    isCheckedOut
                      ? 'Logged Out'
                      : isCheckedIn
                        ? 'On Duty'
                        : (away?.label ?? 'Pending')
                  }
                />
              }
            />
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-2xl border border-border/80 bg-muted/35 p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-medium text-muted-foreground block">
                    Current Shift Status
                  </span>
                  <p className="text-lg font-bold tracking-tight text-foreground mt-0.5">
                    {isCheckedOut
                      ? 'Shift Completed'
                      : isCheckedIn
                        ? 'Shift In Progress'
                        : (away?.label ?? 'Not Checked In')}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 pt-2 border-t border-border/60 text-xs">
                <div className="rounded-xl bg-card/80 p-2.5 border border-border/50">
                  <span className="text-muted-foreground block text-[11px]">
                    Check-In
                  </span>
                  <span className="font-mono font-semibold text-foreground mt-0.5 block">
                    {formatTime(todayAttendance?.checkIn)}
                  </span>
                </div>
                <div className="rounded-xl bg-card/80 p-2.5 border border-border/50">
                  <span className="text-muted-foreground block text-[11px]">
                    Check-Out
                  </span>
                  <span className="font-mono font-semibold text-foreground mt-0.5 block">
                    {formatTime(todayAttendance?.checkOut)}
                  </span>
                </div>
                <div className="rounded-xl bg-card/80 p-2.5 border border-border/50">
                  <span className="text-muted-foreground block text-[11px]">
                    Source
                  </span>
                  <span className="font-semibold text-foreground mt-0.5 block">
                    {todayAttendance?.source ?? '—'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2.5 pt-1">
              {!isCheckedOut ? (
                <Button
                  className="flex-1 text-xs font-semibold"
                  onClick={() => punchMutation.mutate()}
                  disabled={
                    punchMutation.isPending ||
                    loadingAttendance ||
                    attendanceError
                  }
                >
                  <Clock className="mr-1.5 h-3.5 w-3.5" />
                  {isCheckedIn ? 'Punch Out' : 'Punch In Now'}
                </Button>
              ) : (
                <Button variant="secondary" disabled className="flex-1 text-xs">
                  <Check className="mr-1.5 h-3.5 w-3.5 text-success" />
                  Shift Recorded
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => setCorrectionOpen(true)}
                className="text-xs shrink-0"
              >
                Request Correction
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 4. Lower Row (Matches dashboard-lower layout) */}
      <div className="dashboard-lower">
        <RecentLeaveRequests />
        <QuickActions />
      </div>

      {/* 5. Notifications Preview */}
      <NotificationsPreview />

      {/* Attendance Correction Dialog */}
      <CorrectionRequestDialog
        open={correctionOpen}
        onOpenChange={setCorrectionOpen}
      />
    </>
  );
}
