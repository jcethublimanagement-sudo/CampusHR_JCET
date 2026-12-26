import React, { useCallback, useEffect, useState } from 'react';
import { AppState, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ScreenContainer } from '../ui/ScreenContainer';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Skeleton } from '../ui/Skeleton';
import { DataFreshness } from '../ui/DataFreshness';
import { WebTopbar } from '../layout/WebTopbar';
import { WebPageHeader } from '../shared/WebPageHeader';
import { WebWelcomeBanner } from '../shared/WebWelcomeBanner';
import { WebMetricCard } from '../shared/WebMetricCard';
import { attendanceStatus } from '../attendance/AttendanceMonth';
import { useAuth } from '../../lib/auth-context';
import {
  campusClock,
  getHomeAttendance,
  getHomeBalances,
  getHomeNotifications,
  getHomeUnread,
  homeUnavailable,
} from '../../lib/home-api';
import { theme } from '../../lib/theme';

export function StaffHome() {
  const { user, accessToken } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [clock, setClock] = useState(() => campusClock());
  const attendanceDate = new Date().toISOString().slice(0, 10);

  const unavailable = (permission: string) =>
    homeUnavailable(user, accessToken, permission);

  const refresh = useCallback(() => {
    setClock(campusClock());
    void queryClient.invalidateQueries({ queryKey: ['home', user?.id] });
    void queryClient.invalidateQueries({
      queryKey: ['notifications', user?.id],
    });
  }, [queryClient, user?.id]);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  useEffect(() => {
    const interval = setInterval(() => setClock(campusClock()), 60_000);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      clearInterval(interval);
      listener.remove();
    };
  }, [refresh]);

  const attendance = useQuery({
    queryKey: ['home', user?.id, 'attendance', attendanceDate],
    queryFn: () => getHomeAttendance(user, accessToken, attendanceDate),
    enabled: !unavailable('attendance.read'),
    retry: false,
    staleTime: 30_000,
  });

  const balances = useQuery({
    queryKey: ['home', user?.id, 'balances', clock.year],
    queryFn: () => getHomeBalances(user, accessToken, clock.year),
    enabled: !unavailable('leave.read'),
    retry: false,
    staleTime: 30_000,
  });

  const unread = useQuery({
    queryKey: ['notifications', user?.id, 'unread'],
    queryFn: () => getHomeUnread(user, accessToken),
    enabled: !unavailable('notification.read'),
    retry: false,
    staleTime: 30_000,
  });

  const notifications = useQuery({
    queryKey: ['notifications', user?.id, 'preview'],
    queryFn: () => getHomeNotifications(user, accessToken),
    enabled: !unavailable('notification.read'),
    retry: false,
    staleTime: 30_000,
  });

  const greetingHour = Number(
    new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      hour12: false,
    }),
  );

  const displayName = user?.name || user?.email?.split('@')[0] || 'Staff';
  const casualBalance = balances.data?.find((b) => b.leaveType.code === 'CL');
  const refreshing = [attendance, balances, notifications].some(
    (q) => q.isRefetching,
  );

  return (
    <ScreenContainer
      testID="staff-home-screen"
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
      <WebTopbar breadcrumb="Dashboard" />

      <WebPageHeader
        title="Staff Workspace"
        subtitle="Attendance, leave balances, official requests and institutional notices."
      >
        <Button
          variant="secondary"
          accessibilityLabel="Refresh staff dashboard"
          onPress={refresh}
          style={styles.refreshButton}
        >
          <Icon name="refresh" color={theme.colors.primary} size={16} />
        </Button>
      </WebPageHeader>

      <WebWelcomeBanner
        title={`Good ${greetingHour < 12 ? 'morning' : greetingHour < 17 ? 'afternoon' : 'evening'}, ${displayName}`}
        subtitle={`Non-Teaching Staff · JCET Hubballi · ${clock.date}`}
      />

      <View style={styles.metricsGrid}>
        <View style={styles.metricsRow}>
          <WebMetricCard
            label="Today's Attendance"
            value={
              attendance.isSuccess
                ? attendance.data?.status
                  ? attendanceStatus[attendance.data.status].label
                  : 'Not punched'
                : '—'
            }
            detail={
              attendance.isSuccess && attendance.data?.checkIn
                ? `Checked in at ${new Date(attendance.data.checkIn).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}`
                : 'Tap to view or punch attendance'
            }
            icon="attendance"
            accentColor="#10B981"
            onPress={() => router.push('/(tabs)/attendance')}
          />
          <WebMetricCard
            label="Casual Leave (CL)"
            value={
              balances.isSuccess
                ? casualBalance?.remaining !== null &&
                  casualBalance?.remaining !== undefined
                  ? `${casualBalance.remaining}`
                  : '—'
                : '—'
            }
            detail={
              balances.isSuccess && casualBalance
                ? `${casualBalance.remaining ?? '—'} remaining · ${casualBalance.pending} pending`
                : 'View all leave balances'
            }
            icon="leave"
            accentColor="#0071E3"
            onPress={() => router.push('/(tabs)/leave')}
          />
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Quick Actions</Text>
        {(attendance.isPending || balances.isPending) && (
          <Skeleton label="Loading staff workspace" />
        )}
        {(attendance.isError || balances.isError) && (
          <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.error}>
              {attendance.error?.message ||
                balances.error?.message ||
                'Could not load staff summaries.'}
            </Text>
            <Button variant="outline" onPress={refresh}>
              Retry
            </Button>
          </View>
        )}
        <View style={styles.quickActions}>
          <Button
            variant="primary"
            onPress={() => router.push('/(tabs)/attendance')}
          >
            Attendance & Regularisation
          </Button>
          <Button
            variant="secondary"
            onPress={() => router.push('/(tabs)/leave')}
          >
            Apply / View Leave
          </Button>
          <Button variant="outline" onPress={() => router.push('/on-duty')}>
            Official On-Duty
          </Button>
          <Button
            variant="outline"
            onPress={() => router.push('/work-assignments')}
          >
            Assigned Tasks
          </Button>
          <Button variant="outline" onPress={() => router.push('/calendar')}>
            Academic Calendar
          </Button>
          <Button variant="outline" onPress={() => router.push('/circulars')}>
            Circulars
          </Button>
        </View>
        <DataFreshness
          updatedAt={Math.max(
            attendance.dataUpdatedAt || 0,
            balances.dataUpdatedAt || 0,
          )}
          refreshing={attendance.isFetching || balances.isFetching}
        />
      </View>

      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.grow}>
            <Text style={styles.heading}>Notifications</Text>
            <Text style={styles.detail}>
              {unread.isSuccess
                ? `${unread.data} unread ${unread.data === 1 ? 'notification' : 'notifications'}`
                : 'Institutional & approval updates'}
            </Text>
          </View>
          <Button
            variant="outline"
            onPress={() => router.push('/notifications')}
          >
            Open Inbox
          </Button>
        </View>
        {notifications.isSuccess && notifications.data.length === 0 && (
          <Text style={styles.detail}>No recent notifications.</Text>
        )}
        {notifications.isSuccess &&
          notifications.data.slice(0, 3).map((item) => (
            <View key={item.id} style={styles.notifRow}>
              <Text style={styles.notifTitle}>{item.title}</Text>
              <Text style={styles.detail} numberOfLines={2}>
                {item.body}
              </Text>
            </View>
          ))}
      </View>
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
  heading: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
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
  quickActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  notifRow: {
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(15, 23, 42, 0.08)',
    gap: 2,
  },
  notifTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  grow: {
    flex: 1,
  },
});
