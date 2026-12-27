import React, { useSyncExternalStore } from 'react';
import {
  StyleSheet,
  Text,
  useWindowDimensions,
  type ColorValue,
} from 'react-native';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../components/ui/Icon';
import { selectionFeedback } from '../../lib/feedback';
import { useAuth } from '../../lib/auth-context';
import {
  canDecideRequests,
  canSeePersonalAttendanceAndLeaveTabs,
  canSeeTimetableTab,
  isHod,
} from '../../lib/roles';
import { getAppearance, subscribeAppearance, theme } from '../../lib/theme';

export default function TabsLayout() {
  useSyncExternalStore(subscribeAppearance, getAppearance, getAppearance);
  const { user } = useAuth();
  const { fontScale } = useWindowDimensions();
  const hod = isHod(user);
  const showApprovals = canDecideRequests(user);
  const showTimetable = canSeeTimetableTab(user);
  const showPersonalTabs = canSeePersonalAttendanceAndLeaveTabs(user);
  const insets = useSafeAreaInsets();
  const compactLabels: Record<string, string> = {
    Timetable: 'Class times',
    Attendance: 'My time',
    Approvals: 'Review',
    Workload: 'Load',
  };
  const tab = (title: string, icon: IconName, visible = true) => ({
    title,
    tabBarAccessibilityLabel: title,
    tabBarLabel: ({ color }: { color: ColorValue }) => (
      <Text style={[styles.label, { color, textAlign: 'center' }]}>
        {fontScale >= 1.5 ? (compactLabels[title] ?? title) : title}
      </Text>
    ),
    href: visible ? undefined : null,
    tabBarIcon: ({
      color,
      focused,
    }: {
      color: ColorValue;
      focused: boolean;
    }) => <Icon name={icon} color={color} selected={focused} />,
  });
  return (
    <Tabs
      screenListeners={{
        tabPress: () => selectionFeedback(),
      }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colors.primary,
        tabBarItemStyle: {
          minHeight: theme.sizes.tapTarget,
          paddingHorizontal: 0,
        },
        tabBarLabelPosition: 'below-icon',
        tabBarInactiveTintColor: theme.colors.mutedForeground,
        tabBarStyle: [
          styles.bar,
          {
            backgroundColor: theme.colors.surface,
            borderTopColor: theme.colors.border,
            height: Math.max(56, 52 * fontScale) + insets.bottom,
            paddingBottom: insets.bottom,
          },
        ],
        tabBarLabelStyle: styles.label,
        tabBarAllowFontScaling: true,
      }}
    >
      <Tabs.Screen name="index" options={tab('Home', 'home')} />
      <Tabs.Screen
        name="approvals"
        options={tab('Approvals', 'attendance', showApprovals)}
      />
      <Tabs.Screen
        name="timetable"
        options={tab('Timetable', 'timetable', showTimetable)}
      />
      <Tabs.Screen
        name="attendance"
        options={tab('Attendance', 'attendance', showPersonalTabs)}
      />
      <Tabs.Screen
        name="leave"
        options={tab('Leave', 'leave', showPersonalTabs)}
      />
      <Tabs.Screen name="workload" options={tab('Workload', 'workload', hod)} />
      <Tabs.Screen name="profile" options={tab('Profile', 'profile')} />
    </Tabs>
  );
}
const styles = StyleSheet.create({
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: theme.spacing.xs,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.04,
    shadowRadius: 12,
    elevation: 0,
  },
  label: {
    fontFamily: theme.typography.headingFamily,
    fontWeight: '600',
    fontSize: theme.typography.tab,
    letterSpacing: -0.1,
  },
});
