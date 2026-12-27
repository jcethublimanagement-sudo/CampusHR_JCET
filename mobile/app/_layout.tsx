import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import Constants from 'expo-constants';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  Text,
  View,
} from 'react-native';
import { API_BASE_URL } from '../lib/api-config';
import { fetchMobileVersionPolicy } from '../lib/app-version';
import { theme } from '../lib/theme';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { PushProvider } from '../lib/push-context';
import { NotificationProvider } from '../lib/notification-context';
import { AuthProvider, useAuth } from '../lib/auth-context';
import { TimeoutError } from '../lib/session';
import { Button } from '../components/ui/Button';
import { BackButton } from '../components/ui/ScreenHeader';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Three more 20-second waits would leave the spinner up for over a minute.
      retry: (count, error) => count < 3 && !(error instanceof TimeoutError),
    },
  },
});
void SplashScreen.preventAutoHideAsync();

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 24,
        gap: 12,
        backgroundColor: theme.colors.background,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{
          fontSize: 20,
          fontWeight: '700',
          color: theme.colors.foreground,
          textAlign: 'center',
        }}
      >
        Something went wrong
      </Text>
      <Text
        style={{
          fontSize: 14,
          lineHeight: 20,
          color: theme.colors.textSecondary,
          textAlign: 'center',
        }}
      >
        {error.message || 'An unexpected screen error occurred in CampusHR.'}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Try loading this screen again"
        onPress={() => void retry()}
        style={{
          minHeight: 44,
          minWidth: 160,
          paddingHorizontal: 20,
          paddingVertical: 12,
          borderRadius: 10,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.colors.primary,
          marginTop: 4,
        }}
      >
        <Text
          style={{
            color: theme.colors.onAction,
            fontSize: 15,
            fontWeight: '600',
          }}
        >
          Try again
        </Text>
      </Pressable>
    </View>
  );
}

function MobileUpdateBanner() {
  const insets = useSafeAreaInsets();
  const currentVersion = Constants.expoConfig?.version ?? '1.0.0';
  const versionQuery = useQuery({
    queryKey: ['mobile-app-version', currentVersion],
    queryFn: () => fetchMobileVersionPolicy(API_BASE_URL, currentVersion),
    staleTime: 15 * 60_000,
    retry: false,
  });

  if (!versionQuery.data?.outdated) return null;
  const { minMobileVersion, downloadUrl } = versionQuery.data;

  return (
    <View
      style={{
        paddingTop: Math.max(insets.top, 8),
        paddingBottom: 10,
        paddingHorizontal: 16,
        backgroundColor: theme.colors.amberContainer,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
      }}
    >
      <Text
        style={{
          flex: 1,
          fontSize: 13,
          fontWeight: '600',
          color: theme.colors.amberInk,
        }}
      >
        Update required: CampusHR v{minMobileVersion} is available.
      </Text>
      {downloadUrl ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Download CampusHR version ${minMobileVersion}`}
          onPress={() => void Linking.openURL(downloadUrl)}
          style={{
            minHeight: 44,
            paddingHorizontal: 14,
            borderRadius: 8,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: theme.colors.primary,
          }}
        >
          <Text
            style={{
              color: theme.colors.onAction,
              fontSize: 13,
              fontWeight: '600',
            }}
          >
            Update
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export default function RootLayout() {
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <NotificationProvider>
            <PushProvider>
              <SessionRoutes />
            </PushProvider>
          </NotificationProvider>
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

/** These reuse tab screens, which show their own title. */
const personalHeader = {
  headerShown: true,
  headerTitle: '',
  headerBackVisible: false,
  headerLeft: () => <BackButton />,
  headerStyle: { backgroundColor: theme.colors.background },
};

function SessionRoutes() {
  const { status, error, retry, logout } = useAuth();
  if (status === 'loading')
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          gap: theme.spacing.md,
          backgroundColor: theme.colors.background,
        }}
      >
        <ActivityIndicator color={theme.colors.primary} />
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: theme.colors.foreground }}
        >
          Restoring your session…
        </Text>
      </View>
    );
  if (status === 'offline')
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: theme.spacing.xl,
          gap: theme.spacing.md,
          backgroundColor: theme.colors.background,
        }}
      >
        <Text
          accessibilityRole="alert"
          style={{
            color: theme.colors.foreground,
            fontSize: theme.typography.body,
            textAlign: 'center',
          }}
        >
          {error}
        </Text>
        <Button onPress={() => void retry()}>Retry</Button>
        <Button variant="text" onPress={() => void logout()}>
          Sign out
        </Button>
      </View>
    );
  return (
    <>
      <MobileUpdateBanner />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.background },
          headerTintColor: theme.colors.primary,
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Protected guard={status === 'signedIn'}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="profile/details" />
          <Stack.Screen name="profile/attendance" options={personalHeader} />
          <Stack.Screen name="profile/leave" options={personalHeader} />
          <Stack.Screen name="profile/password" />
          <Stack.Screen name="profile/settings" />
          <Stack.Screen name="leave/coverage" />
          <Stack.Screen name="leave/[id]" />
          <Stack.Screen name="on-duty" />
          <Stack.Screen name="exam-duty" />
          <Stack.Screen name="work-assignments" />
          <Stack.Screen name="calendar" />
          <Stack.Screen name="circulars" />
          <Stack.Screen name="helpdesk" />
          <Stack.Screen name="class-swaps" />
          <Stack.Screen name="account-requests/index" />
          <Stack.Screen name="account-requests/[id]" />
        </Stack.Protected>
        <Stack.Protected guard={status === 'signedOut'}>
          <Stack.Screen name="(auth)/login" />
        </Stack.Protected>
      </Stack>
    </>
  );
}
