import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, LoaderCircle, Save } from 'lucide-react';
import { toast } from 'sonner';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  getAttendanceSettings,
  updateAttendanceSettings,
  type AttendanceSettings,
} from '../api/attendance';

const FIELDS = [
  { key: 'workDayStart', label: 'Start time', type: 'time' },
  { key: 'workDayEnd', label: 'End time', type: 'time' },
  {
    key: 'gracePeriodMinutes',
    label: 'Late after (minutes)',
    type: 'number',
    min: 0,
    max: 120,
    step: 1,
  },
  {
    key: 'halfDayHours',
    label: 'Half day below (hours)',
    type: 'number',
    min: 1,
    max: 12,
    step: 'any',
  },
  {
    key: 'fullDayHours',
    label: 'Full day (hours)',
    type: 'number',
    min: 2,
    max: 16,
    step: 'any',
  },
  { key: 'attendanceStartDate', label: 'Count from (date)', type: 'date' },
] as const;

type Draft = Record<keyof AttendanceSettings, string>;

const toDraft = (saved: AttendanceSettings): Draft => ({
  workDayStart: saved.workDayStart,
  workDayEnd: saved.workDayEnd,
  gracePeriodMinutes: String(saved.gracePeriodMinutes),
  halfDayHours: String(saved.halfDayHours),
  fullDayHours: String(saved.fullDayHours),
  attendanceStartDate: saved.attendanceStartDate ?? '',
});

function problemWith(input: AttendanceSettings) {
  if (input.workDayStart >= input.workDayEnd)
    return 'The end time must be after the start time.';
  if (input.halfDayHours > input.fullDayHours)
    return 'Half-day hours cannot be more than full-day hours.';
  return null;
}

const useAttendanceSettings = () =>
  useQuery({
    queryKey: ['attendance', 'settings'],
    queryFn: getAttendanceSettings,
  });

/** Tells HR why nobody is shown as absent yet. */
export function StartDateHint() {
  const { data } = useAttendanceSettings();
  if (!data || data.attendanceStartDate) return null;
  return (
    <p role="status" className="mb-6 rounded-lg border bg-card p-3 text-sm">
      Nobody is shown as absent yet.{' '}
      <a
        href="#timing-attendanceStartDate"
        className="font-medium text-primary underline underline-offset-4"
      >
        Set the date attendance is counted from
      </a>
      .
    </p>
  );
}

export function AttendanceTimingsForm() {
  const queryClient = useQueryClient();
  const query = useAttendanceSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const values = draft ?? (query.data ? toDraft(query.data) : null);

  const save = useMutation({
    mutationFn: updateAttendanceSettings,
    onSuccess: (saved) => {
      queryClient.setQueryData(['attendance', 'settings'], saved);
      // The start date decides which days are shown as absent.
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      setDraft(null);
      toast.success('Attendance timings saved.');
    },
    onError: (error) => setProblem(error.message),
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!values) return;
    const input: AttendanceSettings = {
      workDayStart: values.workDayStart,
      workDayEnd: values.workDayEnd,
      gracePeriodMinutes: Number(values.gracePeriodMinutes),
      halfDayHours: Number(values.halfDayHours),
      fullDayHours: Number(values.fullDayHours),
      attendanceStartDate: values.attendanceStartDate || null,
    };
    const found = problemWith(input);
    setProblem(found);
    if (!found) save.mutate(input);
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
            <CardTitle className="text-base">Attendance timings</CardTitle>
          </div>
          <CardDescription className="text-xs">
            Used to mark new punches as present, late or half day. Days already
            recorded do not change. Nobody is absent before the date attendance
            is counted from. That date can be at most 60 days ahead, and machine
            scans before it are not kept. Full day hours are saved but do not
            change anyone’s status yet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {query.isError && !query.data ? (
            <div role="alert" className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-destructive">
                The timings could not be loaded.
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => void query.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : !values ? (
            <LoadingRows label="Loading timings…" rows={1} className="h-28" />
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
                {FIELDS.map(({ key, label, ...input }) => (
                  <div key={key} className="space-y-1.5">
                    <Label htmlFor={`timing-${key}`} className="text-xs">
                      {label}
                    </Label>
                    <Input
                      id={`timing-${key}`}
                      {...input}
                      required={key !== 'attendanceStartDate'}
                      value={values[key]}
                      onChange={(event) =>
                        setDraft({ ...values, [key]: event.target.value })
                      }
                    />
                  </div>
                ))}
              </div>
              {problem && (
                <p role="alert" className="text-sm text-destructive">
                  {problem}
                </p>
              )}
              <div className="flex justify-end">
                <Button type="submit" disabled={save.isPending || !draft}>
                  {save.isPending ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Save timings
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </form>
  );
}
