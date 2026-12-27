import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Shows a change on screen before the server has answered. Returns the undo to
 * run if it is refused; refetch when it settles either way.
 */
export async function showAtOnce<T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  change: (shown: T) => T,
) {
  // An older answer still on its way would put the old value back.
  await queryClient.cancelQueries({ queryKey });
  const before = queryClient.getQueriesData<T>({ queryKey });
  queryClient.setQueriesData<T>({ queryKey }, (shown) =>
    shown === undefined ? undefined : change(shown),
  );
  return () => {
    for (const [key, data] of before) queryClient.setQueryData(key, data);
  };
}
