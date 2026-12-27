import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { showAtOnce } from '@/lib/optimistic';
import { ApiError } from '@/services/api';
import { readSignupSwitch, setSignupSwitch } from '../api/account-requests';

const queryKey = ['signup', 'switch'];
const errorText = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : 'Something went wrong. Try again.';

/** Principal and Super Admin: opens or closes the public Create account page. */
export function SignupSwitch() {
  const queryClient = useQueryClient();
  const state = useQuery({ queryKey, queryFn: readSignupSwitch });
  const change = useMutation({
    mutationFn: setSignupSwitch,
    onMutate: (open) =>
      showAtOnce<Awaited<ReturnType<typeof readSignupSwitch>>>(
        queryClient,
        queryKey,
        (shown) => ({ ...shown, open }),
      ),
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKey, saved);
      toast.success(
        saved.open
          ? 'Staff can create accounts now.'
          : 'Creating accounts is turned off.',
      );
    },
    onError: (error, _open, undo) => {
      undo?.();
      toast.error(errorText(error));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  if (state.isPending) return <Skeleton className="h-20 w-full" />;
  if (state.isLoadingError)
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
        <p className="text-sm">Couldn’t check whether sign-up is on.</p>
        <Button variant="outline" onClick={() => void state.refetch()}>
          Try again
        </Button>
      </div>
    );
  const { open, available } = state.data!;
  return (
    <section
      aria-label="Create account page"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
    >
      <div className="flex min-w-0 flex-1 basis-52 flex-col gap-1">
        <p className="font-semibold" role="status">
          Create account is {open ? 'on' : 'off'}
        </p>
        <p className="text-sm text-muted-foreground">
          {!available
            ? 'Email is not set up on the server, so staff can’t use the page yet.'
            : open
              ? 'Anyone with the link can ask for an account. You still approve each one.'
              : 'The page says it is not open. People already waiting stay in the list.'}
        </p>
      </div>
      <Button
        variant={open ? 'outline' : 'default'}
        disabled={change.isPending}
        aria-busy={change.isPending}
        onClick={() => change.mutate(!open)}
      >
        {open ? 'Turn off' : 'Turn on'}
        <span className="sr-only"> creating accounts</span>
      </Button>
    </section>
  );
}
