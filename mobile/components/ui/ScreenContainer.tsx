import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  type RefreshControlProps,
  ScrollView,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { usePathname } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Topbar } from './Topbar';
import { getAppearance, subscribeAppearance, theme } from '../../lib/theme';

/**
 * Keyboard height on Android. Edge-to-edge Android no longer resizes the
 * window for the keyboard, and KeyboardAvoidingView's frame maths leaves the
 * content behind it, so the container pads itself by the keyboard's height.
 */
export function useAndroidKeyboardHeight() {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (event) =>
      setHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}

interface ScreenContainerProps {
  testID?: string;
  children: React.ReactNode;
  scrollable?: boolean;
  contentContainerStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
  refreshControl?: React.ReactElement<RefreshControlProps>;
}

export function ScreenContainer({
  testID,
  children,
  scrollable = true,
  contentContainerStyle,
  style,
  refreshControl,
}: ScreenContainerProps) {
  useSyncExternalStore(subscribeAppearance, getAppearance, getAppearance);
  const keyboardHeight = useAndroidKeyboardHeight();
  const path = usePathname();
  const tabRoot = [
    '/',
    '/timetable',
    '/attendance',
    '/leave',
    '/profile',
    '/approvals',
    '/workload',
  ].includes(path);
  const innerContent = scrollable ? (
    <ScrollView
      contentContainerStyle={[styles.scrollContent, contentContainerStyle]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      automaticallyAdjustKeyboardInsets
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
    >
      {children}
    </ScrollView>
  ) : (
    children
  );

  return (
    <SafeAreaView
      testID={testID}
      style={[
        styles.screen,
        { backgroundColor: theme.colors.background },
        style,
      ]}
      edges={
        tabRoot ? ['top', 'left', 'right'] : ['top', 'left', 'right', 'bottom']
      }
    >
      {/* iOS: KeyboardAvoidingView pads for the keyboard. Android: padded by
          useAndroidKeyboardHeight (edge-to-edge ignores adjustResize). */}
      <KeyboardAvoidingView
        style={[styles.keyboardView, { paddingBottom: keyboardHeight }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        enabled={Platform.OS === 'ios'}
      >
        {tabRoot && <Topbar />}
        {innerContent}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  keyboardView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    width: '100%',
    maxWidth: theme.sizes.contentMax,
    alignSelf: 'center',
    paddingHorizontal: theme.spacing.page,
    paddingVertical: theme.spacing.section,
  },
});
