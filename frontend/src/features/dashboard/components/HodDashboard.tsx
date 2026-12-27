import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  CalendarCheck2,
  CalendarRange,
  Repeat2,
  UsersRound,
  ArrowRight,
  ArrowUpRight,
  CheckCheck,
  ChartColumn,
  CheckCircle2,
} from 'lucide-react';

import {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { MetricCard } from '@/components/shared/MetricCard';
import { SectionHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useSession } from '@/features/auth/hooks/useSession';
import { useLeaveWaiting } from '@/features/leave/hooks/useLeaveWaiting';
import {
  listAttendance,
  listAttendanceCorrections,
} from '@/features/attendance/api/attendance';
import {
  campusToday,
  collectAttendancePages,
  summarizeAttendance,
} from '@/features/attendance/api/attendance-summary';
import { listApprovedLeave } from '@/features/substitution/api/substitution';
import {
  listWorkload,
  LOAD_LABEL,
  type WorkloadSummary,
} from '@/features/workload/api/workload';
import { listEntries, listPeriods } from '@/features/timetable/api/timetable';
import { leaveDates } from '@/features/leave/utils/leave';
import { fetchOnDutyRequests } from '@/features/on-duty/api/onDuty';
import { fetchWorkAssignments } from '@/features/work-assignments/api/workAssignments';
import { showDate } from '@/features/employees/utils/dates';
import { showCampusTime } from '@/lib/campusDate';
import { apiRequest } from '@/services/api';

import { TodayAtJcet } from './TodayAtJcet';
import { queueDetail } from './queueDetail';
import { useCan } from '@/features/auth/hooks/useCan';
import { NotificationsPreview } from './NotificationsPreview';
import { PunchCard } from '@/features/attendance/components/PunchCard';

export function HodDashboard() {
  const session = useSession();
  const navigate = useNavigate();
  const can = useCan();
  const user = session.status === 'signedIn' ? session.user : null;

  // 1. Pending Leaves Query awaiting HOD's approval
  const pendingLeavesQuery = useLeaveWaiting();
  const pendingLeaves = pendingLeavesQuery.data ?? [];

  const onDutyWaitingQuery = useQuery({
    queryKey: ['on-duty', 'waiting-approval'],
    queryFn: () => fetchOnDutyRequests({ view: 'approvals-queue' }),
    enabled: can('on_duty.approve'),
  });

  // 2. Pending Corrections Query
  const correctionsQuery = useQuery({
    queryKey: ['attendance', 'corrections', { status: 'PENDING' }],
    queryFn: () => listAttendanceCorrections({ status: 'PENDING', limit: 200 }),
    enabled: can('attendance_correction.approve'),
  });
  // Someone else decides the HOD's own request.
  const pendingCorrections = correctionsQuery.data?.data.filter(
    ({ canDecide }) => canDecide !== false,
  );

  // 3. Substitution Leaves Query
  const substitutionQuery = useQuery({
    queryKey: ['substitution', 'leave'],
    queryFn: listApprovedLeave,
    enabled: can('substitution.read'),
  });
  const affectedLeaves = substitutionQuery.data ?? [];

  // 4. Workload Query
  const workloadQuery = useQuery({
    queryKey: ['workload', 'department'],
    queryFn: () => listWorkload(),
    enabled: can('workload.read'),
  });
  const workloadList = workloadQuery.data ?? [];

  // 5. Timetable Query
  const timetableQuery = useQuery({
    queryKey: ['timetable', 'entries'],
    queryFn: () => listEntries({}),
    enabled: can('timetable.read'),
  });
  const periodsQuery = useQuery({
    queryKey: ['timetable', 'periods'],
    queryFn: listPeriods,
    enabled: can('timetable.read'),
  });

  // 6. Attendance Query
  const todayISO = campusToday();
  const attendanceQuery = useQuery({
    queryKey: ['attendance', 'departmentToday', todayISO],
    enabled: can('attendance.read'),
    queryFn: ({ signal }) =>
      collectAttendancePages(
        (page) => listAttendance({ date: todayISO, page, limit: 200 }),
        signal,
      ),
  });
  const attendanceList = attendanceQuery.data ?? [];

  // 7. Department Work Assignments awaiting review
  const workAssignmentsQuery = useQuery({
    queryKey: ['work-assignments', 'submitted'],
    queryFn: () => fetchWorkAssignments({ view: 'all', status: 'SUBMITTED' }),
  });
  // Someone else reviews the HOD's own work.
  const pendingSubmissions = (workAssignmentsQuery.data?.data ?? []).filter(
    ({ assignedToId }) => assignedToId !== user?.employeeId,
  );

  // 8. Mutual Class Swaps awaiting HOD approval
  const classSwapsQuery = useQuery({
    queryKey: ['substitution', 'swaps'],
    queryFn: async () => {
      const res = (await apiRequest('/substitution/swaps')) as {
        data: Array<{
          status: string;
          requesterEmployeeId: string;
          peerEmployeeId: string;
        }>;
      };
      return res.data;
    },
    enabled: can('substitution.read'),
  });
  const pendingHodSwapsCount = (classSwapsQuery.data ?? []).filter(
    (swap) =>
      swap.status === 'PENDING_HOD' &&
      // Someone else decides a swap the HOD is part of.
      swap.requesterEmployeeId !== user?.employeeId &&
      swap.peerEmployeeId !== user?.employeeId,
  ).length;

  // HOD display name
  const matchingFaculty = workloadList.find(
    (w) => w.faculty.id === user?.employeeId,
  );
  // Metric computations
  const configuredFaculty = workloadList.filter((row) => row.status !== null);
  const attendance = summarizeAttendance(attendanceList);
  const attendedCount = attendance.present + attendance.halfDay;
  const onLeaveCount = attendance.onLeave;
  const pendingLeavesCount = pendingLeaves.length;
  const pendingCorrectionsCount = pendingCorrections?.length;

  const totalClassesAffected = affectedLeaves.reduce(
    (acc, l) => acc + l.classes,
    0,
  );
  const totalClassesCovered = affectedLeaves.reduce(
    (acc, l) => acc + l.covered,
    0,
  );
  const uncoveredClassesCount = Math.max(
    0,
    totalClassesAffected - totalClassesCovered,
  );

  const compliancePercent = configuredFaculty.length
    ? Math.round(
        (configuredFaculty.filter((row) => row.status === 'NORMAL').length /
          configuredFaculty.length) *
          100,
      )
    : null;

  // Department name
  const departmentName =
    matchingFaculty?.faculty.department.name ?? 'Your department';

  // Only this HOD’s recorded classes.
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
    if (
      timetableQuery.data &&
      timetableQuery.data.length > 0 &&
      periodsQuery.data
    ) {
      const myClasses = timetableQuery.data.filter(
        (e) => e.day === todayDayKey && e.faculty.id === user?.employeeId,
      );
      if (myClasses.length > 0) {
        return periodsQuery.data.map((period) => {
          const match = myClasses.find(
            (e) =>
              period.number >= e.startPeriod && period.number <= e.endPeriod,
          );
          return {
            periodNumber: period.number,
            time: `${period.startTime} – ${period.endTime}`,
            subjectCode: match?.subject.code ?? null,
            subjectName: match?.subject.name ?? 'No class scheduled',
            batch: match ? `Sem ${match.semester}-${match.section}` : '—',
            room: match?.room.name ?? '—',
            kind: match ? match.subject.kind : 'FREE',
            isCurrent:
              campusTime >= period.startTime && campusTime < period.endTime,
            status: match
              ? campusTime >= period.startTime && campusTime < period.endTime
                ? 'Ongoing'
                : campusTime >= period.endTime
                  ? 'Completed'
                  : 'Upcoming'
              : 'Free',
          };
        });
      }
    }
    return [];
  }, [
    timetableQuery.data,
    periodsQuery.data,
    todayDayKey,
    campusTime,
    user?.employeeId,
  ]);

  return (
    <>
      {[
        pendingLeavesQuery,
        onDutyWaitingQuery,
        correctionsQuery,
        substitutionQuery,
        workloadQuery,
        timetableQuery,
        periodsQuery,
        attendanceQuery,
      ].some((query) => query.isError) && (
        <p role="alert">
          Some dashboard data could not be loaded. Refresh to retry; counts
          reflect available records.
        </p>
      )}
      <TodayAtJcet
        context={`${departmentName} · JCET Hubballi`}
        items={[
          {
            label: 'Uncovered classes',
            detail: queueDetail(
              substitutionQuery.data ? uncoveredClassesCount : undefined,
              substitutionQuery.isPending,
              substitutionQuery.isError,
              'awaiting coverage',
            ),
            href: '/substitution',
            permission: 'substitution.read',
            primary: true,
          },
          {
            label: 'Review leave requests',
            detail: queueDetail(
              pendingLeavesQuery.data?.length,
              pendingLeavesQuery.isPending,
              pendingLeavesQuery.isError,
              'awaiting your decision',
            ),
            href: '/leave?tab=requests',
            permission: 'leave.approve',
          },
          {
            label: 'On-duty requests',
            detail: queueDetail(
              onDutyWaitingQuery.data?.meta.total,
              onDutyWaitingQuery.isPending,
              onDutyWaitingQuery.isError,
              'awaiting your decision',
            ),
            href: '/on-duty',
            permission: 'on_duty.approve',
          },
          {
            label: 'Faculty availability',
            detail: attendanceList.length
              ? `${attendedCount} present · ${attendance.onDuty} on duty · ${onLeaveCount} on leave today`
              : attendanceQuery.isError
                ? 'Attendance could not load'
                : attendanceQuery.isPending
                  ? 'Loading attendance…'
                  : 'No attendance recorded today',
            href: '/attendance',
            permission: 'attendance.read',
          },
          {
            label: 'Pending class swaps',
            detail: queueDetail(
              classSwapsQuery.data ? pendingHodSwapsCount : undefined,
              classSwapsQuery.isPending,
              classSwapsQuery.isError,
              'awaiting HOD approval',
            ),
            href: '/substitution',
            permission: 'substitution.read',
          },
          {
            label: 'Department workload',
            detail:
              compliancePercent === null
                ? 'Review faculty workload bands'
                : `${compliancePercent}% within configured workload bands`,
            href: '/workload',
            permission: 'workload.read',
          },
        ]}
      />
      {/* Web Attendance Punch Card for HOD */}
      <PunchCard />

      {/* 2. Established 6-Card Metrics Grid */}
      <section aria-label="Department key indicators" className="metrics-grid">
        <MetricCard
          loading={attendanceQuery.isPending}
          label="Department staff present"
          value={attendanceList.length ? attendedCount : '—'}
          detail={
            attendanceList.length
              ? `${attendance.notPunched} not punched yet today`
              : 'No recorded attendance available'
          }
          href="/attendance"
        />

        <MetricCard
          loading={attendanceQuery.isPending}
          label="Department staff on leave"
          value={attendanceList.length ? onLeaveCount : '—'}
          detail="Approved leave today"

          href="/leave"
        />

        <MetricCard
          loading={pendingLeavesQuery.isPending}
          label="Pending leave sign-offs"
          value={pendingLeavesQuery.data ? pendingLeavesCount : '—'}
          detail="Awaiting your decision"

          href="/leave?tab=requests"
        />

        <MetricCard
          loading={substitutionQuery.isPending}
          label="Active substitution needs"
          value={substitutionQuery.data ? uncoveredClassesCount : '—'}
          detail="Uncovered classes on approved leave"

          href="/substitution"
        />

        <MetricCard
          loading={correctionsQuery.isPending}
          label="Punch corrections"
          value={pendingCorrectionsCount ?? '—'}
          detail="Faculty attendance corrections"

          href="/attendance"
        />

        <MetricCard
          label="Workload compliance"
          value={compliancePercent === null ? '—' : `${compliancePercent}%`}
          detail="Faculty within their configured workload bands"

          href="/workload"
        />
      </section>

      {/* 3. Middle 2-Column Row (Matches dashboard-charts layout) */}
      <div className="dashboard-charts">
        {/* Left Card: Live HOD Teaching Schedule */}
        <Card className="flex flex-col">
          <CardHeader>
            <SectionHeader
              title="Today's teaching schedule"
              description="Your scheduled teaching periods"
            />
          </CardHeader>
          <CardContent className="flex-1 p-0">
            <Table className="w-full table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-20 pl-3">Period</TableHead>
                  <TableHead className="px-2">Course / Activity</TableHead>
                  <TableHead className="w-28 px-2">Room / Venue</TableHead>
                  <TableHead className="text-right w-20 pr-3">Type</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {scheduleSlots.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4}>
                      {timetableQuery.isError || periodsQuery.isError
                        ? 'Timetable unavailable.'
                        : timetableQuery.isPending || periodsQuery.isPending
                          ? 'Loading timetable…'
                          : 'No classes to display for today.'}
                    </TableCell>
                  </TableRow>
                )}
                {scheduleSlots.map((slot) => (
                  <TableRow
                    key={slot.periodNumber}
                    className={slot.isCurrent ? 'bg-primary/5 font-medium' : ''}
                  >
                    <TableCell className="align-top py-2.5 pl-3">
                      <div className="font-semibold text-primary text-xs">
                        P{slot.periodNumber}
                      </div>
                      <div className="text-[10px] font-mono text-muted-foreground whitespace-nowrap">
                        {slot.time}
                      </div>
                    </TableCell>
                    <TableCell className="align-top py-2.5 px-2 whitespace-normal break-words">
                      <div className="font-medium text-foreground text-xs leading-snug">
                        {slot.subjectName}
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        {slot.subjectCode ? `${slot.subjectCode} · ` : ''}
                        {slot.batch}
                      </div>
                    </TableCell>
                    <TableCell className="align-top py-2.5 px-2 whitespace-normal break-words">
                      <div className="text-xs font-medium text-foreground">
                        {slot.room}
                      </div>
                      <span className="text-[10px] text-muted-foreground">
                        {slot.status}
                      </span>
                    </TableCell>
                    <TableCell className="align-top text-right py-2.5 pr-3">
                      {slot.kind === 'LAB' ? (
                        <StatusBadge status="Present" label="Lab" />
                      ) : slot.kind === 'THEORY' ? (
                        <StatusBadge status="Approved" label="Theory" />
                      ) : slot.kind === 'ADMIN' ? (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-primary/10 text-primary">
                          Admin
                        </span>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">
                          Free
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>

          <CardFooter className="mt-auto pt-3 border-t border-border/40">
            <Button asChild variant="link" className="px-0">
              <Link to="/timetable">
                Open Department Timetable Manager
                <ArrowUpRight data-icon="inline-end" />
              </Link>
            </Button>
          </CardFooter>
        </Card>

        {/* Right Card: Pending Approvals & Action Queue */}
        <Card className="flex flex-col">
          <CardHeader>
            <SectionHeader
              title="Pending approvals & action queue"
              description="Leaves, corrections & task submissions requiring your review"
            />
          </CardHeader>
          <CardContent className="flex-1 space-y-4">
            {pendingLeaves.length > 0 ||
            Boolean(pendingCorrections?.length) ||
            pendingSubmissions.length > 0 ? (
              <div className="space-y-3">
                {/* Pending Leaves */}
                {pendingLeaves.map((req) => (
                  <div
                    key={req.id}
                    className="flex items-center justify-between p-3 rounded-xl border border-border bg-card hover:bg-muted/30 transition-colors"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-foreground">
                          {req.employee.name}
                        </span>
                        <StatusBadge status="Pending" />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {leaveDates(req)} · {req.days}{' '}
                        {req.days === 1 ? 'day' : 'days'}
                      </p>
                    </div>
                    <Button
                      asChild
                      size="sm"
                      variant="default"
                      className="shrink-0 text-xs"
                    >
                      <Link to={`/leave?tab=requests&request=${req.id}`}>
                        Review
                        <ArrowRight className="ml-1 h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </div>
                ))}

                {/* Pending Corrections */}
                {pendingCorrections?.map((corr) => (
                  <div
                    key={corr.id}
                    className="flex items-center justify-between p-3 rounded-xl border border-border bg-card hover:bg-muted/30 transition-colors"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-foreground">
                          {corr.employee.firstName} {corr.employee.lastName}
                        </span>
                        <StatusBadge status="Late" label="Punch Correction" />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Date: {showDate(corr.date.slice(0, 10))} · Req:{' '}
                        {corr.requestedStatus}
                      </p>
                    </div>
                    <Button
                      asChild
                      size="sm"
                      variant="default"
                      className="shrink-0 text-xs"
                    >
                      <Link to="/attendance">
                        Review
                        <ArrowRight className="ml-1 h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </div>
                ))}

                {/* Pending Department Work Assignments */}
                {pendingSubmissions.map((task) => (
                  <div
                    key={task.id}
                    className="flex items-center justify-between p-3 rounded-xl border border-border bg-card hover:bg-muted/30 transition-colors"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-foreground">
                          {task.assignedTo
                            ? `${task.assignedTo.firstName} ${task.assignedTo.lastName}`
                            : 'Faculty Member'}
                        </span>
                        <StatusBadge
                          status="Pending"
                          label={`Work: ${task.priority}`}
                        />
                      </div>
                      <p className="text-xs text-foreground font-medium truncate">
                        {task.title}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Due: {showCampusTime(task.dueDate)} · Submitted:{' '}
                        {task.submittedAt
                          ? showCampusTime(task.submittedAt)
                          : 'Recently'}
                      </p>
                    </div>
                    <Button
                      asChild
                      size="sm"
                      variant="default"
                      className="shrink-0 text-xs"
                    >
                      <Link to={`/work-assignments?assignment=${task.id}`}>
                        Review
                        <ArrowRight className="ml-1 h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border p-4 text-center space-y-1.5">
                {pendingLeavesQuery.isError ||
                correctionsQuery.isError ||
                workAssignmentsQuery.isError ? (
                  <p role="alert">
                    The approval queue could not be loaded. Refresh to retry.
                  </p>
                ) : pendingLeavesQuery.isPending ||
                  correctionsQuery.isPending ||
                  workAssignmentsQuery.isPending ? (
                  <LoadingRows
                    label="Loading approvals…"
                    rows={1}
                    className="h-24"
                  />
                ) : (
                  <>
                    <CheckCircle2 className="mx-auto h-6 w-6 text-success" />
                    <h4 className="font-semibold text-sm text-foreground">
                      All caught up!
                    </h4>
                    <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                      No pending leave requests, punch corrections, or work task
                      submissions awaiting HOD review for your department.
                    </p>
                  </>
                )}
              </div>
            )}

            {/* Substitution alert card */}
            <div className="rounded-xl bg-primary/5 p-4 border border-primary/20 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-primary uppercase tracking-wide">
                  Smart Substitution Watch
                </span>
                <StatusBadge
                  status={uncoveredClassesCount ? 'Late' : 'Approved'}
                  label={
                    substitutionQuery.data
                      ? uncoveredClassesCount
                        ? 'Action needed'
                        : 'No uncovered classes'
                      : 'Unavailable'
                  }
                />
              </div>
              <p className="text-xs text-foreground font-medium">
                {substitutionQuery.data
                  ? `${uncoveredClassesCount} affected classes still need coverage in the current leave list.`
                  : 'Class coverage could not be verified.'}
              </p>
              <div className="pt-1">
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className="w-full text-xs"
                >
                  <Link to="/substitution">
                    <Repeat2 className="mr-1.5 h-3.5 w-3.5" />
                    Open Smart Substitution Assistant
                  </Link>
                </Button>
              </div>
            </div>

            {/* Department Shift Roster Overview */}
            <div className="rounded-xl bg-muted/40 p-3.5 border border-border/60 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  Today's Faculty Roster
                </span>
                <span className="text-muted-foreground">
                  {attendanceList.length
                    ? `${attendanceList.length} expected today`
                    : 'No attendance yet'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
                <div className="p-2 rounded-lg bg-background border border-border/40">
                  <div className="text-sm font-bold text-success">
                    {attendedCount}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    On Campus
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-background border border-border/40">
                  <div className="text-sm font-bold text-brand-orange">
                    {onLeaveCount}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Approved Leave
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-background border border-border/40">
                  <div className="text-sm font-bold text-foreground">
                    {attendance.onDuty}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    On duty
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-background border border-border/40">
                  <div className="text-sm font-bold text-foreground">
                    {attendance.notPunched}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Not punched yet
                  </div>
                </div>
              </div>
            </div>
          </CardContent>

          <CardFooter className="mt-auto pt-3 border-t border-border/40">
            <Button asChild variant="link" className="px-0">
              <Link to="/leave">
                View All Department Leave Records
                <ArrowUpRight data-icon="inline-end" />
              </Link>
            </Button>
          </CardFooter>
        </Card>
      </div>

      {/* 4. Lower Row (Matches dashboard-lower layout) */}
      <div className="dashboard-lower">
        {/* Left: Department Workload Distribution */}
        <Card className="flex flex-col">
          <CardHeader>
            <SectionHeader
              title="Department faculty workload compliance"
              description="Compared with the configured workload limits"
            />
          </CardHeader>
          <CardContent className="flex-1 p-0">
            <div className="overflow-x-auto px-4">
              <Table className="w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead>Faculty Member</TableHead>
                    <TableHead>Designation</TableHead>
                    <TableHead>Teaching Hours</TableHead>
                    <TableHead>Compliance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {workloadList.slice(0, 5).map((item: WorkloadSummary) => {
                    const name = item.faculty.name;
                    const code = item.faculty.employeeCode;
                    const designation = item.faculty.designation.name;
                    const theory = item.theoryHours;
                    const lab = item.labHours;
                    const total = item.totalHours;
                    const status = item.status;

                    return (
                      <TableRow key={code}>
                        <TableCell className="py-2.5">
                          <div className="font-semibold text-foreground text-sm">
                            {name}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {code}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground py-2.5">
                          {designation}
                        </TableCell>
                        <TableCell className="text-xs py-2.5">
                          <span className="font-semibold text-foreground">
                            {total} hrs
                          </span>
                          <span className="text-muted-foreground ml-1">
                            ({theory}T / {lab}L)
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5">
                          <StatusBadge
                            status={status === 'NORMAL' ? 'Approved' : 'Absent'}
                            label={
                              status ? LOAD_LABEL[status] : 'No band configured'
                            }
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </CardContent>
          <CardFooter className="mt-auto pt-3 border-t border-border/40">
            <Button asChild variant="link" className="px-0">
              <Link to="/workload">
                View Full Workload Compliance Matrix
                <ArrowUpRight data-icon="inline-end" />
              </Link>
            </Button>
          </CardFooter>
        </Card>

        {/* Right: HOD Quick Actions */}
        <Card className="quick-actions">
          <CardHeader>
            <SectionHeader
              title="HOD quick actions"
              description="Department governance & operations"
            />
          </CardHeader>
          <CardContent>
            <div className="quick-action-grid">
              <Button variant="ghost" onClick={() => navigate('/substitution')}>
                <Repeat2 data-icon="inline-start" />
                <span>Smart Substitution</span>
                <ArrowUpRight data-icon="inline-end" />
              </Button>

              <Button
                variant="ghost"
                onClick={() =>
                  navigate('/leave', { state: { tab: 'requests' } })
                }
              >
                <CheckCheck data-icon="inline-start" />
                <span>Approve Leaves</span>
                <ArrowUpRight data-icon="inline-end" />
              </Button>

              <Button variant="ghost" onClick={() => navigate('/timetable')}>
                <CalendarRange data-icon="inline-start" />
                <span>Manage Timetable</span>
                <ArrowUpRight data-icon="inline-end" />
              </Button>

              <Button variant="ghost" onClick={() => navigate('/attendance')}>
                <CalendarCheck2 data-icon="inline-start" />
                <span>Review Corrections</span>
                <ArrowUpRight data-icon="inline-end" />
              </Button>

              <Button variant="ghost" onClick={() => navigate('/employees')}>
                <UsersRound data-icon="inline-start" />
                <span>Faculty Directory</span>
                <ArrowUpRight data-icon="inline-end" />
              </Button>

              <Button variant="ghost" onClick={() => navigate('/reports')}>
                <ChartColumn data-icon="inline-start" />
                <span>Department Reports</span>
                <ArrowUpRight data-icon="inline-end" />
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 5. Notifications Preview */}
      <NotificationsPreview />
    </>
  );
}
