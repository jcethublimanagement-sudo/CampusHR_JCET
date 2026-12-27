import { useState } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import { StatusBadge, type Status } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { showAtOnce } from '@/lib/optimistic';
import { showDate } from '@/features/employees/utils/dates';
import {
  ATTENDANCE_STATUS_MAP,
  cancelAttendanceCorrection,
  listAttendanceCorrections,
  type AttendanceCorrection,
} from '../api/attendance';
import { campusClock } from '../api/attendance-summary';

const PAGE_SIZE = 5;
const MAX_SHOWN = 200;

const STATUS_LABELS: Record<AttendanceCorrection['status'], Status> = {
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

/** The signed-in person's own correction requests, newest first. */
export function MyCorrections({ employeeId }: { employeeId: string }) {
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState(PAGE_SIZE);
  const mine = useQuery({
    queryKey: ['attendance', 'corrections', 'mine', employeeId, limit],
    queryFn: () => listAttendanceCorrections({ employeeId, limit }),
    placeholderData: keepPreviousData,
  });
  const cancel = useMutation({
    mutationFn: cancelAttendanceCorrection,
    onMutate: (id) =>
      showAtOnce<Awaited<ReturnType<typeof listAttendanceCorrections>>>(
        queryClient,
        ['attendance', 'corrections', 'mine'],
        (shown) => ({
          ...shown,
          data: shown.data.map((item) =>
            item.id === id ? { ...item, status: 'CANCELLED' as const } : item,
          ),
        }),
      ),
    onSuccess: () => toast.success('Correction request cancelled.'),
    onError: (error, _id, undo) => {
      undo?.();
      toast.error(error.message);
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ['attendance'] }),
  });

  const requests = mine.data?.data ?? [];
  const total = mine.data?.meta.total ?? 0;
  if (!mine.isError && requests.length === 0) return null;

  return (
    <section
      aria-labelledby="my-corrections-title"
      className="mb-6 rounded-xl border bg-card p-5 shadow-xs"
    >
      <h3 id="my-corrections-title" className="font-semibold text-foreground">
        My correction requests
      </h3>
      {mine.isError && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center gap-2 text-sm"
        >
          Your correction requests could not be loaded.
          <Button
            variant="outline"
            size="sm"
            onClick={() => void mine.refetch()}
          >
            Try again
          </Button>
        </div>
      )}
      <ul className="mt-2 divide-y">
        {requests.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm"
          >
            <div className="min-w-0 space-y-1">
              <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                {showDate(item.date.slice(0, 10))}
                <StatusBadge status={STATUS_LABELS[item.status]} />
              </p>
              <p className="text-muted-foreground tabular-nums">
                {ATTENDANCE_STATUS_MAP[item.requestedStatus]} ·{' '}
                {campusClock(item.requestedCheckIn)} –{' '}
                {campusClock(item.requestedCheckOut)}
              </p>
              <p className="text-muted-foreground">Reason: {item.reason}</p>
              {item.reviewNote && (
                <p className="text-foreground">
                  Reviewer’s note: {item.reviewNote}
                </p>
              )}
            </div>
            {item.status === 'PENDING' && (
              <Button
                variant="outline"
                size="sm"
                disabled={cancel.isPending}
                aria-label={`Cancel request for ${showDate(item.date.slice(0, 10))}`}
                onClick={() => cancel.mutate(item.id)}
              >
                Cancel request
              </Button>
            )}
          </li>
        ))}
      </ul>
      {total > requests.length && limit < MAX_SHOWN && (
        <Button
          variant="ghost"
          size="sm"
          disabled={mine.isFetching}
          onClick={() => setLimit(MAX_SHOWN)}
        >
          Show all {total}
        </Button>
      )}
    </section>
  );
}
