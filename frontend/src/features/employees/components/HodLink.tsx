import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Link2, LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/services/api';
import {
  createHodLink,
  readHodLink,
  turnOffHodLink,
} from '../api/account-requests';

const queryKey = ['signup', 'hod-link'];
const errorText = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : 'Something went wrong. Try again.';
const until = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'long',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});

/** Principal and Super Admin: the link HODs use to ask for their account. */
export function HodLink() {
  const queryClient = useQueryClient();
  const link = useQuery({ queryKey, queryFn: readHodLink });
  const create = useMutation({
    mutationFn: createHodLink,
    onSuccess: (created) => queryClient.setQueryData(queryKey, created),
    onError: (error) => toast.error(errorText(error)),
  });
  const turnOff = useMutation({
    mutationFn: turnOffHodLink,
    onSuccess: () => {
      queryClient.setQueryData(queryKey, null);
      toast.success('The HOD link is turned off.');
    },
    onError: (error) => toast.error(errorText(error)),
  });

  if (link.isPending) return <Skeleton className="h-20 w-full" />;
  if (link.isLoadingError)
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
        <p className="text-sm">Couldn’t load the HOD link.</p>
        <Button variant="outline" onClick={() => void link.refetch()}>
          Try again
        </Button>
      </div>
    );

  if (!link.data)
    return (
      <section
        aria-label="HOD link"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
      >
        <div className="flex min-w-0 flex-1 basis-52 flex-col gap-1">
          <p className="font-semibold">HOD link</p>
          <p className="text-sm text-muted-foreground">
            Send it to HODs who don’t have an account yet. It works even when
            Create account is off. You still approve each one.
          </p>
        </div>
        <Button
          variant="outline"
          disabled={create.isPending}
          aria-busy={create.isPending}
          onClick={() => create.mutate()}
        >
          {create.isPending ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <Link2 aria-hidden="true" />
          )}
          Create HOD link
        </Button>
      </section>
    );

  // After the #, so the token never reaches a server's logs.
  const url = `${window.location.origin}/create-account#hod=${link.data.token}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('HOD link copied. Send it only to HODs.');
    } catch {
      toast.error('Couldn’t copy. Select the link and copy it yourself.');
    }
  }
  return (
    <section
      aria-label="HOD link"
      className="flex flex-col gap-3 rounded-xl border p-4"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="hod-link" className="font-semibold">
          HOD link
        </label>
        <p id="hod-link-hint" className="text-sm text-muted-foreground">
          Works until {until.format(new Date(link.data.expiresAt))}. Send it
          only to HODs who don’t have an account yet. It works even when Create
          account is off. You still approve each one.
        </p>
      </div>
      <Input
        id="hod-link"
        readOnly
        value={url}
        aria-describedby="hod-link-hint"
        onFocus={(event) => event.target.select()}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          disabled={turnOff.isPending}
          aria-busy={turnOff.isPending}
          onClick={() => turnOff.mutate()}
        >
          Turn off<span className="sr-only"> the HOD link</span>
        </Button>
        <Button onClick={() => void copy()}>
          <Copy aria-hidden="true" />
          Copy link
        </Button>
      </div>
    </section>
  );
}
