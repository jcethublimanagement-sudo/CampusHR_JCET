import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { Check, LoaderCircle, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { SectionHeader } from '@/components/shared/PageHeader';
import { StatusBadge, type Status } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useSession } from '@/features/auth/hooks/useSession';
import { listSwapOptions } from '@/features/timetable/api/timetable';
import { showAtOnce } from '@/lib/optimistic';
import { ApiError, apiRequest } from '@/services/api';

interface SwapItem {
  id: string;
  requesterEmployeeId: string;
  peerEmployeeId: string;
  requesterDate: string;
  peerDate: string;
  reason: string;
  status:
    'PENDING_PEER' | 'PENDING_HOD' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  requesterEmployee: { firstName: string; lastName: string };
  peerEmployee: { firstName: string; lastName: string };
  requesterEntry: {
    day: string;
    startPeriod: number;
    subject: { code: string; name: string };
    semester: number;
    section: string;
  };
  peerEntry: {
    day: string;
    startPeriod: number;
    subject: { code: string; name: string };
    semester: number;
    section: string;
  };
}

const SWAP_STATUS_LABEL = {
  PENDING_PEER: 'Awaiting colleague',
  PENDING_HOD: 'Awaiting approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
} as const;

const SWAP_STATUS_TONE: Record<SwapItem['status'], Status> = {
  PENDING_PEER: 'Pending',
  PENDING_HOD: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

export function ClassSwapsPanel({ canReview }: { canReview: boolean }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const myEmployeeId =
    session.status === 'signedIn' ? session.user.employeeId : null;

  // The timetable and swap alerts link straight to this section.
  const { hash, search } = useLocation();
  const isLinked =
    hash === '#class-swaps' ||
    new URLSearchParams(search).get('view') === 'swaps';
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (isLinked) section.current?.scrollIntoView();
  }, [isLinked]);

  const [open, setOpen] = useState(false);
  const [reqEntryId, setReqEntryId] = useState('');
  const [peerEntryId, setPeerEntryId] = useState('');
  const [reqDate, setReqDate] = useState('');
  const [peerDate, setPeerDate] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState('');

  const swapsQuery = useQuery({
    queryKey: ['substitution', 'swaps'],
    queryFn: async () =>
      ((await apiRequest('/substitution/swaps')) as { data: SwapItem[] }).data,
  });

  const entriesQuery = useQuery({
    queryKey: ['timetable', 'entries', 'swap-options'],
    queryFn: listSwapOptions,
    enabled: open && Boolean(myEmployeeId),
  });

  const myEntries = (entriesQuery.data ?? []).filter(
    (e) => e.faculty.id === myEmployeeId,
  );
  const peerEntries = (entriesQuery.data ?? []).filter(
    (e) => e.faculty.id !== myEmployeeId,
  );

  const optionsPlaceholder = (count: number, choose: string, none: string) =>
    entriesQuery.isError
      ? 'Could not load classes'
      : !entriesQuery.data
        ? 'Loading…'
        : count
          ? choose
          : none;

  const createSwap = useMutation({
    mutationFn: () =>
      apiRequest('/substitution/swaps', {
        method: 'POST',
        body: {
          requesterEntryId: reqEntryId,
          peerEntryId,
          requesterDate: reqDate,
          peerDate,
          reason: reason.trim(),
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['substitution', 'swaps'],
      });
      toast.success('Class swap proposal sent to colleague.');
      setOpen(false);
      setReqEntryId('');
      setPeerEntryId('');
      setReqDate('');
      setPeerDate('');
      setReason('');
      setFormError('');
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError ? err.message : 'Could not propose class swap.',
      );
    },
  });

  const actionFailed = (err: unknown) =>
    toast.error(
      err instanceof ApiError
        ? err.message
        : 'Something went wrong. Try again.',
    );

  const respondPeer = useMutation({
    onError: actionFailed,
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) =>
      apiRequest(`/substitution/swaps/${id}/peer`, {
        method: 'PATCH',
        body: { accept },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['substitution', 'swaps'],
      });
      toast.success('Response recorded.');
    },
  });

  const reviewHod = useMutation({
    onError: actionFailed,
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      apiRequest(`/substitution/swaps/${id}/review`, {
        method: 'PATCH',
        body: { approve },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['substitution', 'swaps'],
      });
      toast.success('Swap decision saved.');
    },
  });

  const cancelSwap = useMutation({
    onMutate: (id) =>
      showAtOnce<SwapItem[]>(queryClient, ['substitution', 'swaps'], (shown) =>
        shown.map((swap) =>
          swap.id === id ? { ...swap, status: 'CANCELLED' } : swap,
        ),
      ),
    onError: (error, _id, undo) => {
      undo?.();
      actionFailed(error);
    },
    mutationFn: (id: string) =>
      apiRequest(`/substitution/swaps/${id}/cancel`, { method: 'PATCH' }),
    onSuccess: () => toast.success('Swap request cancelled.'),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ['substitution', 'swaps'] }),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (
      !reqEntryId ||
      !peerEntryId ||
      !reqDate ||
      !peerDate ||
      reason.trim().length < 5
    ) {
      setFormError('Fill all fields and enter a short reason (5+ characters).');
      return;
    }
    setFormError('');
    createSwap.mutate();
  }

  const swaps = swapsQuery.data ?? [];

  return (
    <section ref={section} id="class-swaps" className="flex flex-col gap-3">
      <SectionHeader
        title="Mutual class swaps"
        description="Exchange scheduled slots with a department colleague (colleague confirmation, then HOD approval)."
        action={
          myEmployeeId ? (
            <Button type="button" size="sm" onClick={() => setOpen(true)}>
              <Plus />
              Propose swap
            </Button>
          ) : undefined
        }
      />

      {swapsQuery.isLoading ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : swapsQuery.isError ? (
        <Card className="p-4 text-sm">
          <p role="alert">Couldn’t load class swaps.</p>
          <Button
            type="button"
            variant="outline"
            className="w-fit"
            onClick={() => void swapsQuery.refetch()}
          >
            Try again
          </Button>
        </Card>
      ) : swaps.length === 0 ? (
        <Card className="p-4 text-sm text-muted-foreground">
          No mutual class swap requests recorded.
        </Card>
      ) : (
        <Card className="divide-y overflow-hidden py-0">
          {swaps.map((s) => {
            const isPeer = s.peerEmployeeId === myEmployeeId;
            const isRequester = s.requesterEmployeeId === myEmployeeId;
            return (
              <div
                key={s.id}
                className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      status={SWAP_STATUS_TONE[s.status]}
                      label={SWAP_STATUS_LABEL[s.status]}
                    />
                    <span className="font-medium text-foreground">
                      {s.requesterEmployee.firstName}{' '}
                      {s.requesterEmployee.lastName} (
                      {s.requesterEntry.subject.code},{' '}
                      {s.requesterDate.slice(0, 10)}) ↔{' '}
                      {s.peerEmployee.firstName} {s.peerEmployee.lastName} (
                      {s.peerEntry.subject.code}, {s.peerDate.slice(0, 10)})
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {s.reason}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  {isPeer && s.status === 'PENDING_PEER' && (
                    <>
                      <Button
                        size="sm"
                        onClick={() =>
                          respondPeer.mutate({ id: s.id, accept: true })
                        }
                      >
                        <Check className="size-3.5" />
                        Accept
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          respondPeer.mutate({ id: s.id, accept: false })
                        }
                      >
                        <X className="size-3.5" />
                        Decline
                      </Button>
                    </>
                  )}
                  {canReview &&
                    !isPeer &&
                    !isRequester &&
                    s.status === 'PENDING_HOD' && (
                      <>
                        <Button
                          size="sm"
                          onClick={() =>
                            reviewHod.mutate({ id: s.id, approve: true })
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            reviewHod.mutate({ id: s.id, approve: false })
                          }
                        >
                          Reject
                        </Button>
                      </>
                    )}
                  {isRequester &&
                    (s.status === 'PENDING_PEER' ||
                      s.status === 'PENDING_HOD') && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => cancelSwap.mutate(s.id)}
                      >
                        Cancel
                      </Button>
                    )}
                </div>
              </div>
            );
          })}
        </Card>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="sm:max-w-lg"
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Propose Mutual Class Swap</DialogTitle>
            <DialogDescription>
              Pick one of your scheduled classes and a colleague’s class in your
              department.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <Field>
              <FieldLabel htmlFor="swap-my-entry">Your Class</FieldLabel>
              <Select value={reqEntryId} onValueChange={setReqEntryId}>
                <SelectTrigger id="swap-my-entry">
                  <SelectValue
                    placeholder={optionsPlaceholder(
                      myEntries.length,
                      'Choose your class',
                      'You have no classes in your department yet',
                    )}
                  />
                </SelectTrigger>
                <SelectContent>
                  {myEntries.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.day} P{e.startPeriod} · {e.subject.code} (Sem{' '}
                      {e.semester}
                      {e.section})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="swap-my-date">Your Class Date</FieldLabel>
              <Input
                id="swap-my-date"
                type="date"
                value={reqDate}
                onChange={(e) => setReqDate(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="swap-peer-entry">
                Colleague’s Class
              </FieldLabel>
              <Select value={peerEntryId} onValueChange={setPeerEntryId}>
                <SelectTrigger id="swap-peer-entry">
                  <SelectValue
                    placeholder={optionsPlaceholder(
                      peerEntries.length,
                      'Choose a colleague’s class',
                      'No colleague has a class yet',
                    )}
                  />
                </SelectTrigger>
                <SelectContent>
                  {peerEntries.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.faculty.name} · {e.day} P{e.startPeriod} ·{' '}
                      {e.subject.code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="swap-peer-date">
                Colleague’s Class Date
              </FieldLabel>
              <Input
                id="swap-peer-date"
                type="date"
                value={peerDate}
                onChange={(e) => setPeerDate(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="swap-reason">Reason</FieldLabel>
              <Textarea
                id="swap-reason"
                rows={2}
                placeholder="e.g., Attending university BOS meeting"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            {formError && (
              <p role="alert" className="text-xs text-destructive">
                {formError}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createSwap.isPending}>
                {createSwap.isPending && (
                  <LoaderCircle className="size-4 animate-spin" />
                )}
                Send Proposal
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
