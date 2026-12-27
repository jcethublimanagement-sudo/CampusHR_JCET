import React from 'react';
import type { RefreshControlProps } from 'react-native';
import { Redirect } from 'expo-router';
import { ScreenContainer } from './ScreenContainer';
import { ScreenHeader } from './ScreenHeader';
import { useAuth } from '../../lib/auth-context';
import { theme } from '../../lib/theme';
export function DetailScreen({
  title,
  subtitle,
  fallback,
  children,
  refreshControl,
}: {
  title: string;
  subtitle?: string;
  fallback?: React.ComponentProps<typeof ScreenHeader>['fallback'];
  children: React.ReactNode;
  refreshControl?: React.ReactElement<RefreshControlProps>;
}) {
  const { user } = useAuth();
  if (!user) return <Redirect href="/(auth)/login" />;
  return (
    <ScreenContainer
      contentContainerStyle={{ gap: theme.spacing.section }}
      refreshControl={refreshControl}
    >
      <ScreenHeader title={title} subtitle={subtitle} fallback={fallback} />
      {children}
    </ScreenContainer>
  );
}
