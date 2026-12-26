import React from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '../../lib/auth-context';
import { canDecideRequests } from '../../lib/roles';
import LeaveScreen from './leave';
export default function Approvals() {
  const { user } = useAuth();
  return canDecideRequests(user) ? (
    <LeaveScreen />
  ) : (
    <Redirect href="/(tabs)" />
  );
}
