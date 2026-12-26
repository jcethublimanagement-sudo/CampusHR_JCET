import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { LogIn, LogOut, Clock, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@/features/auth/hooks/useCan';
import { getTodayAttendance, punchAttendance } from '../api/attendance';
import { campusClock, campusToday } from '../api/attendance-summary';
import { AttendanceStatusBadge } from './AttendanceStatusBadge';
import { CorrectionRequestDialog } from './CorrectionRequestDialog';

export function PunchCard() {
  const can = useCan();
  const canCheckIn = can('attendance.check_in');
  const queryClient = useQueryClient();
  const [correctionOpen, setCorrectionOpen] = useState(false);

  const {
    data: today,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['attendance', 'today'],
    queryFn: getTodayAttendance,
    enabled: canCheckIn,
  });

  const punchMutation = useMutation({
    mutationFn: () => punchAttendance({ source: 'WEB' }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['attendance'] });
      if (data?.checkOut) {
        toast.success('Successfully punched out. Have a great evening!');
      } else {
        toast.success('Successfully punched in. Have a productive day!');
      }
    },
    onError: (err: unknown) => {
      toast.error(
        err instanceof Error ? err.message : 'Failed to record punch.',
      );
    },
  });

  const isCheckedIn = Boolean(today?.checkIn);
  const isCheckedOut = Boolean(today?.checkOut);

  return (
    <>
      {isError && (
        <div role="alert">
          Today's attendance could not be loaded.{' '}
          <Button onClick={() => void refetch()}>Retry</Button>
        </div>
      )}
      <Card className="border-border/60 bg-gradient-to-r from-card via-card to-primary/5 shadow-sm">
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Clock className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-foreground">
                  Today's Attendance
                </h3>
                {today && <AttendanceStatusBadge status={today.status} />}
              </div>
              <p className="text-sm text-muted-foreground">
                {isCheckedOut
                  ? `Completed: In at ${campusClock(today?.checkIn)} • Out at ${campusClock(today?.checkOut)}`
                  : isCheckedIn
                    ? `Punched in at ${campusClock(today?.checkIn)} • Shift in progress`
                    : today?.status === 'ON_DUTY'
                      ? 'You are on duty today, so no punch is needed.'
                      : today?.status === 'ON_LEAVE'
                        ? 'You are on leave today.'
                        : 'You haven’t checked in for today yet.'}
              </p>
            </div>
          </div>

          {!canCheckIn ? (
            <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground border border-border/50">
              <span className="font-semibold text-foreground">
                Admin Account:
              </span>{' '}
              Your role does not allow self-punch attendance. Contact HR if your
              access needs updating.
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCorrectionOpen(true)}
                className="text-xs"
              >
                <AlertCircle className="mr-1.5 h-3.5 w-3.5" />
                Request Correction
              </Button>

              {!isCheckedOut && (
                <Button
                  size="sm"
                  onClick={() => punchMutation.mutate()}
                  disabled={punchMutation.isPending || isLoading || isError}
                  className={
                    isCheckedIn
                      ? 'bg-amber-600 hover:bg-amber-700 text-white'
                      : 'bg-primary'
                  }
                >
                  {isCheckedIn ? (
                    <>
                      <LogOut className="mr-1.5 h-4 w-4" />
                      Punch Out
                    </>
                  ) : (
                    <>
                      <LogIn className="mr-1.5 h-4 w-4" />
                      Punch In
                    </>
                  )}
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <CorrectionRequestDialog
        open={correctionOpen}
        onOpenChange={setCorrectionOpen}
        defaultDate={campusToday()}
      />
    </>
  );
}
