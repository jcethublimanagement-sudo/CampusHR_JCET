import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { punchAttendance, type AttendanceRecord } from '../api/attendance';
import { campusClock, campusToday } from '../api/attendance-summary';

/** A punch out this soon after punching in is more likely a second click. */
const LIKELY_MISTAKE_MS = 10 * 60_000;

/** The web's punch button: it does what its label says, or nothing. */
export function usePunch(today: AttendanceRecord | null | undefined) {
  const queryClient = useQueryClient();
  const action = today?.checkIn ? 'CHECK_OUT' : 'CHECK_IN';
  const { mutate, isPending } = useMutation({
    mutationFn: () =>
      punchAttendance({
        source: 'WEB',
        action,
        date: today?.date.slice(0, 10) ?? campusToday(),
      }),
    onSuccess: () => {
      toast.success(
        action === 'CHECK_OUT'
          ? 'Successfully punched out. Have a great evening!'
          : 'Successfully punched in. Have a productive day!',
      );
    },
    onError: (error) => {
      toast.error(error.message);
    },
    // Also after a refusal: the day may have changed in another window.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ['attendance'] }),
  });

  const punch = () => {
    if (
      today?.checkIn &&
      Date.now() - Date.parse(today.checkIn) < LIKELY_MISTAKE_MS &&
      !window.confirm(
        `You punched in at ${campusClock(today.checkIn)}. Punch out now and end your day?`,
      )
    )
      return;
    mutate();
  };
  return { punch, isPending };
}
