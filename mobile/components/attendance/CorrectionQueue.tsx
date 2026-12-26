import React, { useRef, useState, useSyncExternalStore } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  canDecideCorrection,
  decideDepartmentCorrection,
  getDepartmentCorrections,
  getCorrectionAttendance,
  type Correction,
  type DepartmentCorrection,
} from '../../lib/attendance-api';
import {
  SafeAreaProvider,
  SafeAreaView,
  initialWindowMetrics,
} from 'react-native-safe-area-context';
import { confirmAction } from '../../lib/dialogs';
import type { AuthUser } from '../../lib/session';
import { getAppearance, subscribeAppearance, theme } from '../../lib/theme';
import { attendanceStatus } from './AttendanceMonth';
import { FacultyInitials, LeaveStatus } from '../leave/LeavePresentation';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Skeleton } from '../ui/Skeleton';

const time = (value: string | null) =>
  value
    ? new Date(value).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'Not recorded';

function attendanceText(
  status: keyof typeof attendanceStatus,
  start: string | null,
  end: string | null,
) {
  return `${attendanceStatus[status].label} · In: ${time(start)} · Out: ${time(end)}`;
}

function CorrectionFacts({
  record,
  user,
  token,
}: {
  record: DepartmentCorrection;
  user: AuthUser;
  token: string;
}) {
  const styles = useQueueStyles();
  const current = useQuery({
    queryKey: [
      'attendance-review',
      user.id,
      'record',
      record.employeeId,
      record.date,
      record.attendance,
    ],
    queryFn: () => getCorrectionAttendance(user, token, record),
    enabled: record.status === 'PENDING',
  });
  const existing = current.data;
  const currentText =
    record.status !== 'PENDING'
      ? 'Original attendance was not included in the decision history.'
      : current.isError
        ? 'Could not load the current record.'
        : current.isPending
          ? 'Loading current record…'
          : existing
            ? attendanceText(
                existing.status,
                existing.checkIn,
                existing.checkOut,
              )
            : 'No attendance record';
  return (
    <View style={styles.stack}>
      <View style={styles.comparison}>
        <Text style={styles.title}>Existing attendance</Text>
        <Text style={styles.body}>{currentText}</Text>
        {current.isError && (
          <Button variant="secondary" onPress={() => void current.refetch()}>
            Retry record
          </Button>
        )}
      </View>
      <View style={styles.comparison}>
        <Text style={styles.title}>Requested correction</Text>
        <Text style={styles.body}>
          {attendanceText(
            record.requestedStatus,
            record.requestedCheckIn,
            record.requestedCheckOut,
          )}
        </Text>
      </View>
      <Text style={styles.body}>{record.reason}</Text>
      {!!record.reviewNote && (
        <Text style={styles.body}>Decision note: {record.reviewNote}</Text>
      )}
      {!!record.reviewedAt && (
        <Text style={styles.body}>
          Reviewed {new Date(record.reviewedAt).toLocaleDateString()}
        </Text>
      )}
    </View>
  );
}

