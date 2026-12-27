import { createContext, useContext } from 'react';
import type { SessionUser } from '../api/auth';

export type Session =
  // `error`: the server could not say who is signed in; offer `retry`.
  | { status: 'loading'; error?: string }
  // `loggedOut`: ended by the user, so the next sign-in starts fresh.
  | { status: 'signedOut'; loggedOut?: boolean }
  | { status: 'signedIn'; user: SessionUser };

export const SessionContext = createContext<
  | (Session & {
      login: (input: {
        identifier: string;
        password: string;
        remember: boolean;
      }) => Promise<void>;
      /** False when the server could not be told; it is then told later. */
      logout: () => Promise<boolean>;
      retry: () => void;
    })
  | null
>(null);

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used within Providers.');
  return context;
}
