import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DetailScreen } from '../components/ui/DetailScreen';
import { Button } from '../components/ui/Button';
import { DateField } from '../components/ui/DateField';
import { Input } from '../components/ui/Input';
import { useAuth } from '../lib/auth-context';
import { Alert } from '../lib/dialogs';
import { theme } from '../lib/theme';
import { shortDate } from '../lib/format';
import {
  cancelClassSwap,
  CLASS_SWAP_STATUS_LABELS,
  listClassSwaps,
  listDepartmentTimetableSlots,
  proposeClassSwap,
  respondClassSwapPeer,
  reviewClassSwapHod,
} from '../lib/class-swaps-api';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default function ClassSwapsScreen() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const myEmployeeId = user?.employeeId ?? null;
  const canReview = Boolean(
    user?.permissions.some((p) => p.startsWith('substitution.assign.')),
  );

  const [showForm, setShowForm] = useState(false);
  const [reqEntryId, setReqEntryId] = useState('');
  const [peerEntryId, setPeerEntryId] = useState('');
  const [reqDate, setReqDate] = useState('');
  const [peerDate, setPeerDate] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState('');

  const swapsQuery = useQuery({
    queryKey: ['mobile-class-swaps', 'list'],
    queryFn: listClassSwaps,
  });

  const slotsQuery = useQuery({
    queryKey: ['mobile-class-swaps', 'slots', user?.departmentId],
    queryFn: listDepartmentTimetableSlots,
    enabled: showForm && Boolean(myEmployeeId),
  });

  const mySlots = (slotsQuery.data ?? []).filter(
    (s) => s.faculty.id === myEmployeeId,
  );
  const peerSlots = (slotsQuery.data ?? []).filter(
    (s) => s.faculty.id !== myEmployeeId,
  );

  const propose = useMutation({
    mutationFn: () =>
      proposeClassSwap({
        requesterEntryId: reqEntryId,
        peerEntryId,
        requesterDate: reqDate.trim(),
        peerDate: peerDate.trim(),
        reason: reason.trim(),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['mobile-class-swaps'] });
      setShowForm(false);
      setReqEntryId('');
      setPeerEntryId('');
      setReqDate('');
      setPeerDate('');
      setReason('');
      setFormError('');
    },
    onError: (err) => {
      setFormError(
        err instanceof Error ? err.message : 'Could not send swap proposal.',
      );
    },
  });

  const actionFailed = (err: Error) => {
    void queryClient.invalidateQueries({ queryKey: ['mobile-class-swaps'] });
    Alert.alert('Not saved', err.message || 'Something went wrong. Try again.');
  };

  const respondPeer = useMutation({
    onError: actionFailed,
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) =>
      respondClassSwapPeer(id, accept),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['mobile-class-swaps'] });
    },
  });

  const reviewHod = useMutation({
    onError: actionFailed,
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      reviewClassSwapHod(id, approve),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['mobile-class-swaps'] });
    },
  });

  const cancel = useMutation({
    onError: actionFailed,
    mutationFn: (id: string) => cancelClassSwap(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['mobile-class-swaps'] });
    },
  });

  function submitProposal() {
    if (!reqEntryId || !peerEntryId) {
      setFormError('Select both your class and a colleague class.');
      return;
    }
    if (
      !ISO_DATE_RE.test(reqDate.trim()) ||
      !ISO_DATE_RE.test(peerDate.trim())
    ) {
      setFormError('Choose both class dates.');
      return;
    }
    if (reason.trim().length < 5) {
      setFormError('Enter a short reason (at least 5 characters).');
      return;
    }
    setFormError('');
    propose.mutate();
  }

  const swaps = swapsQuery.data ?? [];

  return (
    <DetailScreen
      title="Mutual Class Swaps"
      refreshControl={
        <RefreshControl
          refreshing={swapsQuery.isRefetching}
          onRefresh={() => void swapsQuery.refetch()}
        />
      }
    >
      <View style={styles.headerRow}>
        <Text style={styles.subtitle}>
          Swap scheduled slots with a department colleague (Colleague accept →
          HOD approval).
        </Text>
        {!!myEmployeeId && (
          <Button
            variant={showForm ? 'secondary' : 'primary'}
            onPress={() => {
              setShowForm((prev) => !prev);
              setFormError('');
            }}
          >
            {showForm ? 'Cancel' : 'Propose Swap'}
          </Button>
        )}
      </View>

      {showForm && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>New Swap Proposal</Text>
          {slotsQuery.isLoading ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : slotsQuery.isError ? (
            <>
              <Text accessibilityRole="alert" style={styles.meta}>
                Classes could not be loaded.
              </Text>
              <Button
                variant="secondary"
                onPress={() => void slotsQuery.refetch()}
              >
                Try again
              </Button>
            </>
          ) : (
            <>
              <Text style={styles.fieldLabel}>1. Select your class</Text>
              <View style={styles.chipCol}>
                {mySlots.length === 0 ? (
                  <Text style={styles.meta}>
                    No scheduled classes found for your account.
                  </Text>
                ) : (
                  mySlots.map((slot) => {
                    const active = reqEntryId === slot.id;
                    return (
                      <Pressable
                        key={slot.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setReqEntryId(slot.id)}
                        style={[styles.slotChip, active && styles.slotActive]}
                      >
                        <Text
                          style={[
                            styles.slotText,
                            active && styles.slotTextActive,
                          ]}
                        >
                          {slot.day} P{slot.startPeriod} · {slot.subject.code}{' '}
                          (Sem {slot.semester}
                          {slot.section})
                        </Text>
                      </Pressable>
                    );
                  })
                )}
              </View>

              <DateField
                label="Your class date"
                value={reqDate}
                onChangeText={setReqDate}
              />

              <Text style={styles.fieldLabel}>2. Select colleague’s class</Text>
              <View style={styles.chipCol}>
                {peerSlots.length === 0 ? (
                  <Text style={styles.meta}>
                    No colleague classes found in your department.
                  </Text>
                ) : (
                  peerSlots.map((slot) => {
                    const active = peerEntryId === slot.id;
                    return (
                      <Pressable
                        key={slot.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setPeerEntryId(slot.id)}
                        style={[styles.slotChip, active && styles.slotActive]}
                      >
                        <Text
                          style={[
                            styles.slotText,
                            active && styles.slotTextActive,
                          ]}
                        >
                          {slot.faculty.name} · {slot.day} P{slot.startPeriod} ·{' '}
                          {slot.subject.code}
                        </Text>
                      </Pressable>
                    );
                  })
                )}
              </View>

              <DateField
                label="Colleague’s class date"
                value={peerDate}
                onChangeText={setPeerDate}
              />

              <Input
                label="Reason"
                placeholder="e.g., Attending VTU valuation meeting"
                value={reason}
                onChangeText={setReason}
                multiline
              />

              {!!formError && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {formError}
                </Text>
              )}

              <Button
                fullWidth
                disabled={propose.isPending}
                onPress={submitProposal}
              >
                {propose.isPending ? 'Sending…' : 'Send Swap Proposal'}
              </Button>
            </>
          )}
        </View>
      )}

      {swapsQuery.isLoading ? (
        <ActivityIndicator color={theme.colors.primary} />
      ) : swapsQuery.isError ? (
        <View style={styles.card}>
          <Text accessibilityRole="alert" style={styles.error}>
            Could not load class swaps. Pull down to retry.
          </Text>
        </View>
      ) : swaps.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>No class swap requests</Text>
          <Text style={styles.subtitle}>
            {myEmployeeId
              ? 'Tap “Propose Swap” above to arrange a mutual slot swap with a colleague.'
              : 'Swaps that staff arrange with each other appear here.'}
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {swaps.map((item) => {
            const isPeer = item.peerEmployeeId === myEmployeeId;
            const isRequester = item.requesterEmployeeId === myEmployeeId;
            return (
              <View key={item.id} style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.statusPill}>
                    {CLASS_SWAP_STATUS_LABELS[item.status]}
                  </Text>
                  <Text style={styles.meta}>
                    {shortDate(item.requesterDate)} ↔ {shortDate(item.peerDate)}
                  </Text>
                </View>
                <Text style={styles.swapTitle}>
                  {item.requesterEmployee.firstName}{' '}
                  {item.requesterEmployee.lastName} (
                  {item.requesterEntry.subject.code}) ↔{' '}
                  {item.peerEmployee.firstName} {item.peerEmployee.lastName} (
                  {item.peerEntry.subject.code})
                </Text>
                <Text style={styles.body}>{item.reason}</Text>

                <View style={styles.actionRow}>
                  {isPeer && item.status === 'PENDING_PEER' && (
                    <>
                      <Button
                        disabled={respondPeer.isPending}
                        onPress={() =>
                          respondPeer.mutate({ id: item.id, accept: true })
                        }
                      >
                        Accept
                      </Button>
                      <Button
                        variant="outline"
                        disabled={respondPeer.isPending}
                        onPress={() =>
                          respondPeer.mutate({ id: item.id, accept: false })
                        }
                      >
                        Decline
                      </Button>
                    </>
                  )}
                  {canReview &&
                    !isPeer &&
                    !isRequester &&
                    item.status === 'PENDING_HOD' && (
                      <>
                        <Button
                          disabled={reviewHod.isPending}
                          onPress={() =>
                            reviewHod.mutate({ id: item.id, approve: true })
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          variant="outline"
                          disabled={reviewHod.isPending}
                          onPress={() =>
                            reviewHod.mutate({ id: item.id, approve: false })
                          }
                        >
                          Reject
                        </Button>
                      </>
                    )}
                  {isRequester &&
                    (item.status === 'PENDING_PEER' ||
                      item.status === 'PENDING_HOD') && (
                      <Button
                        variant="text"
                        disabled={cancel.isPending}
                        onPress={() => cancel.mutate(item.id)}
                      >
                        Cancel
                      </Button>
                    )}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </DetailScreen>
  );
}

const styles = StyleSheet.create({
  headerRow: { gap: theme.spacing.sm },
  subtitle: {
    color: theme.colors.mutedForeground,
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.secondary,
    lineHeight: theme.typography.secondaryLineHeight,
  },
  list: { gap: theme.spacing.md },
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.section,
    gap: theme.spacing.sm,
    ...theme.shadows.card,
  },
  sectionTitle: {
    color: theme.colors.foreground,
    fontFamily: theme.typography.headingFamily,
    fontSize: theme.typography.body,
    fontWeight: '600',
  },
  fieldLabel: {
    color: theme.colors.mutedForeground,
    fontSize: theme.typography.caption,
    fontWeight: '600',
    marginTop: theme.spacing.xs,
  },
  chipCol: { gap: theme.spacing.xs },
  slotChip: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.background,
    minHeight: 40,
    justifyContent: 'center',
  },
  slotActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  slotText: {
    color: theme.colors.foreground,
    fontSize: theme.typography.caption,
    fontWeight: '500',
  },
  slotTextActive: { color: theme.colors.onAction },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  statusPill: {
    color: theme.colors.primary,
    fontSize: theme.typography.caption,
    fontWeight: '700',
  },
  swapTitle: {
    color: theme.colors.foreground,
    fontSize: theme.typography.body,
    fontWeight: '600',
  },
  meta: {
    color: theme.colors.mutedForeground,
    fontSize: theme.typography.caption,
  },
  body: {
    color: theme.colors.foreground,
    fontSize: theme.typography.secondary,
    lineHeight: theme.typography.secondaryLineHeight,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  error: {
    color: theme.colors.errorInk,
    fontSize: theme.typography.secondary,
  },
});
