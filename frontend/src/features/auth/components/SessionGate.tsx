import { Outlet } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useSession } from '../hooks/useSession';

/** Offers a retry when the server could not say who is signed in. */
export function SessionGate() {
  const session = useSession();
  if (session.status !== 'loading' || !session.error) return <Outlet />;
  return (
    <main className="mx-auto flex min-h-svh max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="workspace-title">Your sign-in could not be checked</h1>
      <p role="alert" className="text-sm text-muted-foreground">
        {session.error}
      </p>
      <Button type="button" onClick={session.retry}>
        Try again
      </Button>
    </main>
  );
}
