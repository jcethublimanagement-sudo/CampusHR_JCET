import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  AppState,
  BackHandler,
  Modal,
  RefreshControl,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useReducedMotion } from 'react-native-reanimated';
import { useLocalSearchParams, usePathname } from 'expo-router';
import { useRouter } from 'expo-router';
import { useFocusEffect, useNavigation } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import {
  FacultyInitials,
  LeaveStatus,
  LeaveTypeBadge,
  OfficialDutyBadge,
  getLeaveBadgeTheme,
  leaveDates,
} from '../../components/leave/LeavePresentation';
import { Input } from '../../components/ui/Input';
import { ScreenContainer } from '../../components/ui/ScreenContainer';
import { LeaveApplyModal } from '../../components/leave/LeaveApplyModal';
import { useAuth } from '../../lib/auth-context';
import { canReadHome, campusClock, homeUnavailable } from '../../lib/home-api';
import { getSession } from '../../lib/session';
import {
  cancelLeaveRequest,
  getLeaveBalances,
  getLeaveRequests,
  getLeaveRequest,
  getLeaveTypes,
  uncertainLeaveWrite,
  type LeaveRequestDto,
} from '../../lib/leave-api';
import { CoveragePanel } from '../../components/substitution/CoveragePanel';
import { coverageUnavailable } from '../../lib/substitution-api';
import { WebPageHeader } from '../../components/shared/WebPageHeader';
import { getAppearance, subscribeAppearance, theme } from '../../lib/theme';
import { Skeleton } from '../../components/ui/Skeleton';
import { fetchOnDutyRequests } from '../../lib/on-duty-api';
import { useAccountRequests } from '../../lib/use-account-requests';
import { actsAsHod, isExecutiveRole } from '../../lib/roles';
import { CorrectionQueue } from '../../components/attendance/CorrectionQueue';
import {
  canReviewDepartmentCorrections,
  getDepartmentCorrections,
  type Correction,
} from '../../lib/attendance-api';
import { leaveCodeLabel } from '../../lib/format';

export default function LeaveScreen() {
  const { user, accessToken } = useAuth();
  return (
    <LeaveRecords
      key={user?.id ?? 'signed-out'}
      user={user}
      token={accessToken}
    />
  );
}

