import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, onSessionExpired, setAccessToken } from '@/services/api';
import * as authApi from './api/auth';
import type { SessionUser } from './api/auth';
import { SessionContext, type Session } from './hooks/useSession';
import { isLogoutPending, setLogoutPending } from './utils/logoutPending';

// Tabs opened together renew one at a time, so a later one waits a few turns.
const REFRESH_TRIES = 6;
const REFRESH_WAIT_MS = 700;

type Restored =
  | { status: 'signedIn'; user: SessionUser; accessToken: string }
  | { status: 'signedOut'; loggedOut?: boolean };

const hasStatus = (error: unknown, ...statuses: number[]) =>
  error instanceof ApiError && statuses.includes(error.status);

/** Ends the server session, or remembers to when it cannot be reached. */
async function endServerSession(): Promise<boolean> {
  // Set first, so closing the page during the request still finishes later.
  setLogoutPending(true);
  try {
    await authApi.logout();
  } catch (error) {
    // 401: the server had already ended it.
    if (!hasStatus(error, 401)) return false;
  }
  setLogoutPending(false);
  return true;
}

// Gets a fresh session from the HttpOnly refresh cookie. Only the server's
// refusal means signed out; any other failure is thrown.
async function restore(triesLeft = REFRESH_TRIES): Promise<Restored> {
  if (isLogoutPending()) {
    await endServerSession();
    return { status: 'signedOut', loggedOut: true };
  }
  try {
    const { accessToken, user } = await authApi.refresh();
    return { status: 'signedIn', user, accessToken };
  } catch (error) {
    // Another tab is refreshing the same cookie; its new cookie arrives shortly.
    if (
      triesLeft > 1 &&
      error instanceof ApiError &&
      error.code === 'REFRESH_IN_PROGRESS'
    ) {
      await new Promise((resolve) =>
        setTimeout(resolve, REFRESH_WAIT_MS * (1 + Math.random())),
      );
      return restore(triesLeft - 1);
    }
    if (!hasStatus(error, 401, 403)) throw error;
    return { status: 'signedOut' };
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // Whose data the cache holds; read by the renewal callback.
  const userId = useRef<string | undefined>(undefined);
  const queryClient = useQueryClient();

  const open = useCallback(
    (restored: Restored) => {
      if (restored.status === 'signedIn') {
        const { user, accessToken } = restored;
        userId.current = user.id;
        setAccessToken(accessToken);
        setSession({ status: 'signedIn', user });
        return;
      }
      // Drop cached data, so the next person does not see it. With no one signed
      // in there is none, and clearing would strand a public page's request.
      if (userId.current) queryClient.clear();
      userId.current = undefined;
      setAccessToken(undefined);
      setSession(restored);
    },
    [queryClient],
  );

  useEffect(() => {
    let active = true;
    restore().then(
      (restored) => {
        if (!active) return;
        open(restored);
      },
      (error: unknown) => {
        if (!active) return;
        setSession({
          status: 'loading',
          error:
            error instanceof ApiError
              ? error.message
              : 'Something went wrong. Try again.',
        });
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, open]);

  useEffect(() => {
    // An API call found the access token expired (or the account disabled).
    // A renewal that fails for another reason throws, so that call fails with
    // the real cause and the person stays signed in.
    onSessionExpired(async () => {
      const expiredUserId = userId.current;
      const renewed = await restore();
      // Signed out, or signed in again, while this was waiting.
      if (userId.current !== expiredUserId) return false;
      if (renewed.status === 'signedIn' && renewed.user.id !== expiredUserId) {
        // Another tab signed in as someone else. Reload, so nothing of the
        // previous person stays on screen and their request is not repeated.
        setAccessToken(undefined);
        queryClient.clear();
        window.location.reload();
        return false;
      }
      open(renewed);
      return renewed.status === 'signedIn';
    });
  }, [open, queryClient]);

  async function login(input: {
    identifier: string;
    password: string;
    remember: boolean;
  }) {
    const { accessToken, user } = await authApi.login(input);
    setLogoutPending(false);
    // An expired session can leave the previous person's data behind.
    queryClient.clear();
    open({ status: 'signedIn', user, accessToken });
  }

  async function logout() {
    const reachedServer = await endServerSession();
    // Sign out locally even if the server is unreachable.
    open({ status: 'signedOut', loggedOut: true });
    return reachedServer;
  }

  function retry() {
    setSession({ status: 'loading' });
    setAttempt((count) => count + 1);
  }

  return (
    <SessionContext.Provider value={{ ...session, login, logout, retry }}>
      {children}
    </SessionContext.Provider>
  );
}
