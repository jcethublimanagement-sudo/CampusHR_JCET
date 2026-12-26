import React, {
  createContext,
  useContext,
  useEffect,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import {
  getSession,
  subscribeSession,
  restoreSession,
  signIn,
  signOut,
  signInDemo,
  refreshIfExpired,
  type AuthUser,
  type SessionState,
} from './session';
export type { AuthUser } from './session';
interface AuthContextType extends SessionState {
  login: (
    identifier: string,
    password: string,
    remember?: boolean,
  ) => Promise<void>;
  logout: () => Promise<void>;
  /** Tries the saved sign-in again after 'offline'. */
  retry: () => Promise<void>;
}
const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const state = useSyncExternalStore(subscribeSession, getSession, getSession);
  const queryClient = useQueryClient();
  useEffect(() => {
    let account = getSession().user;
    const unsubscribe = subscribeSession(() => {
      const next = getSession();
      if (next.user !== account || next.status === 'signedOut')
        queryClient.clear();
      account = next.user;
    });
    void restoreSession();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      if (getSession().status === 'offline') void restoreSession();
      else void refreshIfExpired().catch(() => undefined);
    });
    return () => {
      unsubscribe();
      subscription.remove();
    };
  }, [queryClient]);

  async function login(identifier: string, password: string, remember = false) {
    // Loaded only in development, so the demo accounts stay out of release builds.
    if (__DEV__) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { findDemoAccount } = require('./demo-accounts') as {
        findDemoAccount: (id: string, password: string) => AuthUser | undefined;
      };
      const demo = findDemoAccount(identifier, password);
      if (demo) return signInDemo(demo);
    }
    await signIn(identifier, password, remember);
  }
  async function logout() {
    await signOut();
  }
  return (
    <AuthContext.Provider
      value={{ ...state, login, logout, retry: restoreSession }}
    >
      {children}
    </AuthContext.Provider>
  );
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
