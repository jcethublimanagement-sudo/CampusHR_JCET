import React, { useCallback, useEffect } from 'react';
import { AppState, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ScreenContainer } from '../ui/ScreenContainer';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Skeleton } from '../ui/Skeleton';
import { DataFreshness } from '../ui/DataFreshness';
import { WebPageHeader } from '../shared/WebPageHeader';
import { WebWelcomeBanner } from '../shared/WebWelcomeBanner';
import { WebMetricCard } from '../shared/WebMetricCard';
import { useAuth } from '../../lib/auth-context';
import {
  campusClock,
  canReadHome,
  getHomeNotifications,
  getHomeUnread,
  homeUnavailable,
} from '../../lib/home-api';
import { getLeaveRequests } from '../../lib/leave-api';
import { fetchOnDutyRequests } from '../../lib/on-duty-api';
import {
  getExecutiveSummary,
  principalSummaryUnavailable,
} from '../../lib/principal-api';
import { theme } from '../../lib/theme';
import { leaveDates } from '../leave/LeavePresentation';
import { codeLabel, shortDate } from '../../lib/format';
import { useAccountRequests } from '../../lib/use-account-requests';

export function PrincipalHome() {
  const { user, accessToken } = useAuth();
  const router = useRouter();
  const client = useQueryClient();
  const clock = campusClock();
  const live = !!user && !!accessToken && !accessToken.startsWith('demo-');

  const summary = useQuery({
    queryKey: ['principal', user?.id, 'executive-summary'],
    queryFn: () => getExecutiveSummary(user, accessToken),
    enabled: !principalSummaryUnavailable(user, accessToken),
    retry: false,
    staleTime: 30_000,
  });

  const leaveQueue = useQuery({
    queryKey: ['leave', user?.id, 'principal-home-queue'],
    queryFn: () => getLeaveRequests(accessToken, { awaitingMe: true }),
    enabled: live && canReadHome(user, 'leave.approve'),
    retry: false,
    staleTime: 30_000,
  });

  const onDutyQueue = useQuery({
    queryKey: ['on-duty', user?.id, 'principal-home-queue'],
    queryFn: () =>
      fetchOnDutyRequests({
        view: 'approvals-queue',
        pageSize: 20,
      }),
    enabled: live && canReadHome(user, 'on_duty.approve'),
    retry: false,
    staleTime: 30_000,
  });

  const unread = useQuery({
    queryKey: ['notifications', user?.id, 'unread'],
    queryFn: () => getHomeUnread(user, accessToken),
    enabled: !homeUnavailable(user, accessToken, 'notification.read'),
    retry: false,
    staleTime: 30_000,
  });

  const notifications = useQuery({
    queryKey: ['notifications', user?.id, 'preview'],
    queryFn: () => getHomeNotifications(user, accessToken),
    enabled: !homeUnavailable(user, accessToken, 'notification.read'),
    retry: false,
    staleTime: 30_000,
  });

  const { query: accountRequests } = useAccountRequests();
  const waiting = accountRequests.data?.length ?? 0;

  const refresh = useCallback(() => {
    void client.invalidateQueries({ queryKey: ['account-requests', user?.id] });
    void client.invalidateQueries({ queryKey: ['principal', user?.id] });
    void client.invalidateQueries({ queryKey: ['leave', user?.id] });
    void client.invalidateQueries({ queryKey: ['on-duty', user?.id] });
    void client.invalidateQueries({ queryKey: ['notifications', user?.id] });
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

  const greetingHour = Number(
    new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      hour12: false,
    }),
  );

  const displayName =
    user?.name ||
    user?.email?.split('@')[0]?.replaceAll('.', ' ') ||
    'Principal';

  const pendingLeaves = leaveQueue.data ?? [];
  const pendingOnDuty = onDutyQueue.data?.data ?? [];
  const totalAwaiting = pendingLeaves.length + pendingOnDuty.length + waiting;
  const refreshing = [summary, leaveQueue, onDutyQueue, notifications].some(
    (q) => q.isRefetching,
  );

  return (
    <ScreenContainer
      testID="principal-home-screen"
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
        title="Executive Governance"
        subtitle="Institutional overview, pending approvals and On-Duty sanctions."
      >
        <Button
          variant="secondary"
          accessibilityLabel="Refresh executive dashboard"
          onPress={refresh}
          style={styles.refreshButton}
        >
          <Icon name="refresh" color={theme.colors.primary} size={16} />
        </Button>
      </WebPageHeader>

      <WebWelcomeBanner
        title={`Good ${greetingHour < 12 ? 'morning' : greetingHour < 17 ? 'afternoon' : 'evening'}, ${displayName}`}
        subtitle={`${user?.role || 'Principal'} · JCET Hubballi · ${shortDate(clock.date)}`}
      />

      {/* 2x2 Institutional KPI Grid */}
      <View style={styles.metricsGrid}>
        <View style={styles.metricsRow}>
          <WebMetricCard
            label="Pending Leave"
            value={leaveQueue.isSuccess ? `${pendingLeaves.length}` : '—'}
            detail={
              leaveQueue.isSuccess
                ? `${pendingLeaves.length} awaiting your sign-off`
                : 'Leave queue unavailable'
            }
            icon="leave"
            accentColor="#F59E0B"
            onPress={() => router.push('/(tabs)/approvals')}
          />
          <WebMetricCard
            label="On-Duty Sanctions"
            value={onDutyQueue.isSuccess ? `${pendingOnDuty.length}` : '—'}
            detail={
              onDutyQueue.isSuccess
                ? `${pendingOnDuty.length} awaiting your sign-off`
                : 'On-Duty queue unavailable'
            }
            icon="workload"
            accentColor="#0071E3"
            onPress={() => router.push('/on-duty')}
          />
        </View>

        <View style={styles.metricsRow}>
          <WebMetricCard
            label="Campus Attendance"
            value={
              summary.isSuccess && summary.data.attendance.totalToday > 0
                ? `${summary.data.attendance.todayRate}%`
                : '—'
            }
            detail={
              summary.isSuccess
                ? `${summary.data.attendance.present} present · ${summary.data.attendance.onLeave} on leave`
                : 'Campus attendance summary'
            }
            icon="attendance"
            accentColor="#10B981"
          />
          <WebMetricCard
            label="Campus Workforce"
            value={summary.isSuccess ? `${summary.data.headcount.total}` : '—'}
            detail={
              summary.isSuccess
                ? `${summary.data.headcount.teaching} teaching · ${summary.data.headcount.nonTeaching} non-teaching`
                : 'Institutional headcount'
            }
            icon="school"
            accentColor="#8B5CF6"
          />
        </View>
      </View>

      {/* Executive Approvals Queue */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={[styles.cardBadge, { backgroundColor: '#EFF6FF' }]}>
            <Icon name="leave" color="#0071E3" size={18} />
          </View>
          <View style={styles.grow}>
            <Text style={styles.heading}>Executive Approvals & Sanctions</Text>
            <Text style={styles.detail}>
              {leaveQueue.isSuccess || onDutyQueue.isSuccess
                ? `${totalAwaiting} institutional ${totalAwaiting === 1 ? 'item' : 'items'} awaiting your action`
                : 'Pending institutional approvals'}
            </Text>
          </View>
        </View>

        {(leaveQueue.isPending || onDutyQueue.isPending) && (
          <Skeleton label="Loading pending executive approvals" />
        )}

        {(leaveQueue.isError ||
          onDutyQueue.isError ||
          accountRequests.isError) && (
          <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.error}>
              {leaveQueue.error?.message ||
                onDutyQueue.error?.message ||
                accountRequests.error?.message ||
                'Could not load pending executive approvals.'}
            </Text>
            <Button variant="outline" onPress={refresh}>
              Retry
            </Button>
          </View>
        )}

        {!leaveQueue.isPending &&
          !onDutyQueue.isPending &&
          !leaveQueue.isError &&
          !onDutyQueue.isError &&
          !accountRequests.isError &&
          !accountRequests.isLoading &&
          totalAwaiting === 0 && (
            <View style={styles.emptyBox}>
              <Icon name="attendance" color={theme.colors.mintInk} size={24} />
              <Text style={[styles.body, styles.centered]}>
                No leave, On-Duty or account requests waiting
              </Text>
              <Text style={[styles.detail, styles.centered]}>
                Attendance corrections are counted under Approvals.
              </Text>
            </View>
          )}

        {waiting > 0 && (
          <View style={styles.request}>
            <Text style={styles.requestTitle}>
              {waiting} account {waiting === 1 ? 'request' : 'requests'}
            </Text>
            <Text style={styles.detail}>
              Staff are waiting for you to approve their login.
            </Text>
            <Button
              variant="accent"
              onPress={() => router.push('/account-requests')}
            >
              Review accounts
            </Button>
          </View>
        )}

        {pendingLeaves.slice(0, 3).map((request) => (
          <View key={request.id} style={styles.request}>
            <Text style={styles.requestTitle}>{request.employee.name}</Text>
            <Text style={styles.detail}>
              {request.department.code} · {request.leaveType.name} ·{' '}
              {leaveDates(request.startDate, request.endDate)} ({request.days}d)
            </Text>
            <Text style={styles.body} numberOfLines={2}>
              {request.reason}
            </Text>
            <Button
              variant="accent"
              onPress={() => router.push('/(tabs)/approvals')}
            >
              Review leave
            </Button>
          </View>
        ))}

        {pendingOnDuty.slice(0, 3).map((od) => (
          <View key={od.id} style={styles.request}>
            <Text style={styles.requestTitle}>
              {od.employee
                ? `${od.employee.firstName} ${od.employee.lastName}`
                : 'Faculty Member'}
            </Text>
            <Text style={styles.detail}>
              On-Duty ({codeLabel(od.status)}) · {od.title} ·{' '}
              {shortDate(od.startDate)} to {shortDate(od.endDate)} (
              {od.totalDays}d)
            </Text>
            <Text style={styles.body} numberOfLines={2}>
              {od.venue}
            </Text>
            <Button variant="secondary" onPress={() => router.push('/on-duty')}>
              Sanction On-Duty
            </Button>
          </View>
        ))}

        <View style={styles.cardFooter}>
          <DataFreshness
            updatedAt={Math.max(
              leaveQueue.dataUpdatedAt || 0,
              onDutyQueue.dataUpdatedAt || 0,
            )}
            refreshing={leaveQueue.isFetching || onDutyQueue.isFetching}
          />
          <Button
            variant="secondary"
            onPress={() => router.push('/(tabs)/approvals')}
          >
            Open Approvals Queue
          </Button>
        </View>
      </View>

      {/* Department Attendance Breakdown */}
      <View style={styles.card}>
        <Text style={styles.heading}>Campus & Department Snapshot</Text>
        {summary.isPending ? (
          <Skeleton label="Loading campus summary" />
        ) : summary.isError ? (
          <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.error}>
              {summary.error.message}
            </Text>
            <Button variant="outline" onPress={() => void summary.refetch()}>
              Retry
            </Button>
          </View>
        ) : summary.isSuccess ? (
          <>
            <Text style={styles.detail}>
              Workload compliance: {summary.data.workload.normalLoadPercentage}%
              · Class coverage: {summary.data.continuity.coverageRate}% ·
              Doctorates: {summary.data.headcount.doctorates}
            </Text>
            {summary.data.attendance.departmentAverages.length > 0 ? (
              summary.data.attendance.departmentAverages.map((dept) => (
                <View key={dept.department} style={styles.deptRow}>
                  <Text style={styles.body}>{dept.department}</Text>
                  <Text style={styles.deptRate}>{dept.rate}% attendance</Text>
                </View>
              ))
            ) : (
              <Text style={styles.detail}>
                No department attendance averages recorded yet today.
              </Text>
            )}
          </>
        ) : null}
      </View>

      {/* Governance Quick Links & Notifications */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.grow}>
            <Text style={styles.heading}>Governance & Notices</Text>
            <Text style={styles.detail}>
              {unread.isSuccess
                ? `${unread.data} unread ${unread.data === 1 ? 'notification' : 'notifications'}`
                : 'Institutional updates and circulars'}
            </Text>
          </View>
          <Button
            variant="outline"
            onPress={() => router.push('/notifications')}
          >
            Inbox
          </Button>
        </View>
        <View style={styles.quickActions}>
          <Button
            variant="outline"
            onPress={() => router.push('/work-assignments')}
          >
            Work Delegation
          </Button>
          <Button variant="outline" onPress={() => router.push('/circulars')}>
            Circulars
          </Button>
          <Button variant="outline" onPress={() => router.push('/calendar')}>
            Academic Calendar
          </Button>
        </View>
      </View>

      {!live && (
        <Text style={styles.detail}>
          Sign in with an active Principal account to view live institutional
          data.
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
  request: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(15, 23, 42, 0.08)',
    gap: 6,
  },
  requestTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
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
  errorBox: {
    gap: 8,
  },
  emptyBox: {
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(15, 23, 42, 0.14)',
    alignItems: 'center',
    gap: 6,
  },
  centered: { textAlign: 'center' },
  deptRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(15, 23, 42, 0.06)',
  },
  deptRate: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.primary,
  },
  quickActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  grow: {
    flex: 1,
  },
});
