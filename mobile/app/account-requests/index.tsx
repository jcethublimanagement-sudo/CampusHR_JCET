import React, { useCallback } from 'react';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { ProfileListRow } from '../../components/profile/ProfileListRow';
import { Button } from '../../components/ui/Button';
import { DetailScreen } from '../../components/ui/DetailScreen';
import { Skeleton } from '../../components/ui/Skeleton';
import { useAccountRequests } from '../../lib/use-account-requests';
import { theme } from '../../lib/theme';

/** Principal and Super Admin: staff who asked for a login on the website. */
export default function AccountRequests() {
  const router = useRouter();
  const { allowed, query } = useAccountRequests();
  const { refetch } = query;
  useFocusEffect(
    useCallback(() => {
      if (allowed) void refetch();
    }, [allowed, refetch]),
  );

  return (
    <DetailScreen
      title="Account requests"
      subtitle="Staff who confirmed their email and are waiting for a login."
      fallback="/(tabs)/approvals"
      refreshControl={
        <RefreshControl
          refreshing={query.isRefetching}
          onRefresh={() => void (allowed && refetch())}
          tintColor={theme.colors.primary}
          colors={[theme.colors.primary]}
        />
      }
    >
      {!allowed ? (
        <Text style={styles.detail}>
          Only the Principal or a Super Admin can decide account requests.
        </Text>
      ) : query.isPending ? (
        <Skeleton label="Loading account requests" />
      ) : query.isError && !query.data ? (
        <View style={styles.message}>
          <Text accessibilityRole="alert" style={styles.error}>
            {query.error.message}
          </Text>
          <Button variant="secondary" onPress={() => void refetch()}>
            Try again
          </Button>
        </View>
      ) : query.data.length === 0 ? (
        <View style={styles.message}>
          <Text style={styles.heading}>No one is waiting</Text>
          <Text style={styles.detail}>
            New requests appear here once staff confirm their email.
          </Text>
        </View>
      ) : (
        <View style={styles.group}>
          {query.data.map((request, index) => (
            <ProfileListRow
              key={request.id}
              label={`${request.firstName} ${request.lastName}`}
              detail={`${request.designation.name}, ${request.department.code}${request.forHod ? ' · HOD' : ''}${request.existingEmployee ? ' · In staff list' : ''}`}
              icon="profile"
              last={index === query.data.length - 1}
              onPress={() =>
                router.push({
                  pathname: '/account-requests/[id]',
                  params: { id: request.id },
                })
              }
            />
          ))}
        </View>
      )}
    </DetailScreen>
  );
}

const styles = StyleSheet.create({
  group: {
    borderRadius: theme.radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
    backgroundColor: theme.colors.surface,
  },
  message: { gap: theme.spacing.sm, paddingVertical: theme.spacing.section },
  heading: {
    fontFamily: theme.typography.headingFamily,
    fontSize: theme.typography.body,
    fontWeight: '600',
    color: theme.colors.foreground,
  },
  detail: {
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.secondary,
    lineHeight: theme.typography.secondary + theme.spacing.sm,
    color: theme.colors.mutedForeground,
  },
  error: {
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.secondary,
    color: theme.colors.errorInk,
  },
});
