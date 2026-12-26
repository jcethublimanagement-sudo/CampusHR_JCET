import { useEffect } from 'react';
import { Link, useRouteError } from 'react-router-dom';
import { Button } from '@/components/ui/button';

// How Chrome, Firefox and Safari report a page script that no longer exists,
// which happens when the site was updated while it was open.
const MISSING_SCRIPT =
  /dynamically imported module|importing a module script failed|not a valid javascript mime type|unable to preload css/i;

export default function RouteErrorPage() {
  const error = useRouteError();
  const isMissingScript =
    error instanceof Error && MISSING_SCRIPT.test(error.message);
  const [title, detail] = !isMissingScript
    ? [
        'Something went wrong',
        'This page could not be shown. Reload it, or return to your workspace.',
      ]
    : navigator.onLine
      ? ['CampusHR was updated', 'Reload to continue.']
      : [
          'You are offline',
          'Check your internet connection, then reload to continue.',
        ];

  useEffect(() => {
    console.error('Page failed to load.', error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-svh max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="workspace-title">{title}</h1>
      <p className="text-sm text-muted-foreground">{detail}</p>
      <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
        <Button type="button" onClick={() => window.location.reload()}>
          Reload CampusHR
        </Button>
        <Button variant="outline" asChild>
          <Link to="/dashboard">Return to Workspace</Link>
        </Button>
      </div>
    </main>
  );
}
