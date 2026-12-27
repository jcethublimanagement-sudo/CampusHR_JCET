import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, RefreshCw } from 'lucide-react';
import { listDepartments } from '@/features/departments/api/departments';
import { listHelpdeskTickets } from '@/features/helpdesk/api/helpdesk';
import { useReportsSummary } from '@/features/reports/api/reports';
import { useCan } from '@/features/auth/hooks/useCan';
import { useLeaveWaiting } from '@/features/leave/hooks/useLeaveWaiting';
import { useSession } from '@/features/auth/hooks/useSession';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { MetricCard } from '@/components/shared/MetricCard';
import { DashboardCharts } from '../components/DashboardCharts';
import { RecentLeaveRequests } from '../components/RecentLeaveRequests';
import { TodayAtJcet } from '../components/TodayAtJcet';
import { queueDetail } from '../components/queueDetail';
import { QuickActions } from '../components/QuickActions';
import { NotificationsPreview } from '../components/NotificationsPreview';
import { FacultyDashboard } from '../components/FacultyDashboard';
import { HodDashboard } from '../components/HodDashboard';
import { PrincipalDashboard } from '../components/PrincipalDashboard';
import { NonTeachingDashboard } from '../components/NonTeachingDashboard';

export default function DashboardPage() {
  const queryClient = useQueryClient();
  const session = useSession();
  const user = session.status === 'signedIn' ? session.user : null;
  const isFaculty = user?.role === 'Faculty';
  const isHod = user?.role === 'HOD';
  const isPrincipal = user?.role === 'Principal';
  const isNonTeaching = user?.role === 'Non-Teaching Staff';

  const can = useCan();
  const isOverview = Boolean(
    user && !isFaculty && !isHod && !isPrincipal && !isNonTeaching,
  );
  const canReadReports = can('report.read');
  const campus = useReportsSummary(isOverview && canReadReports);
  const pending = useLeaveWaiting(isOverview);
  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: listDepartments,
    enabled: isOverview && can('department.read'),
  });
  const openTickets = useQuery({
    queryKey: ['helpdesk', 'tickets', { status: 'OPEN' }],
    queryFn: () => listHelpdeskTickets({ status: 'OPEN' }),
    enabled: isOverview && can('helpdesk.manage'),
  });
  const [refreshing, setRefreshing] = useState(false);
  const summary = campus.data;
  const observed = Boolean(summary?.attendance.totalToday);
  const metrics = [
    {
      label: 'Active employees',
      value: summary?.headcount.total,
      loading: campus.isLoading,
      detail: 'Campus headcount',
      href: '/employees',
      permission: 'employee.read',
    },
    {
      label: 'Present today',
      value: observed ? summary?.attendance.present : undefined,
      loading: campus.isLoading,
      detail:
        observed || campus.isLoading
          ? 'Includes late arrivals'
          : 'No recorded attendance rate available',
      href: '/attendance',
      permission: 'attendance.read',
    },
    {
      label: 'Approved leave today',
      value: summary?.leave.activeLeavesToday,
      loading: campus.isLoading,
      detail: 'Approved requests covering today',
      href: '/leave',
      permission: 'leave.read',
    },
    {
      label: 'Waiting for your review',
      value: pending.data?.length,
      loading: pending.isLoading,
      detail: 'Leave requests assigned to you',
      href: '/leave',
      permission: 'leave.approve',
    },
    {
      label: 'Departments',
      value: departments.data?.length,
      loading: departments.isLoading,
      detail: 'In the directory',
      href: '/departments',
      permission: 'department.read',
    },
    {
      label: 'Faculty within workload limits',
      value: summary?.workload.totalAudited
        ? `${summary.workload.normalLoadPercentage}%`
        : undefined,
      loading: campus.isLoading,
      detail: 'Faculty with a configured workload limit',
      href: '/workload',
      permission: 'workload.read',
    },
  ];

  return (
    <PageTransition>
      <PageHeader
        className="dashboard-heading"
        title={
          isFaculty
            ? 'Faculty Dashboard'
            : isHod
              ? 'HOD Dashboard'
              : isPrincipal
                ? 'Principal dashboard'
                : isNonTeaching
                  ? 'Staff dashboard'
                  : 'Dashboard'
        }
        description={
          isFaculty
            ? 'Your teaching schedule, attendance, leaves, and daily academic operations.'
            : isHod
              ? 'Department academic schedule, faculty attendance, substitutions, and approvals.'
              : isPrincipal
                ? 'Institutional approvals, class coverage and academic deadlines.'
                : isNonTeaching
                  ? 'Assigned work, attendance and campus announcements.'
                  : 'Your people and campus operations, at a glance.'
        }
        action={
          <div className="dashboard-heading-actions">
            <span>
              <CalendarDays aria-hidden="true" />
              {new Date().toLocaleDateString('en-IN', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                timeZone: 'Asia/Kolkata',
                year: 'numeric',
              })}
            </span>
            <Button
              variant="outline"
              size="icon"
              onClick={async () => {
                setRefreshing(true);
                try {
                  await queryClient.invalidateQueries();
                } finally {
                  setRefreshing(false);
                }
              }}
              disabled={refreshing}
              aria-label="Refresh dashboard"
            >
              <RefreshCw className={refreshing ? 'animate-spin' : ''} />
            </Button>
          </div>
        }
      />

      {isFaculty ? (
        <FacultyDashboard />
      ) : isHod ? (
        <HodDashboard />
      ) : isPrincipal ? (
        <PrincipalDashboard />
      ) : isNonTeaching ? (
        <NonTeachingDashboard />
      ) : (
        <>
          <TodayAtJcet
            context="Campus administration · JCET Hubballi"
            items={[
              {
                label: 'Review leave requests',
                detail: queueDetail(
                  pending.data?.length,
                  pending.isPending,
                  pending.isError,
                  'awaiting your decision',
                ),
                href: '/leave?tab=requests',
                permission: 'leave.approve',
                primary: true,
              },
              {
                label: 'Check attendance exceptions',
                detail:
                  observed && summary
                    ? `${summary.attendance.absent} absent · ${summary.attendance.late} late`
                    : campus.isError
                      ? 'Campus figures could not load'
                      : campus.isFetching
                        ? 'Loading attendance…'
                        : 'No attendance recorded in the campus summary',
                href: '/attendance',
                permission: 'attendance.read',
              },
              {
                label: 'Employee administration',
                detail: summary
                  ? `${summary.headcount.total} active employees`
                  : 'Open the employee directory',
                href: '/employees',
                permission: 'employee.read',
              },
              {
                label: 'Open helpdesk tickets',
                detail: queueDetail(
                  openTickets.data?.data.length,
                  openTickets.isPending,
                  openTickets.isError,
                  'awaiting HR response',
                ),
                href: '/helpdesk',
                permission: 'helpdesk.manage',
              },
            ]}
          />
          <section
            aria-label="Campus HR key indicators"
            className="metrics-grid"
          >
            {metrics
              .filter(({ permission }) => can(permission))
              .map((metric) => (
                <MetricCard
                  key={metric.label}
                  {...metric}
                  value={metric.value ?? '—'}
                />
              ))}
          </section>
          {campus.fetchStatus === 'fetching' && !summary && (
            <p role="status" className="sr-only">
              Loading campus figures…
            </p>
          )}
          {!canReadReports && (
            <p>Campus-wide statistics require reports access.</p>
          )}
          {(campus.isError || departments.isError || pending.isError) && (
            <p role="alert">
              {campus.data || departments.data || pending.data
                ? 'Some figures could not be refreshed. Available figures may be from an earlier load.'
                : 'Campus figures could not be loaded.'}{' '}
              Use Refresh dashboard to retry.
            </p>
          )}
          <DashboardCharts
            loading={campus.isLoading || departments.isLoading}
            departments={departments.data}
            attendance={summary?.attendance}
          />
          <div className="dashboard-lower">
            <RecentLeaveRequests />
            <QuickActions />
          </div>
          <NotificationsPreview />
        </>
      )}
    </PageTransition>
  );
}
