import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X, Clock, Calendar, Ban } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useSession } from '@/features/auth/hooks/useSession';
import { campusClock } from '../api/attendance-summary';
import {
  ATTENDANCE_STATUS_MAP,
  listAttendanceCorrections,
  reviewAttendanceCorrection,
  cancelAttendanceCorrection,
  type AttendanceCorrection,
} from '../api/attendance';

// The most the server sends at once.
const QUEUE_LIMIT = 200;

export function CorrectionsQueueDrawer({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['attendance', 'corrections', 'pending'],
    queryFn: () =>
      listAttendanceCorrections({ status: 'PENDING', limit: QUEUE_LIMIT }),
    enabled: open,
  });

  const reviewMutation = useMutation({
    mutationFn: ({
      id,
      status,
      reviewNote,
    }: {
      id: string;
      status: 'APPROVED' | 'REJECTED';
      reviewNote?: string;
    }) => reviewAttendanceCorrection(id, { status, reviewNote }),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['attendance'] });
      toast.success(
        variables.status === 'APPROVED'
          ? 'Correction request approved and attendance record updated.'
          : 'Correction request rejected.',
      );
    },
    onError: (err: unknown) => {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to review correction request.',
      );
    },
  });

  const session = useSession();
  const currentEmployeeId =
    session.status === 'signedIn' ? session.user.employeeId : null;

  const cancelMutation = useMutation({
    mutationFn: (id: string) => cancelAttendanceCorrection(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['attendance'] });
      toast.success('Correction request cancelled.');
    },
    onError: (err: unknown) => {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to cancel correction request.',
      );
    },
  });

  const pendingItems = data?.data ?? [];
  const total = data?.meta.total ?? 0;

  const handleReview = (id: string, status: 'APPROVED' | 'REJECTED') => {
    const note = reviewNotes[id];
    reviewMutation.mutate({ id, status, reviewNote: note });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader className="mb-4">
          <SheetTitle className="flex items-center gap-2">
            <span>Attendance Corrections Queue</span>
            {total > 0 && (
              <Badge variant="secondary" className="tabular-nums">
                {total} Pending
              </Badge>
            )}
          </SheetTitle>
          <SheetDescription>
            Review and decide missed-punch correction requests submitted by
            faculty and staff.
          </SheetDescription>
        </SheetHeader>

        {isError && (
          <div
            role="alert"
            className="mx-4 flex flex-wrap items-center gap-2 text-sm text-destructive"
          >
            {data
              ? 'This list may be out of date. It could not be refreshed.'
              : 'Correction requests could not be loaded.'}
            <Button
              variant="outline"
              size="sm"
              disabled={isFetching}
              onClick={() => void refetch()}
            >
              Try again
            </Button>
          </div>
        )}

        {isLoading ? (
          <div className="px-4">
            <LoadingRows
              label="Loading correction requests…"
              rows={3}
              className="h-48"
            />
          </div>
        ) : !data ? null : pendingItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <h4 className="font-semibold text-foreground">All caught up</h4>
            <p className="mt-1 max-w-[280px] text-sm text-muted-foreground">
              There are no pending attendance correction requests waiting for
              your approval.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {total > pendingItems.length && (
              <p className="text-sm text-muted-foreground">
                Showing {pendingItems.length} of {total}. Decide these to see
                the rest.
              </p>
            )}
            {pendingItems.map((item: AttendanceCorrection) => {
              const isMine = item.employee.id === currentEmployeeId;
              const canDecide = !isMine && item.canDecide !== false;
              return (
                <div
                  key={item.id}
                  className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground text-sm">
                          {item.employee.firstName} {item.employee.lastName}
                        </span>
                        <Badge variant="outline" className="text-[10px]">
                          {item.employee.department.code}
                        </Badge>
                      </div>
                      <span className="text-xs font-mono text-muted-foreground">
                        {item.employee.employeeCode}
                      </span>
                    </div>
                    <Badge variant="secondary" className="text-xs">
                      {ATTENDANCE_STATUS_MAP[item.requestedStatus]}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs bg-muted/30 p-2.5 rounded-lg border border-border/40">
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      <Calendar className="h-3.5 w-3.5 text-primary" />
                      <span>
                        Date:{' '}
                        <b>{new Date(item.date).toISOString().split('T')[0]}</b>
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      <Clock className="h-3.5 w-3.5 text-primary" />
                      <span>
                        {campusClock(item.requestedCheckIn)} –{' '}
                        {campusClock(item.requestedCheckOut)}
                      </span>
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Reason:
                    </span>
                    <p className="text-xs text-foreground mt-0.5 italic">
                      "{item.reason}"
                    </p>
                  </div>

                  <div className="pt-1">
                    {canDecide ? (
                      <Input
                        aria-label={`Decision note for ${item.employee.firstName} ${item.employee.lastName}`}
                        placeholder="Decision note (optional)..."
                        value={reviewNotes[item.id] || ''}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({
                            ...prev,
                            [item.id]: e.target.value,
                          }))
                        }
                        className="h-8 text-xs mb-3"
                      />
                    ) : (
                      <p className="mb-3 text-xs text-muted-foreground">
                        {isMine
                          ? 'Someone else has to decide your own request.'
                          : 'This request is waiting for another approver.'}
                      </p>
                    )}
                    <div className="flex items-center gap-2 justify-end">
                      {isMine && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="mr-auto h-8 text-xs text-muted-foreground hover:text-destructive"
                          disabled={cancelMutation.isPending}
                          onClick={() => cancelMutation.mutate(item.id)}
                        >
                          <Ban className="mr-1 h-3.5 w-3.5" />
                          Cancel My Request
                        </Button>
                      )}
                      {canDecide && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                            disabled={reviewMutation.isPending}
                            onClick={() => handleReview(item.id, 'REJECTED')}
                          >
                            <X className="mr-1 h-3.5 w-3.5" />
                            Reject
                          </Button>
                          <Button
                            size="sm"
                            className="h-8 text-xs"
                            disabled={reviewMutation.isPending}
                            onClick={() => handleReview(item.id, 'APPROVED')}
                          >
                            <Check className="mr-1 h-3.5 w-3.5" />
                            Approve
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