function LeaveRecords({
  user,
  token,
}: {
  user: ReturnType<typeof useAuth>['user'];
  token: string | null;
}) {
  useSyncExternalStore(subscribeAppearance, getAppearance, getAppearance);
  const styles = createStyles();
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const [showYear, setShowYear] = useState(false);
  const [search, setSearch] = useState('');
  const client = useQueryClient();
  const path = usePathname();
  const params = useLocalSearchParams<{
    personal?: string;
    category?: string;
  }>();
  const inApprovals = path.endsWith('/approvals');
  const unavailable = homeUnavailable(user, token, 'leave.read');
  const live = !!user && !!token && !token.startsWith('demo-');
  const hodApprover = live && actsAsHod(user) && user.departmentId !== null;
  const executiveApprover = live && isExecutiveRole(user);
  const approvals =
    (hodApprover || executiveApprover) &&
    canReadHome(user, 'leave.read') &&
    canReadHome(user, 'leave.approve');
  const [tab, setTab] = useState<'mine' | 'approvals' | 'coverage'>(
    inApprovals && approvals && params.personal !== '1' ? 'approvals' : 'mine',
  );
  const canCover = !coverageUnavailable(user, token);
  const [approvalCategory, setApprovalCategory] = useState<
    'LEAVE' | 'ATTENDANCE' | 'OOD'
  >(
    params.category === 'ATTENDANCE' || params.category === 'OOD'
      ? params.category
      : 'LEAVE',
  );
  const [approvalFilter, setApprovalFilter] = useState('PENDING');
  const [focusedCategory, setFocusedCategory] = useState<string | null>(null);
  const [overview, setOverview] = useState(
    inApprovals && params.personal !== '1' && !params.category,
  );
  // A new `category` link (e.g. from Home) opens that category. Adjusting state
  // during render when the param changes avoids an extra effect pass.
  const [linkedCategory, setLinkedCategory] = useState(params.category);
  if (params.category !== linkedCategory) {
    setLinkedCategory(params.category);
    if (
      params.category === 'LEAVE' ||
      params.category === 'ATTENDANCE' ||
      params.category === 'OOD'
    ) {
      setApprovalCategory(params.category);
      setOverview(false);
    }
  }
  // Pressing this screen's tab always lands on the approvals overview, not the
  // last category. (The path still names the previous tab when this fires, so
  // don't gate on it; the overview only renders on the Approvals tab anyway.)
  const navigation = useNavigation();
  useEffect(
    () => navigation.addListener('tabPress' as never, () => setOverview(true)),
    [navigation],
  );
  const [personalSection, setPersonalSection] = useState('balances');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('ALL');
  const [needle, setNeedle] = useState('');
  useEffect(() => {
    const timer = setTimeout(
      () => setNeedle(search.trim().toLocaleLowerCase()),
      220,
    );
    return () => clearTimeout(timer);
  }, [search]);
  // Android's back key returns to the approvals overview before leaving the tab.
  const isPastOverview =
    inApprovals && approvals && (tab !== 'approvals' || !overview);
  useFocusEffect(
    useCallback(() => {
      if (!isPastOverview) return;
      const listener = BackHandler.addEventListener('hardwareBackPress', () => {
        setApprovalFilter('PENDING');
        setLeaveTypeFilter('ALL');
        setSearch('');
        setTab('approvals');
        setOverview(true);
        return true;
      });
      return () => listener.remove();
    }, [isPastOverview]),
  );
  const canReviewAttendance = canReviewDepartmentCorrections(user, token);
  const [year, setYear] = useState(String(campusClock().year));
  const validYear = /^20\d{2}$/.test(year) || year === '2100';
  const [filter, setFilter] = useState('ALL');
  const [apply, setApply] = useState(false);
  const [cancel, setCancel] = useState<LeaveRequestDto | null>(null);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const types = useQuery({
    queryKey: ['leave', user?.id, 'types'],
    queryFn: () => getLeaveTypes(token),
    enabled: live && canReadHome(user, 'leave.read'),
  });

  const balances = useQuery({
    queryKey: ['leave', user?.id, 'balances', year],
    queryFn: () => getLeaveBalances(token, user!.employeeId!, Number(year)),
    enabled: !unavailable && validYear,
  });

  const mine = useQuery({
    queryKey: ['leave', user?.id, 'mine', year],
    queryFn: () =>
      getLeaveRequests(token, {
        employeeId: user!.employeeId!,
        year: Number(year),
      }),
    enabled: !unavailable && validYear,
  });

  const queue = useQuery({
    queryKey: ['leave', user?.id, 'awaiting', approvalFilter],
    queryFn: async () => {
      const records = await getLeaveRequests(
        token,
        approvalFilter === 'PENDING'
          ? { awaitingMe: true }
          : { status: approvalFilter },
      );
      if (
        records.some(
          (r) =>
            (approvalFilter === 'PENDING' &&
              r.employee.id === user?.employeeId) ||
            (hodApprover && r.department.id !== user?.departmentId) ||
            (approvalFilter === 'PENDING' &&
              (r.status !== 'PENDING' || !r.canDecide)),
        )
      )
        throw new Error(
          'The approval queue returned requests outside your scope or step.',
        );
      return records.filter((r) => r.employee.id !== user?.employeeId);
    },
    enabled: approvals,
  });

  const pendingCorrections = useQuery({
    queryKey: ['attendance-review', user?.id, 'pending-count'],
    queryFn: () => getDepartmentCorrections(user!, token!, 'PENDING'),
    enabled: canReviewAttendance && approvals && overview,
  });

  const canReviewOnDuty =
    canReadHome(user, 'on_duty.read') && canReadHome(user, 'on_duty.approve');
  const pendingOnDuty = useQuery({
    queryKey: ['on-duty', user?.id, 'pending-count'],
    queryFn: async () => {
      const { meta } = await fetchOnDutyRequests({
        view: 'approvals-queue',
        pageSize: 1,
      });
      if (!Number.isSafeInteger(meta?.total) || meta.total < 0)
        throw new Error('On-duty count could not be verified.');
      return meta.total;
    },
    enabled: approvals && overview && canReviewOnDuty,
    retry: false,
  });

  const { allowed: canDecideAccounts, query: accountRequests } =
    useAccountRequests();

  const refresh = useCallback(
    () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['account-requests', user?.id] }),
        client.invalidateQueries({ queryKey: ['leave', user?.id] }),
        client.invalidateQueries({ queryKey: ['coverage', user?.id] }),
        client.invalidateQueries({ queryKey: ['attendance-review', user?.id] }),
        client.invalidateQueries({ queryKey: ['on-duty', user?.id] }),
      ]),
    [client, user?.id],
  );

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => listener.remove();
  }, [refresh]);

  function changed(request?: LeaveRequestDto, submitted = false) {
    if (getSession().user?.id !== user?.id) return;
    void refresh();
    void client.invalidateQueries({ queryKey: ['home'] });
    void client.invalidateQueries({ queryKey: ['notifications'] });
    if (request)
      setNotice(
        request.status === 'PENDING'
          ? submitted
            ? `Leave request submitted. Waiting for ${request.pendingRole}.`
            : `Recommendation recorded. Waiting for ${request.pendingRole}.`
          : `Request ${request.status.toLowerCase()}.`,
      );
  }

  async function confirmCancel() {
    if (!cancel || busy.current || blocked === cancel.id) return;
    busy.current = true;
    setSending(true);
    setNotice('');
    try {
      const result = await cancelLeaveRequest(token, cancel.id);
      changed(result);
      setCancel(null);
    } catch (error) {
      if (uncertainLeaveWrite(error)) setBlocked(cancel.id);
      setNotice(
        uncertainLeaveWrite(error)
          ? 'Cancellation outcome unknown. Refresh request history before doing anything else.'
          : error instanceof Error
            ? error.message
            : 'Could not cancel request.',
      );
      void refresh();
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  async function checkCancellation() {
    if (!cancel || busy.current) return;
    busy.current = true;
    setSending(true);
    try {
      const record = await getLeaveRequest(token, cancel.id);
      if (record.employee.id !== user?.employeeId)
        throw new Error('Leave response belongs to another employee.');
      if (getSession().user?.id !== user?.id) return;
      setBlocked(null);
      if (record.status === 'CANCELLED') {
        changed(record);
        setCancel(null);
      } else {
        setCancel(record.status === 'PENDING' ? record : null);
        setNotice(
          record.status === 'PENDING'
            ? 'The request is still pending. You can try cancellation again.'
            : `Request is now ${record.status.toLowerCase()}.`,
        );
        void refresh();
      }
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : 'Could not check cancellation.',
      );
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  const applicableCodes =
    balances.data && balances.data.length > 0
      ? new Set(balances.data.map((b) => b.leaveType.code))
      : null;

  const activeTypes = (types.data ?? []).filter((type) => {
    if (!type.active) return false;
    if (applicableCodes) {
      return applicableCodes.has(type.code);
    }
    return true;
  });
  const openApply = () => {
    if (types.isSuccess && activeTypes.length > 0) setApply(true);
  };
  const records = tab === 'approvals' && approvals ? queue : mine;
  const personal = tab !== 'approvals' || !approvals;
  const visibleRecords = (records.data ?? []).filter((request) => {
    if (personal) return filter === 'ALL' || request.status === filter;
    if ((approvalCategory === 'OOD') !== isOfficialDuty(request)) return false;
    if (leaveTypeFilter !== 'ALL' && request.leaveType.code !== leaveTypeFilter)
      return false;
    return (
      !needle ||
      [
        request.employee.name,
        request.employee.employeeCode,
        request.leaveType.name,
        request.leaveType.code,
        request.department.name,
      ].some((value) => value.toLocaleLowerCase().includes(needle))
    );
  });

  if (approvals && tab === 'approvals' && overview) {
    const leavePending = queue.data?.filter(
      (request) => !isOfficialDuty(request),
    ).length;
    const dutyPending = queue.data?.filter(isOfficialDuty).length;
    const attendancePending = pendingCorrections.data?.meta.total;
    const hasTotal =
      queue.isSuccess &&
      (!canReviewAttendance || pendingCorrections.isSuccess) &&
      (!canReviewOnDuty || pendingOnDuty.isSuccess) &&
      (!canDecideAccounts || accountRequests.isSuccess);
    const count = (value: number | undefined, possiblyCapped = false) =>
      value === undefined ? '—' : `${value}${possiblyCapped ? '+' : ''}`;
    const capped = queue.data?.length === 500;
    const categories = [
      ...(canDecideAccounts
        ? [
            {
              id: 'ACCOUNTS' as const,
              name: 'Account requests',
              pending: count(accountRequests.data?.length),
            },
          ]
        : []),
      {
        id: 'LEAVE',
        name: 'Leave requests',
        pending: count(leavePending, capped),
      },
      ...(canReviewAttendance
        ? [
            {
              id: 'ATTENDANCE' as const,
              name: 'Attendance corrections',
              pending: count(attendancePending),
            },
          ]
        : []),
      {
        id: 'OOD',
        name: 'OOD / ODE',
        pending: count(dutyPending, capped),
      },
      ...(canReviewOnDuty
        ? [
            {
              id: 'ON_DUTY' as const,
              name: 'Official on-duty',
              pending: count(pendingOnDuty.data),
            },
          ]
        : []),
    ] as const;
    return (
      <ScreenContainer
        testID="approvals-overview"
        contentContainerStyle={styles.stack}
        refreshControl={
          <RefreshControl
            refreshing={
              queue.isRefetching ||
              pendingCorrections.isRefetching ||
              pendingOnDuty.isRefetching ||
              accountRequests.isRefetching
            }
            onRefresh={() => void refresh()}
            // Keep colours set: switching to a RefreshControl without them
            // sends Android an empty list and crashes SwipeRefreshLayout.
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
          />
        }
      >
        <Text style={styles.screenTitle} accessibilityRole="header">
          {user?.name ? `Hello, ${user.name}` : 'Approvals'}
        </Text>
        <View style={styles.summary}>
          <Text style={styles.summaryLabel}>Pending approvals</Text>
          <Text accessibilityLiveRegion="polite" style={styles.summaryCount}>
            {hasTotal
              ? count(
                  queue.data.length +
                    (attendancePending ?? 0) +
                    (pendingOnDuty.data ?? 0) +
                    (accountRequests.data?.length ?? 0),
                  capped,
                )
              : '—'}
          </Text>
        </View>
        {(queue.isError ||
          pendingCorrections.isError ||
          pendingOnDuty.isError ||
          accountRequests.isError) && (
          <View style={styles.stack}>
            <Text accessibilityRole="alert" style={styles.error}>
              Some approval counts are unavailable.
            </Text>
            <Button variant="secondary" onPress={() => void refresh()}>
              Retry counts
            </Button>
          </View>
        )}
        <View style={styles.balancesGrid}>
          {categories.map((category) => (
            <Pressable
              key={category.id}
              accessibilityRole="button"
              accessibilityLabel={`${category.name}, ${category.pending === '—' ? 'pending count unavailable' : `${category.pending} pending`}`}
              onFocus={() => setFocusedCategory(category.id)}
              onBlur={() => setFocusedCategory(null)}
              style={[
                styles.categoryCard,
                focusedCategory === category.id && styles.categoryFocus,
              ]}
              onPress={() => {
                if (category.id === 'ACCOUNTS') {
                  router.push('/account-requests');
                  return;
                }
                if (category.id === 'ON_DUTY') {
                  router.push('/on-duty');
                  return;
                }
                setApprovalCategory(category.id);
                setOverview(false);
              }}
            >
              <Text style={styles.sectionTitle}>{category.name}</Text>
              <Text style={styles.caption}>
                {category.pending} pending · Review ›
              </Text>
            </Pressable>
          ))}
        </View>
        {(canCover || !!user?.employeeId) && (
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            Quick actions
          </Text>
        )}
        <View style={styles.pillNavigation}>
          {!!user?.employeeId && canReadHome(user, 'leave.apply') && (
            <Button
              variant="secondary"
              onPress={() => {
                setPersonalSection('apply');
                setTab('mine');
                openApply();
              }}
            >
              Apply for leave
            </Button>
          )}
          {!!user?.employeeId && canReadHome(user, 'on_duty.apply') && (
            <Button variant="secondary" onPress={() => router.push('/on-duty')}>
              Report official duty
            </Button>
          )}
          {canCover && (
            <Button variant="secondary" onPress={() => setTab('coverage')}>
              Class coverage
            </Button>
          )}
          {!!user?.employeeId && (
            <Button
              variant="secondary"
              onPress={() => {
                setPersonalSection('balances');
                setTab('mine');
              }}
            >
              My leave
            </Button>
          )}
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer
      testID="leave-screen"
      refreshControl={
        <RefreshControl
          refreshing={records.isRefetching || pendingCorrections.isRefetching}
          onRefresh={() => void refresh()}
          tintColor={theme.colors.primary}
          colors={[theme.colors.primary]}
        />
      }
      contentContainerStyle={styles.stack}
    >
      {!personal && (
        <View style={styles.stack}>
          <Button
            variant="text"
            style={styles.backButton}
            onPress={() => {
              setApprovalFilter('PENDING');
              setLeaveTypeFilter('ALL');
              setSearch('');
              setOverview(true);
            }}
          >
            ‹ Back to approvals
          </Button>
          <Text accessibilityRole="header" style={styles.screenTitle}>
            {approvalCategory === 'ATTENDANCE'
              ? 'Attendance Corrections'
              : approvalCategory === 'OOD'
                ? 'Official Duty Requests'
                : 'Leave Requests'}
          </Text>
        </View>
      )}
      {personal && (
        <WebPageHeader
          title={tab === 'coverage' ? 'Class coverage' : 'My Leave'}
          subtitle={
            tab === 'coverage'
              ? undefined
              : 'Balances, applications and request history.'
          }
        >
          <View style={styles.headerActions}>
            {personal &&
              personalSection === 'apply' &&
              canReadHome(user, 'leave.apply') && (
                <Button
                  variant="accent"
                  accessibilityLabel="Apply for New Leave"
                  disabled={!types.isSuccess || activeTypes.length === 0}
                  onPress={() => setApply(true)}
                  style={styles.applyButton}
                >
                  Apply for leave
                </Button>
              )}
            <Button
              variant="secondary"
              accessibilityLabel="Refresh leave"
              onPress={() => void refresh()}
              style={styles.refreshButton}
            >
              <Icon name="refresh" color={theme.colors.primary} size={16} />
            </Button>
          </View>
        </WebPageHeader>
      )}

      {!live && (
        <Text style={styles.subtitle}>
          Sign in with a real account to view leave records. Demo leave actions
          are unavailable here.
        </Text>
      )}

      {personal && (approvals || canCover) && (
        <View style={styles.pillNavigation}>
          {approvals && personal && (
            <Button
              variant={
                tab === (personal ? 'approvals' : 'mine')
                  ? 'primary'
                  : 'secondary'
              }
              accessibilityLabel={
                personal ? 'Department Approvals' : 'My Leave Records'
              }
              onPress={() => {
                setOverview(true);
                setApprovalFilter('PENDING');
                setTab('approvals');
              }}
              style={styles.navPill}
            >
              {personal ? 'Department approvals' : 'My leave'}
            </Button>
          )}
          {canCover && (
            <Button
              variant={tab === 'coverage' ? 'primary' : 'secondary'}
              onPress={() =>
                setTab(
                  tab === 'coverage'
                    ? inApprovals
                      ? 'approvals'
                      : 'mine'
                    : 'coverage',
                )
              }
              style={styles.navPill}
            >
              {tab === 'coverage'
                ? inApprovals
                  ? 'Back to approvals'
                  : 'Back to my leave'
                : 'Class coverage'}
            </Button>
          )}
        </View>
      )}

      {tab === 'coverage' && canCover ? (
        <CoveragePanel user={user!} token={token!} />
      ) : (
        <>
          {!!notice && !cancel && (
            <View style={styles.notice}>
              <Text accessibilityLiveRegion="polite" style={styles.noticeText}>
                {notice}
              </Text>
            </View>
          )}

          {personal ? (
            <>
              {!!unavailable && (
                <Text style={styles.subtitle}>{unavailable}</Text>
              )}
              {!unavailable && (
                <>
                  <SegmentedControl
                    label="My leave"
                    options={[
                      { value: 'balances', label: 'Balances' },
                      ...(canReadHome(user, 'leave.apply')
                        ? [{ value: 'apply', label: 'Apply' }]
                        : []),
                      { value: 'requests', label: 'My Requests' },
                    ]}
                    value={personalSection}
                    onChange={(section) => {
                      setPersonalSection(section);
                      if (section === 'apply') openApply();
                    }}
                  />
                  {personalSection !== 'apply' && (
                    <View style={styles.balanceSection}>
                      <View style={styles.row}>
                        <Text
                          accessibilityRole="header"
                          style={[styles.sectionTitle, styles.grow]}
                        >
                          {personalSection === 'balances'
                            ? 'Leave balances'
                            : 'Request year'}{' '}
                          · {year}
                        </Text>
                        <Button
                          variant="secondary"
                          onPress={() => setShowYear(!showYear)}
                          accessibilityLabel={
                            showYear
                              ? 'Hide leave year control'
                              : 'Change leave year'
                          }
                        >
                          {showYear ? 'Done' : 'Year'}
                        </Button>
                      </View>

                      {showYear && (
                        <Input
                          label="Leave year"
                          value={year}
                          onChangeText={setYear}
                          keyboardType="number-pad"
                          error={
                            !validYear
                              ? 'Choose a year from 2000 to 2100.'
                              : undefined
                          }
                        />
                      )}

                      {!validYear && !showYear && (
                        <Text style={styles.error}>
                          Choose a year from 2000 to 2100.
                        </Text>
                      )}

                      {personalSection === 'balances' &&
                        validYear &&
                        balances.isPending && (
                          <Skeleton label="Loading leave balances" />
                        )}

                      {personalSection === 'balances' &&
                        (balances.isError ? (
                          <View style={styles.queueTools}>
                            <Text
                              accessibilityRole="alert"
                              style={styles.error}
                            >
                              Leave balances could not be loaded.
                            </Text>
                            <Button
                              variant="secondary"
                              onPress={() => void balances.refetch()}
                            >
                              Retry balances
                            </Button>
                          </View>
                        ) : (
                          validYear &&
                          balances.isSuccess && (
                            <View style={styles.balancesGrid}>
                              {balances.data.length === 0 && (
                                <Text style={styles.subtitle}>
                                  No leave balances for this year.
                                </Text>
                              )}
                              {balances.data.map((balance) => {
                                const badgeTheme = getLeaveBadgeTheme(
                                  balance.leaveType.code,
                                );
                                const isPolicy =
                                  balance.entitled === null ||
                                  balance.remaining === null;

                                return (
                                  <View
                                    key={balance.leaveType.code}
                                    style={[
                                      styles.balanceCard,
                                      fontScale > 1.3 &&
                                        styles.balanceCardLarge,
                                      {
                                        borderLeftWidth: 4,
                                        borderLeftColor: badgeTheme.ink,
                                      },
                                    ]}
                                  >
                                    <View style={styles.balanceHeader}>
                                      <LeaveTypeBadge
                                        code={balance.leaveType.code}
                                      />
                                      {!balance.active && (
                                        <Text style={styles.inactiveTag}>
                                          Inactive
                                        </Text>
                                      )}
                                    </View>

                                    <Text style={styles.balanceName}>
                                      {balance.leaveType.name}
                                    </Text>

                                    <Text
                                      style={[
                                        styles.balanceValue,
                                        {
                                          color: isPolicy
                                            ? '#6E6E73'
                                            : badgeTheme.ink,
                                        },
                                      ]}
                                    >
                                      {balance.remaining === null
                                        ? 'As per policy'
                                        : balance.remaining}
                                    </Text>

                                    <View style={styles.balanceStats}>
                                      {balance.remaining !== null && (
                                        <Text style={styles.statLine}>
                                          Remaining
                                        </Text>
                                      )}
                                      <Text style={styles.statLine}>
                                        {balance.entitled !== null
                                          ? `${balance.entitled} entitled`
                                          : 'No fixed entitlement'}
                                      </Text>
                                      <Text style={styles.statLine}>
                                        {balance.used} used
                                        {balance.pending > 0
                                          ? ` · ${balance.pending} pending`
                                          : ''}
                                        {balance.carriedIn > 0
                                          ? ` · ${balance.carriedIn} carried`
                                          : ''}
                                      </Text>
                                    </View>
                                  </View>
                                );
                              })}
                            </View>
                          )
                        ))}
                    </View>
                  )}

                  {types.isError && (
                    <Text accessibilityRole="alert" style={styles.error}>
                      Leave types unavailable. {types.error.message}
                    </Text>
                  )}

                  {types.isSuccess && activeTypes.length === 0 && (
                    <Text style={styles.subtitle}>
                      No active leave types are available.
                    </Text>
                  )}

                  {personalSection === 'apply' && types.isPending && (
                    <Skeleton label="Loading leave types" />
                  )}

                  {personalSection === 'apply' &&
                    types.isSuccess &&
                    activeTypes.length > 0 && (
                      <Text style={styles.subtitle}>
                        Use “Apply for leave” above to start a request, then
                        follow it in My Requests.
                      </Text>
                    )}

                  {personalSection === 'requests' && (
                    <View style={styles.requestHeading}>
                      <Text
                        accessibilityRole="header"
                        style={styles.sectionTitle}
                      >
                        Your requests
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.filterScroll}
                      >
                        <View style={styles.personalFilters}>
                          <SegmentedControl
                            label="Filter your leave requests"
                            options={[
                              { value: 'ALL', label: 'All' },
                              { value: 'PENDING', label: 'Pending' },
                              { value: 'APPROVED', label: 'Approved' },
                              { value: 'REJECTED', label: 'Rejected' },
                              { value: 'CANCELLED', label: 'Cancelled' },
                            ]}
                            value={filter}
                            onChange={setFilter}
                          />
                        </View>
                      </ScrollView>
                    </View>
                  )}
                </>
              )}
            </>
          ) : (
            <View style={styles.queueTools}>
              <SegmentedControl
                label="Filter department requests"
                options={[
                  { value: 'PENDING', label: 'Pending' },
                  { value: 'APPROVED', label: 'Approved' },
                  { value: 'REJECTED', label: 'Rejected' },
                ]}
                value={approvalFilter}
                onChange={setApprovalFilter}
              />
              {approvalCategory !== 'ATTENDANCE' && queue.isSuccess && (
                <Text style={styles.caption} accessibilityLiveRegion="polite">
                  {visibleRecords.length}{' '}
                  {visibleRecords.length === 1 ? 'request' : 'requests'}
                </Text>
              )}
              <Input
                label="Search requests"
                placeholder={
                  approvalCategory === 'ATTENDANCE'
                    ? 'Faculty name or date'
                    : 'Faculty name or leave type'
                }
                value={search}
                onChangeText={setSearch}
              />
              {approvalCategory === 'LEAVE' && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <SegmentedControl
                    label="Leave type"
                    value={leaveTypeFilter}
                    onChange={setLeaveTypeFilter}
                    options={[
                      { value: 'ALL', label: 'All types' },
                      ...(types.data ?? [])
                        .filter((type) => !['OOD', 'ODE'].includes(type.code))
                        .map((type) => ({
                          value: type.code,
                          label: leaveCodeLabel(type.code),
                        })),
                    ]}
                  />
                </ScrollView>
              )}
            </View>
          )}

          {/* Request List */}
          {!personal && approvals && approvalCategory === 'ATTENDANCE'
            ? canReviewAttendance && (
                <CorrectionQueue
                  key={approvalFilter}
                  user={user!}
                  token={token!}
                  status={approvalFilter as Correction['status']}
                  search={needle}
                />
              )
            : ((!personal && approvals) ||
                (!unavailable &&
                  validYear &&
                  personalSection === 'requests')) && (
                <View style={styles.requestList}>
                  {records.isPending && (
                    <Skeleton label="Loading leave requests" />
                  )}
                  {records.isError ? (
                    <View style={styles.stack}>
                      <Text accessibilityRole="alert" style={styles.error}>
                        Requests unavailable. {records.error.message}
                      </Text>
                      <Button
                        variant="secondary"
                        onPress={() => void refresh()}
                      >
                        Retry requests
                      </Button>
                    </View>
                  ) : (
                    records.isSuccess && (
                      <>
                        {visibleRecords.length === 0 && (
                          <View style={styles.empty}>
                            <Icon
                              name="leave"
                              color={theme.colors.violet}
                              size={32}
                            />
                            <Text style={styles.sectionTitle}>
                              {search.trim() && !personal
                                ? 'No matching requests'
                                : !personal && approvalFilter === 'PENDING'
                                  ? 'No requests awaiting your recommendation.'
                                  : personal
                                    ? 'No requests here yet'
                                    : 'You’re up to date'}
                            </Text>
                            <Text style={styles.subtitle}>
                              {search.trim() && !personal
                                ? 'Try a different faculty name or leave type.'
                                : !personal && approvalFilter === 'PENDING'
                                  ? 'New requests appear here when staff send them.'
                                  : personal
                                    ? 'Your leave requests will appear here for this selection.'
                                    : 'No department requests match this status.'}
                            </Text>
                          </View>
                        )}
                        {records.data.length === 500 && (
                          <Text style={styles.caption}>
                            Showing the newest 500 matching requests. Older
                            records may be omitted by the API.
                          </Text>
                        )}
                        {visibleRecords.map((request) => {
                          const duty = isOfficialDuty(request);
                          const latestDecision = request.decisions.reduce<
                            (typeof request.decisions)[number] | undefined
                          >(
                            (latest, entry) =>
                              !latest || entry.step > latest.step
                                ? entry
                                : latest,
                            undefined,
                          );
                          return (
                            <View key={request.id} style={styles.requestRow}>
                              {!personal && (
                                <FacultyInitials name={request.employee.name} />
                              )}
                              <View style={styles.requestBody}>
                                <View style={styles.requestMeta}>
                                  <LeaveTypeBadge
                                    code={request.leaveType.code}
                                  />
                                  <Text
                                    style={[styles.requestTitle, styles.grow]}
                                  >
                                    {personal
                                      ? request.leaveType.name
                                      : request.employee.name}
                                  </Text>
                                  <LeaveStatus status={request.status} />
                                </View>
                                {!personal && (
                                  <Text style={styles.caption}>
                                    {request.department.code} ·{' '}
                                    {request.employee.employeeCode}
                                  </Text>
                                )}
                                {duty && (
                                  <View style={styles.officialDutyNote}>
                                    <OfficialDutyBadge />
                                    {!!request.dutyType && (
                                      <Text style={styles.dutyDetail}>
                                        {request.dutyType}
                                        {request.organisation
                                          ? ` · ${request.organisation}`
                                          : ''}
                                      </Text>
                                    )}
                                  </View>
                                )}
                                <Text style={styles.text}>
                                  {leaveDates(
                                    request.startDate,
                                    request.endDate,
                                  )}{' '}
                                  · {request.days}{' '}
                                  {request.days === 1 ? 'day' : 'days'}
                                  {request.halfDay
                                    ? ` · ${request.halfDay === 'FIRST' ? 'First' : 'Second'} half`
                                    : ''}
                                </Text>
                                <Text style={styles.caption}>
                                  {request.reason}
                                </Text>
                                {!personal &&
                                  request.status !== 'PENDING' &&
                                  latestDecision && (
                                    <View style={styles.decisionMeta}>
                                      <Text style={styles.caption}>
                                        {latestDecision.decidedBy ||
                                          latestDecision.role}{' '}
                                        ·{' '}
                                        {new Date(
                                          latestDecision.decidedAt,
                                        ).toLocaleDateString()}
                                      </Text>
                                      {request.status === 'REJECTED' &&
                                        !!latestDecision.note && (
                                          <Text style={styles.text}>
                                            {latestDecision.note}
                                          </Text>
                                        )}
                                    </View>
                                  )}
                                {request.coverageRequired && (
                                  <View style={styles.coverageRequiredBadge}>
                                    <Text style={styles.coverageRequiredText}>
                                      Coverage required
                                    </Text>
                                  </View>
                                )}
                                {!!request.pendingRole && personal && (
                                  <Text style={styles.caption}>
                                    Waiting for: {request.pendingRole}
                                  </Text>
                                )}
                                <View style={styles.rowActions}>
                                  <Button
                                    variant="secondary"
                                    onPress={() =>
                                      router.push({
                                        pathname: '/leave/[id]',
                                        params: { id: request.id },
                                      })
                                    }
                                  >
                                    {personal
                                      ? 'View details'
                                      : request.status === 'PENDING'
                                        ? 'Review request ›'
                                        : 'View decision ›'}
                                  </Button>
                                  {personal &&
                                    request.status === 'PENDING' &&
                                    canReadHome(user, 'leave.cancel') && (
                                      <Button
                                        variant="secondary"
                                        accessibilityLabel="Cancel Request"
                                        onPress={() => setCancel(request)}
                                      >
                                        Cancel request
                                      </Button>
                                    )}
                                </View>
                              </View>
                            </View>
                          );
                        })}
                      </>
                    )
                  )}
                </View>
              )}

          {cancel && (
            <Modal
              visible
              transparent
              animationType={reduceMotion ? 'none' : 'fade'}
              onRequestClose={() => {
                if (!sending) setCancel(null);
              }}
            >
              <View style={styles.cancelOverlay}>
                <SafeAreaView
                  edges={['bottom']}
                  style={styles.cancelPanel}
                  accessibilityViewIsModal
                >
                  <ScrollView contentContainerStyle={styles.cancelContent}>
                    <Text style={styles.sectionTitle}>
                      Cancel leave for{' '}
                      {leaveDates(cancel.startDate, cancel.endDate)}?
                    </Text>
                    <Text style={styles.subtitle}>
                      Only a pending request can be cancelled.
                    </Text>
                    {!!notice && (
                      <Text
                        accessibilityLiveRegion="polite"
                        style={styles.text}
                      >
                        {notice}
                      </Text>
                    )}
                    {blocked === cancel.id && (
                      <Button
                        onPress={() => void checkCancellation()}
                        disabled={sending}
                        accessibilityLabel="Check cancellation status"
                      >
                        Check cancellation status
                      </Button>
                    )}
                    <Button
                      variant="danger"
                      accessibilityLabel="Confirm cancellation"
                      onPress={() => void confirmCancel()}
                      loading={sending}
                      disabled={sending || blocked === cancel.id}
                    >
                      Confirm cancellation
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={sending}
                      onPress={() => setCancel(null)}
                    >
                      Keep request
                    </Button>
                  </ScrollView>
                </SafeAreaView>
              </View>
            </Modal>
          )}
        </>
      )}

      {!!user && (
        <LeaveApplyModal
          visible={apply}
          onClose={() => setApply(false)}
          onSuccess={(request, source) => {
            if (source === 'existing') {
              changed();
              setNotice(
                `Matching leave request already recorded · ${request.status.toLowerCase()}. Review the existing record before starting another request.`,
              );
            } else changed(request, true);
          }}
          token={token}
          currentUser={{
            id: user.employeeId ?? '',
            name: user.name,
            employeeCode: user.employeeCode,
            role: user.role,
          }}
          leaveTypes={activeTypes}
          balances={balances.data ?? []}
        />
      )}
    </ScreenContainer>
  );
}

function isOfficialDuty(request: LeaveRequestDto) {
  return ['OOD', 'ODE'].includes(request.leaveType.code);
}

const createStyles = () =>
  StyleSheet.create({
    backButton: { alignSelf: 'flex-start', paddingHorizontal: 0 },
    screenTitle: { fontSize: 24, fontWeight: '600', color: theme.colors.ink },
    summary: {
      backgroundColor: theme.colors.primary,
      borderRadius: theme.radius.card,
      padding: 16,
      gap: 8,
    },
    summaryLabel: {
      fontSize: 14,
      fontWeight: '600',
      color: theme.colors.onHero,
    },
    summaryCount: {
      fontSize: 28,
      fontWeight: '600',
      color: theme.colors.onHero,
    },
    categoryFocus: {
      outlineWidth: 2,
      outlineStyle: 'solid',
      outlineColor: theme.colors.focus,
      outlineOffset: 2,
    },
    categoryCard: {
      flexGrow: 1,
      flexBasis: '46%',
      padding: 12,
      gap: 8,
      minHeight: 44,
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radius.card,
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
    stack: { gap: 12, paddingBottom: 24 },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    applyButton: {
      paddingHorizontal: 16,
      minHeight: 44,
      borderRadius: 8,
    },
    refreshButton: {
      width: 44,
      minHeight: 44,
      paddingHorizontal: 0,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 8,
    },
    pillNavigation: {
      flexWrap: 'wrap',
      flexDirection: 'row',
      gap: 8,
    },
    navPill: {
      borderRadius: theme.radius.control,
      paddingHorizontal: 12,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
    grow: { flex: 1 },
    subtitle: {
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textSecondary,
    },
    sectionTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: theme.colors.ink,
    },
    text: {
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.ink,
    },
    caption: {
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textSecondary,
    },
    error: {
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.errorInk,
    },
    balanceSection: { gap: 14 },
    balancesGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 12,
    },
    balanceCard: {
      flexGrow: 1,
      flexBasis: '46%',
      gap: 8,
      padding: 16,
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radius.card,
      borderWidth: 1,
      borderColor: theme.colors.border,
      shadowColor: '#0F172A',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 3,
      elevation: 2,
    },
    balanceCardLarge: { flexBasis: '100%' },
    balanceHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    balanceName: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.ink,
    },
    balanceValue: {
      fontSize: 22,
      fontWeight: '800',
      color: theme.colors.ink,
      fontVariant: ['tabular-nums'],
      marginTop: 2,
    },
    balanceStats: {
      gap: 3,
      marginTop: 4,
    },
    statLine: {
      fontSize: 12,
      color: theme.colors.textSecondary,
      lineHeight: 16,
    },
    inactiveTag: {
      fontSize: 12,
      color: theme.colors.textSecondary,
      fontStyle: 'italic',
    },
    officialDutyNote: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
      marginVertical: 2,
    },
    dutyDetail: {
      fontSize: 12,
      color: '#0F766E',
      fontWeight: '500',
    },
    coverageRequiredBadge: {
      alignSelf: 'flex-start',
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: '#FEF3C7',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: '#FDE68A',
      marginTop: 2,
    },
    coverageRequiredText: {
      fontSize: 12,
      fontWeight: '600',
      color: '#B45309',
    },
    requestHeading: { gap: 10, paddingTop: 10 },
    filterScroll: { flexGrow: 1 },
    personalFilters: { minWidth: 320, flex: 1 },
    queueTools: { gap: 8 },
    requestList: {
      gap: 0,
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radius.card,
      borderWidth: 1,
      borderColor: theme.colors.border,
      paddingHorizontal: 16,
      shadowColor: '#0F172A',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 3,
      elevation: 2,
    },
    requestRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 14,
      paddingVertical: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    requestBody: { flex: 1, gap: 6 },
    decisionMeta: { gap: 4 },
    requestMeta: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      alignItems: 'center',
    },
    requestTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: theme.colors.ink,
    },
    rowActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      justifyContent: 'flex-end',
      marginTop: 6,
    },
    empty: { gap: 12, paddingVertical: 32, alignItems: 'center' },
    notice: {
      backgroundColor: theme.colors.blueContainer,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: '#DBEAFE',
      padding: 14,
    },
    noticeText: {
      fontSize: 13,
      color: theme.colors.primary,
      lineHeight: 18,
    },
    cancelPanel: {
      width: '100%',
      maxWidth: theme.sizes.contentMax,
      maxHeight: '90%',
      alignSelf: 'center',
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
    },
    cancelOverlay: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: theme.colors.scrim,
    },
    cancelContent: { padding: 20, gap: 14 },
  });
