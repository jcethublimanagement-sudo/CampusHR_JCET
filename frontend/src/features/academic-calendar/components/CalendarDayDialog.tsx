import { useState } from 'react';
import { flushSync } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { WorkflowDialog } from '@/components/shared/WorkflowDialog';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { usePendingAction } from '@/lib/usePendingAction';
import {
  deleteCalendarDay,
  deleteCalendarPeriod,
  fetchCalendarDay,
  type CalendarDay,
} from '../api/academicCalendar';
import { appliesTo, DAY_TYPE_CONFIG } from '../utils/dayTypes';

/** One entry's details, with edit and remove for those who manage it. */
export function CalendarDayDialog({
  day,
  others,
  canManage,
  onSelect,
  onEdit,
  onSaved,
  onClose,
}: {
  day: CalendarDay;
  /** Other entries on the same date. */
  others: CalendarDay[];
  canManage: boolean;
  onSelect: (day: CalendarDay) => void;
  onEdit: () => void;
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const { pending, run } = usePendingAction();
  const [error, setError] = useState<string | null>(null);
  const details = useQuery({
    queryKey: ['academic-calendar', 'day', day.id],
    queryFn: () => fetchCalendarDay(day.id),
    enabled: canManage,
  });
  const period = details.data?.period;
  const config = DAY_TYPE_CONFIG[day.dayType];
  const name = day.title || config.label;
  const date = day.date.slice(0, 10);

  async function remove(question: string, action: () => Promise<unknown>) {
    if (!window.confirm(question)) return;
    setError(null);
    try {
      await action();
      // Closed first, so the refresh does not ask for the entry just removed.
      flushSync(onClose);
      await onSaved();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not remove. Try again.',
      );
    }
  }

  return (
    <WorkflowDialog
      error={error}
      busy={pending}
      onDismiss={onClose}
      className="p-6 sm:max-w-md"
    >
      <span
        className={cn(
          'inline-flex rounded border px-2 py-0.5 text-xs font-semibold',
          config.badgeClass,
        )}
      >
        {config.label}
      </span>
      <DialogTitle className="mt-2 text-lg font-bold break-words">
        {name}
      </DialogTitle>
      <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">
        {date}
      </p>

      <dl className="mt-4 space-y-2.5 border-t border-border pt-3 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Status</dt>
          <dd
            className={cn(
              'font-semibold',
              day.isWorkingDay ? 'text-positive-ink' : 'text-negative-ink',
            )}
          >
            {day.isWorkingDay ? 'Working day' : 'Not a working day'}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Applies to</dt>
          <dd>{appliesTo(day)}</dd>
        </div>
        {period && period.days > 1 && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Whole period</dt>
            <dd className="tabular-nums">
              {period.startDate} to {period.endDate}
            </dd>
          </div>
        )}
      </dl>
      {day.description && (
        <p className="mt-3 rounded bg-muted p-2 text-sm text-muted-foreground">
          {day.description}
        </p>
      )}

      {others.length > 0 && (
        <div className="mt-4 text-sm">
          <h3 className="font-medium">Also on this date</h3>
          <ul>
            {others.map((other) => (
              <li key={other.id}>
                <button
                  type="button"
                  className="min-h-11 text-left text-interactive underline underline-offset-2"
                  onClick={() => onSelect(other)}
                >
                  {other.title || DAY_TYPE_CONFIG[other.dayType].label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-border pt-3">
        {canManage && (
          <>
            {period && period.days > 1 && (
              <Button
                variant="destructive"
                disabled={pending}
                onClick={() =>
                  void run(() =>
                    remove(
                      `Remove all ${period.days} dates of "${name}", ${period.startDate} to ${period.endDate}?`,
                      () => deleteCalendarPeriod(day.id),
                    ),
                  )
                }
              >
                <Trash2 /> Remove whole period
              </Button>
            )}
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() =>
                void run(() =>
                  remove(`Remove "${name}" on ${date}?`, () =>
                    deleteCalendarDay(day.id),
                  ),
                )
              }
            >
              <Trash2 /> Remove this date
            </Button>
            <Button variant="outline" disabled={pending} onClick={onEdit}>
              <Pencil /> Edit
            </Button>
          </>
        )}
        <Button variant="outline" disabled={pending} onClick={onClose}>
          Close
        </Button>
      </div>
    </WorkflowDialog>
  );
}
