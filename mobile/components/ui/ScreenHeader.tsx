import React, { useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from './Button';
import { Icon } from './Icon';
import { getAppearance, subscribeAppearance, theme } from '../../lib/theme';

export function BackButton({
  fallback = '/(tabs)/profile',
}: {
  /** Where to go when the screen was opened directly, e.g. from an alert. */
  fallback?: '/(tabs)' | '/(tabs)/profile' | '/(tabs)/approvals';
}) {
  const router = useRouter();
  return (
    <Button
      variant="text"
      style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }}
      accessibilityLabel="Back"
      onPress={() =>
        router.canGoBack() ? router.back() : router.dismissTo(fallback)
      }
    >
      <>
        <Icon name="back" color={theme.colors.primary} size={20} />
        <Text
          style={{
            fontFamily: theme.typography.headingFamily,
            fontSize: theme.typography.button,
            fontWeight: '600',
            color: theme.colors.primary,
          }}
        >
          Back
        </Text>
      </>
    </Button>
  );
}

/** Back, title and an optional action: the top of every screen that is not a tab. */
export function ScreenHeader({
  title,
  subtitle,
  action,
  fallback,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  fallback?: React.ComponentProps<typeof BackButton>['fallback'];
}) {
  useSyncExternalStore(subscribeAppearance, getAppearance, getAppearance);
  return (
    <View style={{ gap: theme.spacing.xs }}>
      <BackButton fallback={fallback} />
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: theme.spacing.md,
        }}
      >
        <View
          style={{
            flexGrow: 1,
            flexShrink: 1,
            flexBasis: 200,
            gap: theme.spacing.xs,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{
              fontFamily: theme.typography.headingFamily,
              fontSize: theme.typography.title,
              fontWeight: '700',
              color: theme.colors.foreground,
            }}
          >
            {title}
          </Text>
          {!!subtitle && (
            <Text
              style={{
                fontFamily: theme.typography.bodyFamily,
                fontSize: theme.typography.secondary,
                lineHeight: theme.typography.secondary + theme.spacing.sm,
                color: theme.colors.mutedForeground,
              }}
            >
              {subtitle}
            </Text>
          )}
        </View>
        {action}
      </View>
    </View>
  );
}
