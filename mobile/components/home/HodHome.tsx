import React, { useCallback, useEffect } from 'react';
import { AppState, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ScreenContainer } from '../ui/ScreenContainer';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Skeleton } from '../ui/Skeleton';
import { useAuth } from '../../lib/auth-context';
import { campusClock, canReadHome } from '../../lib/home-api';
import { getDepartmentSummary, getDepartmentWorkload } from '../../lib/hod-api';
import {
  attendanceDay,
  getDepartmentAttendanceCorrections,
} from '../../lib/attendance-api';
import { getLeaveRequests } from '../../lib/leave-api';
import { fetchOnDutyRequests } from '../../lib/on-duty-api';
import { fetchWorkAssignments } from '../../lib/work-assignments-api';
import {
  listCoverageLeave,
  coverageUnavailable,
} from '../../lib/substitution-api';
import { theme } from '../../lib/theme';
import { leaveDates } from '../leave/LeavePresentation';
import { shortDate } from '../../lib/format';
import { attendanceStatus } from '../attendance/AttendanceMonth';
import { DataFreshness } from '../ui/DataFreshness';
import { WebPageHeader } from '../shared/WebPageHeader';
import { WebMetricCard } from '../shared/WebMetricCard';

export function HodHome() {
  const { user, accessToken } = useAuth();
  const router = useRouter();
  const client = useQueryClient();
  const clock = campusClock();
  const live =
    !!accessToken &&
    !accessToken.startsWith('demo-') &&
    user?.role === 'HOD' &&
    !!user.departmentId;

  const canApproveLeave = live && canReadHome(user, 'leave.approve');
  const canApproveCorrections =
    live && canReadHome(user, 'attendance_correction.approve');
  const canApproveOnDuty = live && canReadHome(user, 'on_duty.approve');
  const canAssignWork = live && canReadHome(user, 'work_assignment.assign');
  const canAssignCoverage = live && !coverageUnavailable(user, accessToken);

  const queue = useQuery({
    queryKey: ['leave', user?.id, 'hod-home-queue'],
    queryFn: () => getLeaveRequests(accessToken, { awaitingMe: true }),
    enabled: canApproveLeave,
    retry: false,
    staleTime: 30_000,
  });

  const attendanceCorrections = useQuery({
    queryKey: ['attendance', 'department-corrections', user?.id, 'PENDING'],
    queryFn: () =>
      getDepartmentAttendanceCorrections(user, accessToken, {
        status: 'PENDING',
        limit: 20,
      }),
    enabled: canApproveCorrections,
    retry: false,
    staleTime: 30_000,
  });

  const onDutyQueue = useQuery({
    queryKey: ['on-duty', user?.id, 'hod-home-queue'],
    queryFn: () =>
      fetchOnDutyRequests({
        view: 'approvals-queue',
        status: 'PENDING',
        pageSize: 20,
      }),
    enabled: canApproveOnDuty,
    retry: false,
    staleTime: 30_000,
  });

  const submittedWork = useQuery({
    queryKey: ['work-assignments', user?.id, 'hod-submitted'],
    queryFn: () =>
      fetchWorkAssignments({
        view: 'assigned-by-me',
        status: 'SUBMITTED',
        pageSize: 20,
      }),
    enabled: canAssignWork,
    retry: false,
    staleTime: 30_000,
  });

  const cover = useQuery({
    queryKey: ['coverage', user?.id, 'leaves'],
    queryFn: () => listCoverageLeave(user, accessToken),
    enabled: canAssignCoverage,
    retry: false,
    staleTime: 30_000,
  });

  const workload = useQuery({
    queryKey: ['department-workload', user?.id],
    queryFn: () => getDepartmentWorkload(user),
    enabled: live && canReadHome(user, 'workload.read'),
    retry: false,
    staleTime: 30_000,
  });

  const report = useQuery({
    queryKey: ['department-summary', user?.id],
    queryFn: () => getDepartmentSummary(user),
    enabled: live && canReadHome(user, 'report.read'),
    retry: false,
    staleTime: 30_000,
  });

  const alerts = workload.data?.filter(
    (r) => r.status === 'OVERLOADED' || r.status === 'UNDERLOADED',
  ).length;

  const refresh = useCallback(() => {
    void client.invalidateQueries({ queryKey: ['leave', user?.id] });
    void client.invalidateQueries({
      queryKey: ['attendance', 'department-corrections'],
    });
    void client.invalidateQueries({ queryKey: ['on-duty', user?.id] });
    void client.invalidateQueries({ queryKey: ['work-assignments'] });
    void client.invalidateQueries({ queryKey: ['coverage', user?.id] });
    void client.invalidateQueries({
      queryKey: ['department-workload', user?.id],
    });
    void client.invalidateQueries({
      queryKey: ['department-summary', user?.id],
    });
  }, [client, user?.id]);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => listener.remove();
  }, [refresh]);

  const refreshing = [
    queue,
    attendanceCorrections,
    onDutyQueue,
    submittedWork,
    cover,
    workload,
    report,
  ].some((q) => q.isRefetching);

  // Until every list has loaded, a total would be too low.
  const hasActionTotal =
    (!canApproveLeave || queue.isSuccess) &&
    (!canApproveCorrections || attendanceCorrections.isSuccess) &&
    (!canApproveOnDuty || onDutyQueue.isSuccess) &&
    (!canAssignWork || submittedWork.isSuccess);
  const pendingLeavesCount = queue.isSuccess ? queue.data.length : 0;
  const pendingCorrectionsCount = attendanceCorrections.isSuccess
    ? attendanceCorrections.data.meta.total
    : 0;
  const pendingOnDutyCount = onDutyQueue.isSuccess
    ? onDutyQueue.data.meta.total
    : 0;
  const submittedWorkCount = submittedWork.isSuccess
    ? submittedWork.data.data.length
    : 0;
  const uncoveredClassesCount = cover.isSuccess
    ? cover.data.reduce((n, row) => n + row.classes - row.covered, 0)
    : 0;
  const totalActionItems =
    pendingLeavesCount +
    pendingCorrectionsCount +
    pendingOnDutyCount +
    submittedWorkCount;

  return (
    <ScreenContainer
      testID="hod-home-screen"
      contentContainerStyle={styles.stack}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={refresh}
          tintColor={theme.colors.primary}
          colors={[theme.colors.primary]}
        />
      }
    >
      <WebPageHeader
        title="Today at JCET"
        subtitle={`Department operations · ${shortDate(clock.date)}`}
      >
        <Button
          variant="secondary"
          accessibilityLabel="Refresh all Home summaries"
          onPress={refresh}
          style={styles.refreshButton}
        >
          <Icon name="refresh" color={theme.colors.primary} size={16} />
        </Button>
      </WebPageHeader>

      {/* Coverage Alert Card */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={[styles.cardBadge, { backgroundColor: '#EFF6FF' }]}>
            <Icon name="coverage" color="#0071E3" size={18} />
          </View>
          <View style={styles.grow}>
            <Text style={styles.heading}>Classes awaiting coverage</Text>
            <Text style={styles.body}>
              {cover.isSuccess
                ? `${cover.data.reduce((n, row) => n + row.classes - row.covered, 0)} classes need coverage`
                : cover.isFetching
                  ? 'Checking class coverage…'
                  : 'Coverage unavailable.'}
            </Text>
          </View>
        </View>
        {cover.isError && (
          <Text style={styles.error}>{cover.error.message}</Text>
        )}
        <View style={styles.cardFooter}>
          <DataFreshness
            updatedAt={cover.dataUpdatedAt}
            refreshing={cover.isFetching}
          />
          <Button
            variant="secondary"
            onPress={() => router.push('/leave/coverage')}
          >
            Find class coverage
          </Button>
        </View>
      </View>

      {/* Web-Style 2x2 Metric Cards Grid */}
      <View style={styles.metricsGrid}>
        <View style={styles.metricsRow}>
          <WebMetricCard
            label="Pending Actions"
            value={live && hasActionTotal ? `${totalActionItems}` : '—'}
            detail={
              live && hasActionTotal
                ? `${totalActionItems} items awaiting HOD review`
                : 'Awaiting HOD review'
            }
            icon="leave"
            accentColor="#F59E0B"
            onPress={() => router.push('/(tabs)/approvals')}
          />
          <WebMetricCard
            label="Staff Present"
            value={
              report.isSuccess && report.data.attendance.totalToday
                ? `${report.data.attendance.present} / ${report.data.attendance.totalToday}`
                : '—'
            }
            detail="Staff present today"
            icon="attendance"
            accentColor="#10B981"
          />
        </View>

        <View style={styles.metricsRow}>
          <WebMetricCard
            label="Workload Alerts"
            value={alerts !== undefined ? `${alerts}` : '—'}
            detail="Workload alerts"
            icon="workload"
            accentColor="#8B5CF6"
            onPress={() => router.push('/(tabs)/workload')}
          />
          <WebMetricCard
            label="Academic Continuity"
            value={
              report.isSuccess && report.data.continuity.affectedClasses
                ? `${report.data.continuity.coverageRate}%`
                : '—'
            }
            detail={
              report.isSuccess
                ? `${report.data.continuity.classesCovered} of ${report.data.continuity.affectedClasses} covered`
                : 'Department report unavailable.'
            }
            icon="school"
            accentColor="#0071E3"
            onPress={() => router.push('/leave/coverage')}
          />
        </View>
      </View>

      {/* Decisions & Department Overview */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={[styles.cardBadge, { backgroundColor: '#FEF3C7' }]}>
            <Icon name="leave" color="#D97706" size={18} />
          </View>
          <View style={styles.grow}>
            <Text style={styles.heading}>HOD Action Center</Text>
            <Text style={styles.detail}>
              {totalActionItems} pending{' '}
              {totalActionItems === 1 ? 'item' : 'items'} awaiting department
              review
            </Text>
          </View>
        </View>

        {canApproveLeave && (
          <View style={styles.request}>
            <View style={styles.actionRow}>
              <Text style={styles.body}>Leave, OOD & ODE approvals</Text>
              <Text style={styles.countBadge}>
                {queue.isPending
                  ? 'Loading…'
                  : queue.isError
                    ? 'Error'
                    : `${pendingLeavesCount}`}
              </Text>
            </View>
            {queue.isPending ? (
              <Skeleton label="Loading pending leave approvals" />
            ) : queue.isError ? (
              <Text style={styles.error}>{queue.error.message}</Text>
            ) : (
              <Text style={styles.detail}>
                {pendingLeavesCount === 0
                  ? 'No department leave requests awaiting recommendation.'
                  : `${pendingLeavesCount} department leave ${pendingLeavesCount === 1 ? 'request' : 'requests'} awaiting HOD recommendation`}
              </Text>
            )}
            <Button
              variant="secondary"
              onPress={() => router.push('/(tabs)/approvals?category=LEAVE')}
            >
              Review Leave Queue
            </Button>
          </View>
        )}

        {canApproveCorrections && (
          <View style={styles.request}>
            <View style={styles.actionRow}>
              <Text style={styles.body}>Attendance corrections</Text>
              <Text style={styles.countBadge}>
                {attendanceCorrections.isPending
                  ? 'Loading…'
                  : attendanceCorrections.isError
                    ? 'Error'
                    : `${pendingCorrectionsCount}`}
              </Text>
            </View>
            {attendanceCorrections.isPending ? (
              <Skeleton label="Loading attendance corrections" />
            ) : attendanceCorrections.isError ? (
              <Text style={styles.error}>
                {attendanceCorrections.error instanceof Error
                  ? attendanceCorrections.error.message
                  : 'Could not load attendance corrections.'}
              </Text>
            ) : pendingCorrectionsCount === 0 ? (
              <Text style={styles.detail}>
                No pending attendance regularisation requests.
              </Text>
            ) : (
              <>
                {attendanceCorrections.data.data.slice(0, 2).map((corr) => {
                  const name = corr.employee
                    ? `${corr.employee.firstName} ${corr.employee.lastName}`.trim()
                    : 'Employee';
                  return (
                    <Text key={corr.id} style={styles.detail}>
                      • {name} · {shortDate(corr.date)} ·{' '}
                      {attendanceStatus[corr.requestedStatus].label} requested
                    </Text>
                  );
                })}
              </>
            )}
            <Button
              variant="secondary"
              onPress={() =>
                router.push('/(tabs)/approvals?category=ATTENDANCE')
              }
            >
              Review Corrections
            </Button>
          </View>
        )}

        {canApproveOnDuty && (
          <View style={styles.request}>
            <View style={styles.actionRow}>
              <Text style={styles.body}>On-Duty recommendations</Text>
              <Text style={styles.countBadge}>
                {onDutyQueue.isPending
                  ? 'Loading…'
                  : onDutyQueue.isError
                    ? 'Error'
                    : `${pendingOnDutyCount}`}
              </Text>
            </View>
            {onDutyQueue.isPending ? (
              <Skeleton label="Loading On-Duty queue" />
            ) : onDutyQueue.isError ? (
              <Text style={styles.error}>
                {onDutyQueue.error instanceof Error
                  ? onDutyQueue.error.message
                  : 'Could not load On-Duty requests.'}
              </Text>
            ) : (
              <Text style={styles.detail}>
                {pendingOnDutyCount === 0
                  ? 'No On-Duty requests awaiting HOD recommendation.'
                  : `${pendingOnDutyCount} On-Duty ${pendingOnDutyCount === 1 ? 'request' : 'requests'} awaiting HOD recommendation`}
              </Text>
            )}
            <Button variant="secondary" onPress={() => router.push('/on-duty')}>
              Review On-Duty
            </Button>
          </View>
        )}

        {canAssignWork && (
          <View style={styles.request}>
            <View style={styles.actionRow}>
              <Text style={styles.body}>Submitted work assignments</Text>
              <Text style={styles.countBadge}>
                {submittedWork.isPending
                  ? 'Loading…'
                  : submittedWork.isError
                    ? 'Error'
                    : `${submittedWorkCount}`}
              </Text>
            </View>
            {submittedWork.isPending ? (
              <Skeleton label="Loading submitted work assignments" />
            ) : submittedWork.isError ? (
              <Text style={styles.error}>
                {submittedWork.error instanceof Error
                  ? submittedWork.error.message
                  : 'Could not load submitted assignments.'}
              </Text>
            ) : submittedWorkCount === 0 ? (
              <Text style={styles.detail}>
                No submitted work assignments awaiting review.
              </Text>
            ) : (
              <>
                {submittedWork.data.data.slice(0, 2).map((task) => {
                  const assignee = task.assignedTo
                    ? `${task.assignedTo.firstName} ${task.assignedTo.lastName}`.trim()
                    : 'Faculty';
                  const submittedDate = task.submittedAt
                    ? `submitted ${attendanceDay(new Date(task.submittedAt))}`
                    : `due ${shortDate(task.dueDate)}`;
                  return (
                    <Text key={task.id} style={styles.detail}>
                      • {task.title} · {assignee} · {submittedDate}
                    </Text>
                  );
                })}
              </>
            )}
            <Button
              variant="secondary"
              onPress={() =>
                router.push(
                  '/work-assignments?view=assigned-by-me&status=SUBMITTED',
                )
              }
            >
              Review Assignments
            </Button>
          </View>
        )}

        {canAssignCoverage && (
          <View style={styles.request}>
            <View style={styles.actionRow}>
              <Text style={styles.body}>Faculty substitution coverage</Text>
              <Text style={styles.countBadge}>
                {cover.isPending
                  ? 'Loading…'
                  : cover.isError
                    ? 'Error'
                    : `${uncoveredClassesCount}`}
              </Text>
            </View>
            <Text style={styles.detail}>
              {cover.isSuccess
                ? uncoveredClassesCount === 0
                  ? 'All affected classes currently have coverage.'
                  : `${uncoveredClassesCount} scheduled ${uncoveredClassesCount === 1 ? 'class needs' : 'classes need'} substitute assignment`
                : 'Check substitute coverage for approved leave'}
            </Text>
            <Button
              variant="outline"
              onPress={() => router.push('/leave/coverage')}
            >
              Manage Coverage
            </Button>
          </View>
        )}

        <DataFreshness
          updatedAt={Math.max(
            queue.dataUpdatedAt || 0,
            attendanceCorrections.dataUpdatedAt || 0,
            onDutyQueue.dataUpdatedAt || 0,
            submittedWork.dataUpdatedAt || 0,
          )}
          refreshing={refreshing}
        />
      </View>

      {/* Pending Approvals List */}
      {queue.isSuccess && queue.data.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.heading}>Pending approvals</Text>
          {queue.data.slice(0, 3).map((request) => (
            <View key={request.id} style={styles.request}>
              <Text style={styles.heading}>{request.employee.name}</Text>
              <Text style={styles.detail}>
                {request.leaveType.name} ·{' '}
                {leaveDates(request.startDate, request.endDate)} ·{' '}
                {request.days} {request.days === 1 ? 'day' : 'days'}
              </Text>
              <Text style={styles.body}>{request.reason}</Text>
              <Button
                variant="accent"
                onPress={() =>
                  router.push({
                    pathname: '/leave/[id]',
                    params: { id: request.id },
                  })
                }
              >
                Review leave
              </Button>
            </View>
          ))}
        </View>
      )}

      {workload.isError && (
        <Text style={styles.error}>{workload.error.message}</Text>
      )}
      {!live && (
        <Text style={styles.detail}>
          Sign in with a department-linked HOD account to view live information.
        </Text>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 16,
    paddingBottom: 40,
  },
  refreshButton: {
    width: 36,
    height: 36,
    paddingHorizontal: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  metricsGrid: {
    gap: 12,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.08)',
    padding: 18,
    gap: 14,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cardBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardFooter: {
    marginTop: 4,
    gap: 8,
  },
  decisionRow: {
    flexDirection: 'row',
    gap: 16,
    alignItems: 'center',
  },
  request: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(15, 23, 42, 0.08)',
    gap: 6,
  },
  heading: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  body: {
    fontSize: 14,
    color: '#1D1D1F',
    flexShrink: 1,
  },
  detail: {
    fontSize: 13,
    color: '#6E6E73',
    lineHeight: 18,
  },
  error: {
    fontSize: 13,
    color: theme.colors.errorInk,
    lineHeight: 18,
  },
  metric: {
    fontSize: 28,
    fontWeight: '800',
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },
  grow: {
    flex: 1,
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  countBadge: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.primary,
    fontVariant: ['tabular-nums'],
  },
});
