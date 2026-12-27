import React, { useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DetailScreen } from '../../components/ui/DetailScreen';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import {
  ApprovalPath,
  FacultyInitials,
  LeaveStatus,
  LeaveTypeBadge,
  OfficialDutyBadge,
  leaveDates,
} from '../../components/leave/LeavePresentation';
import { actsAsHod } from '../../lib/roles';
import { useAuth } from '../../lib/auth-context';
import { getLeaveRequest } from '../../lib/leave-api';
import { coverageUnavailable } from '../../lib/substitution-api';
import { canReadHome } from '../../lib/home-api';
import { LeaveDecisionModal } from '../../components/leave/LeaveDecisionModal';
import { getAppearance, subscribeAppearance, theme } from '../../lib/theme';

export default function LeaveDetail() {
  useSyncExternalStore(subscribeAppearance, getAppearance, getAppearance);
  const styles = createStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, accessToken } = useAuth();
  const router = useRouter();
  const client = useQueryClient();
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT' | null>(null);
  const query = useQuery({
    queryKey: ['leave', user?.id, 'detail', id],
    queryFn: async () => {
      const record = await getLeaveRequest(accessToken, id);
      const global = user?.permissions.includes('leave.read.all');
      const department =
        user?.permissions.includes('leave.read.department') &&
        record.department.id === user.departmentId;
      if (!global && !department && record.employee.id !== user?.employeeId)
        throw new Error('This request is not available for your account.');
      if (record.id !== id)
        throw new Error('Leave request could not be verified.');
      return record;
    },
    enabled: !!user && !!accessToken && !!id,
    retry: false,
  });
  const request = query.data;
  const canReview =
    request?.canDecide === true && canReadHome(user, 'leave.approve');
  return (
    <DetailScreen title="Leave details">
      {query.isPending && <Text style={styles.detail}>Loading request…</Text>}
      {query.isError && (
        <View style={styles.section}>
          <Text accessibilityRole="alert" style={styles.error}>
            {query.error.message}
          </Text>
          <Button onPress={() => void query.refetch()}>Retry request</Button>
        </View>
      )}
      {request && (
        <>
          <View style={styles.person}>
            <FacultyInitials name={request.employee.name} />
            <View style={styles.grow}>
              <Text style={styles.personName}>{request.employee.name}</Text>
              <Text style={styles.detail}>
                {request.department.name} · {request.employee.employeeCode}
              </Text>
            </View>
          </View>
          <View style={styles.summary}>
            <View style={styles.summaryTitle}>
              <LeaveTypeBadge code={request.leaveType.code} />
              {(request.leaveType.code === 'OOD' ||
                request.leaveType.code === 'ODE') && <OfficialDutyBadge />}
              <Text style={styles.leaveTitle}>{request.leaveType.name}</Text>
            </View>
            <Text style={styles.body}>
              {leaveDates(request.startDate, request.endDate)} · {request.days}{' '}
              {request.days === 1 ? 'day' : 'days'}
              {request.halfDay
                ? ` · ${request.halfDay === 'FIRST' ? 'First' : 'Second'} half`
                : ''}
            </Text>
            <LeaveStatus status={request.status} />
          </View>
          {(request.leaveType.code === 'OOD' ||
            request.leaveType.code === 'ODE') && (
            <View style={styles.dutySection}>
              <Text accessibilityRole="header" style={styles.heading}>
                Official duty details
              </Text>
              {!!request.dutyType && (
                <Text style={styles.detailItem}>
                  <Text style={styles.detailLabel}>Duty type: </Text>
                  {request.dutyType}
                </Text>
              )}
              {!!request.organisation && (
                <Text style={styles.detailItem}>
                  <Text style={styles.detailLabel}>Organisation: </Text>
                  {request.organisation}
                </Text>
              )}
              {!!request.location && (
                <Text style={styles.detailItem}>
                  <Text style={styles.detailLabel}>Location: </Text>
                  {request.location}
                </Text>
              )}
              {!!request.referenceNumber && (
                <Text style={styles.detailItem}>
                  <Text style={styles.detailLabel}>Reference number: </Text>
                  {request.referenceNumber}
                </Text>
              )}
            </View>
          )}
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.heading}>
              Reason
            </Text>
            <Text style={styles.body}>{request.reason}</Text>
          </View>
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.heading}>
              Approval path
            </Text>
            <ApprovalPath request={request} />
          </View>
          <View style={styles.impact}>
            <Icon name="school" color={theme.colors.primary} />
            <View style={styles.grow}>
              <Text accessibilityRole="header" style={styles.impactTitle}>
                Academic impact & coverage
              </Text>
              <Text style={styles.impactText}>
                {request.coverageRequired
                  ? 'Scheduled teaching classes are affected. Class coverage arrangement is required.'
                  : request.status === 'APPROVED'
                    ? 'Your department manages dated class coverage for this approved leave.'
                    : 'Coverage is arranged after final approval.'}
              </Text>
            </View>
          </View>
          {canReview && (
            <View style={styles.decisionActions}>
              <Button onPress={() => setDecision('APPROVE')}>
                {request.pendingRole === 'HOD' && actsAsHod(user)
                  ? 'Recommend'
                  : 'Approve'}
              </Button>
              <Button variant="outline" onPress={() => setDecision('REJECT')}>
                Reject
              </Button>
            </View>
          )}
          {decision && (
            <LeaveDecisionModal
              visible
              request={request}
              mode={decision}
              onClose={() => setDecision(null)}
              onSuccess={() => {
                setDecision(null);
                void client.invalidateQueries({
                  queryKey: ['leave', user?.id],
                });
                void client.invalidateQueries({ queryKey: ['home'] });
                void client.invalidateQueries({ queryKey: ['notifications'] });
              }}
              token={accessToken}
              deciderName={user?.name}
            />
          )}
          {request.status === 'APPROVED' &&
            !coverageUnavailable(user, accessToken) && (
              <Button onPress={() => router.push('/leave/coverage')}>
                View class coverage
              </Button>
            )}
        </>
      )}
    </DetailScreen>
  );
}
const createStyles = () =>
  StyleSheet.create({
    decisionActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    person: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.md,
      paddingVertical: theme.spacing.md,
    },
    grow: { flex: 1, gap: theme.spacing.sm },
    personName: {
      fontSize: theme.typography.body,
      fontWeight: '600',
      color: theme.colors.foreground,
    },
    detail: {
      fontSize: theme.typography.caption,
      lineHeight: theme.typography.captionLineHeight,
      color: theme.colors.mutedForeground,
    },
    body: {
      fontSize: theme.typography.body,
      lineHeight: theme.typography.lineHeight,
      color: theme.colors.foreground,
    },
    summary: {
      gap: theme.spacing.md,
      padding: theme.spacing.section,
      backgroundColor: theme.colors.violetContainer,
      borderRadius: theme.radius.field,
    },
    summaryTitle: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.md,
    },
    leaveTitle: {
      flex: 1,
      fontSize: theme.typography.title,
      fontWeight: '600',
      color: theme.colors.violet,
    },
    dutySection: {
      gap: theme.spacing.sm,
      padding: theme.spacing.section,
      backgroundColor: '#CCFBF1',
      borderRadius: theme.radius.field,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: '#99F6E4',
      marginVertical: theme.spacing.sm,
    },
    detailItem: {
      fontSize: theme.typography.caption,
      color: theme.colors.foreground,
    },
    detailLabel: {
      fontWeight: '600',
      color: '#0F766E',
    },
    section: {
      gap: theme.spacing.section,
      paddingVertical: theme.spacing.section,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    heading: {
      fontSize: theme.typography.title,
      fontWeight: '600',
      color: theme.colors.foreground,
    },
    error: {
      fontSize: theme.typography.secondary,
      lineHeight: theme.typography.secondaryLineHeight,
      color: theme.colors.errorInk,
    },
    impact: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: theme.spacing.md,
      padding: theme.spacing.section,
      backgroundColor: theme.colors.blueContainer,
      borderRadius: theme.radius.field,
      marginTop: theme.spacing.section,
    },
    impactTitle: {
      fontSize: theme.typography.body,
      fontWeight: '600',
      color: theme.colors.primary,
    },
    impactText: {
      fontSize: theme.typography.secondary,
      lineHeight: theme.typography.secondaryLineHeight,
      color: theme.colors.primary,
    },
  });