export function CorrectionQueue({
  user,
  token,
  status,
  search,
}: {
  user: AuthUser;
  token: string;
  status: Correction['status'];
  search: string;
}) {
  const styles = useQueueStyles();
  const client = useQueryClient();
  const [showFilters, setShowFilters] = useState(false);
  const [dates, setDates] = useState({ from: '', to: '' });
  const [draftDates, setDraftDates] = useState(dates);
  const invalidDates =
    [draftDates.from, draftDates.to].some((date) => date && !validDate(date)) ||
    Boolean(
      draftDates.from && draftDates.to && draftDates.from > draftDates.to,
    );
  const [focused, setFocused] = useState<string | null>(null);
  const [selected, setSelected] = useState<DepartmentCorrection | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const queue = useInfiniteQuery({
    queryKey: ['attendance-review', user.id, 'queue', status],
    queryFn: ({ pageParam }) =>
      getDepartmentCorrections(user, token, status, pageParam),
    initialPageParam: 1,
    getNextPageParam: ({ meta }) =>
      meta.page < meta.totalPages ? meta.page + 1 : undefined,
  });
  const records = (queue.data?.pages.flatMap((page) => page.data) ?? []).filter(
    (record) => {
      const date = record.date.slice(0, 10);
      if ((dates.from && date < dates.from) || (dates.to && date > dates.to))
        return false;
      const { firstName, lastName, employeeCode } = record.employee;
      return `${firstName} ${lastName} ${employeeCode} ${record.reason} ${record.date.slice(0, 10)}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase());
    },
  );

  async function decide(
    record: DepartmentCorrection,
    decision: 'APPROVED' | 'REJECTED',
  ) {
    if (locked.current) return;
    locked.current = true;
    setSaving(true);
    setError('');
    const label = decision === 'APPROVED' ? 'Approve' : 'Reject';
    try {
      if (!(await confirmAction(`${label} correction?`, record.reason, label)))
        return;
      await decideDepartmentCorrection(user, token, record, decision, note);
      setSelected(null);
    } catch {
      setError(
        'The decision could not be confirmed. Check the request status before trying again.',
      );
      setSelected(null);
    } finally {
      await client.invalidateQueries({
        queryKey: ['attendance-review', user.id],
      });
      locked.current = false;
      setSaving(false);
    }
  }

  const review =
    selected && records.find((record) => record.id === selected.id);
  return (
    <View style={styles.stack}>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.body}>
          {error}
        </Text>
      )}
      {queue.isPending && <Skeleton label="Loading attendance requests" />}
      {!review && (
        <Button
          variant="secondary"
          style={styles.filterButton}
          onPress={() => {
            setDraftDates(dates);
            setShowFilters(true);
          }}
        >
          Filter by date
        </Button>
      )}
      {!!(dates.from || dates.to) && !review && (
        <Text style={styles.body}>
          {dates.from || 'Any start date'} to {dates.to || 'Any end date'}
        </Text>
      )}
      <Modal
        visible={showFilters}
        transparent
        animationType="none"
        onRequestClose={() => setShowFilters(false)}
      >
        <KeyboardAvoidingView
          style={styles.overlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View accessibilityViewIsModal style={styles.sheet}>
            <Text accessibilityRole="header" style={styles.title}>
              Attendance date range
            </Text>
            <Input
              label="Start date"
              placeholder="YYYY-MM-DD"
              value={draftDates.from}
              onChangeText={(from) => setDraftDates({ ...draftDates, from })}
            />
            <Input
              label="End date"
              placeholder="YYYY-MM-DD"
              value={draftDates.to}
              onChangeText={(to) => setDraftDates({ ...draftDates, to })}
            />
            {invalidDates && (
              <Text accessibilityRole="alert" style={styles.body}>
                Enter valid dates in start-to-end order.
              </Text>
            )}
            <View style={styles.row}>
              <Button
                disabled={invalidDates}
                onPress={() => {
                  setDates(draftDates);
                  setShowFilters(false);
                }}
              >
                Apply dates
              </Button>
              <Button
                variant="outline"
                onPress={() => {
                  setDates({ from: '', to: '' });
                  setShowFilters(false);
                }}
              >
                Clear dates
              </Button>
              <Button variant="secondary" onPress={() => setShowFilters(false)}>
                Cancel
              </Button>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      {queue.isError && (
        <View style={styles.stack}>
          <Text accessibilityRole="alert" style={styles.body}>
            Attendance requests could not be loaded.
          </Text>
          <Button variant="secondary" onPress={() => void queue.refetch()}>
            Retry requests
          </Button>
        </View>
      )}
      {queue.data && !review && (
        <Text style={styles.body}>
          {queue.data.pages[0].meta.total} {status.toLowerCase()} requests
        </Text>
      )}
      {queue.isSuccess && !records.length && (
        <Text style={styles.body}>
          No matching attendance requests on the loaded pages.
        </Text>
      )}
      {records.map((record) => {
        const name = `${record.employee.firstName} ${record.employee.lastName}`;
        return (
          <View key={record.id} style={styles.card}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Review attendance request from ${name}`}
              onPress={() => {
                setSelected(record);
                setNote('');
                setError('');
              }}
              onFocus={() => setFocused(record.id)}
              onBlur={() => setFocused(null)}
              style={[
                styles.row,
                focused === record.id && Platform.OS === 'web' && styles.focus,
              ]}
            >
              <FacultyInitials name={name} />
              <View style={styles.identity}>
                <Text style={styles.title}>{name}</Text>
                <Text style={styles.body}>
                  {record.employee.department.name}
                </Text>
                <Text style={styles.body}>
                  {record.date.slice(0, 10)} · Review ›
                </Text>
              </View>
              <LeaveStatus status={record.status} />
            </Pressable>
            <CorrectionFacts record={record} user={user} token={token} />
          </View>
        );
      })}
      {review && (
        <Modal
          visible
          animationType="none"
          onRequestClose={() => {
            if (!saving) setSelected(null);
          }}
        >
          <SafeAreaProvider initialMetrics={initialWindowMetrics}>
            <SafeAreaView accessibilityViewIsModal style={styles.reviewScreen}>
              <KeyboardAvoidingView
                style={styles.reviewScreen}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
              >
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.reviewContent}
                >
                  <Button
                    variant="text"
                    style={styles.filterButton}
                    disabled={saving}
                    onPress={() => setSelected(null)}
                  >
                    ‹ Back to attendance requests
                  </Button>
                  <Text accessibilityRole="header" style={styles.reviewTitle}>
                    Attendance review
                  </Text>
                  <View style={styles.card}>
                    <Text style={styles.title}>
                      {review.employee.firstName} {review.employee.lastName}
                    </Text>
                    <Text style={styles.body}>
                      {review.employee.department.name} ·{' '}
                      {review.date.slice(0, 10)}
                    </Text>
                    <LeaveStatus status={review.status} />
                    <CorrectionFacts
                      record={review}
                      user={user}
                      token={token}
                    />
                  </View>
                  {review.status === 'PENDING' &&
                    !canDecideCorrection(review, user) && (
                      <Text style={styles.body}>
                        Someone else must decide this request.
                      </Text>
                    )}
                  {review.status === 'PENDING' &&
                    canDecideCorrection(review, user) && (
                      <>
                        <Input
                          label="Decision note (optional)"
                          value={note}
                          onChangeText={setNote}
                          maxLength={500}
                        />
                        <View style={styles.row}>
                          <Button
                            disabled={saving}
                            onPress={() => void decide(review, 'APPROVED')}
                          >
                            Approve
                          </Button>
                          <Button
                            variant="outline"
                            disabled={saving}
                            onPress={() => void decide(review, 'REJECTED')}
                          >
                            Reject
                          </Button>
                        </View>
                      </>
                    )}
                </ScrollView>
              </KeyboardAvoidingView>
            </SafeAreaView>
          </SafeAreaProvider>
        </Modal>
      )}
      {!review && queue.hasNextPage && (
        <Button
          variant="secondary"
          disabled={queue.isFetching}
          onPress={() => void queue.fetchNextPage()}
        >
          Load more requests
        </Button>
      )}
    </View>
  );
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function useQueueStyles() {
  useSyncExternalStore(subscribeAppearance, getAppearance, getAppearance);
  return StyleSheet.create({
    filterButton: { alignSelf: 'flex-start' },
    focus: {
      outlineWidth: 2,
      outlineColor: theme.colors.focus,
      outlineStyle: 'solid',
      outlineOffset: 2,
    },
    reviewScreen: { flex: 1, backgroundColor: theme.colors.canvas },
    reviewContent: {
      width: '100%',
      maxWidth: theme.sizes.contentMax,
      alignSelf: 'center',
      padding: 16,
      gap: 12,
    },
    reviewTitle: { fontSize: 24, fontWeight: '600', color: theme.colors.ink },
    overlay: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: theme.colors.scrim,
    },
    sheet: {
      width: '100%',
      maxWidth: theme.sizes.contentMax,
      alignSelf: 'center',
      gap: 12,
      padding: 16,
      paddingBottom: 32,
      borderTopLeftRadius: 14,
      borderTopRightRadius: 14,
      backgroundColor: theme.colors.surface,
    },
    stack: { gap: 8 },
    row: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 8,
      minHeight: 44,
    },
    card: {
      gap: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      borderRadius: 14,
    },
    comparison: {
      gap: 4,
      borderLeftWidth: 2,
      borderLeftColor: theme.colors.border,
      paddingLeft: 8,
    },
    identity: { flex: 1, minWidth: 100 },
    title: { color: theme.colors.ink, fontSize: 14, fontWeight: '600' },
    body: { color: theme.colors.textSecondary, fontSize: 13 },
  });
}
