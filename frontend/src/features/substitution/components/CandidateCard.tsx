import { AlertTriangle, ArrowRight } from 'lucide-react';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { type Candidate } from '../api/substitution';

export function CandidateCard({
  candidate,
  best,
  departmentId,
  onAssign,
}: {
  candidate: Candidate;
  /** The department that owns the class. */
  departmentId: number;
  best: boolean;
  onAssign: (trigger: HTMLButtonElement) => void;
}) {
  const { faculty, points, hoursAfter, maxHours, eligible, reason } = candidate;

  const isAtCapacity =
    !eligible &&
    (reason?.toLowerCase().includes('limit') ||
      reason?.toLowerCase().includes('capacity') ||
      reason?.toLowerCase().includes('hour') ||
      (maxHours !== null && hoursAfter > maxHours));

  const badgeStatus = best
    ? ('Available' as const)
    : eligible
      ? ('Available' as const)
      : isAtCapacity
        ? ('At Capacity' as const)
        : ('Rejected' as const);

  const badgeLabel = best
    ? 'Recommended'
    : eligible
      ? 'Available'
      : isAtCapacity
        ? 'At capacity'
        : 'Unavailable';

  return (
    <Card
      className={cn(
        'candidate-card',
        best && 'border-primary shadow-sm',
        !eligible && 'border-destructive/30 bg-card/60',
      )}
      data-best={best}
    >
      <CardContent className="flex flex-col gap-3.5 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className="truncate text-sm font-semibold text-primary">
              {faculty.name}
            </h4>
            <p className="truncate text-xs text-muted-foreground">
              {faculty.designation} · {faculty.department.code}
            </p>
          </div>
          <StatusBadge status={badgeStatus} label={badgeLabel} />
        </div>

        <div className="flex flex-col gap-1.5 border-y py-2 text-xs text-muted-foreground">
          <div className="flex items-center justify-between">
            <span>Period availability</span>
            <span className="font-medium text-foreground">
              {eligible ? 'Free this period' : 'Not available'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Subject experience</span>
            <span className="font-medium text-foreground">
              {points.subject > 0
                ? 'Recorded experience'
                : faculty.department.id === departmentId
                  ? 'Department peer'
                  : 'None recorded'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Department match</span>
            <span className="font-medium text-foreground">
              {faculty.department.code}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-1 text-xs">
          <span className="flex justify-between text-muted-foreground">
            Hours that week with this class
            <strong
              className={cn(
                'tabular-nums',
                eligible ? 'text-foreground' : 'text-destructive',
              )}
            >
              {hoursAfter}
              {maxHours !== null && ` / ${maxHours}`} h
            </strong>
          </span>
          {maxHours !== null && (
            <progress
              className="workload-meter"
              max={maxHours}
              value={Math.min(hoursAfter, maxHours)}
              aria-label={`${faculty.name}: ${hoursAfter} of ${maxHours} hours that week`}
            />
          )}
        </div>

        {reason && (
          <p className="flex items-start gap-1.5 rounded-md border border-destructive/20 bg-destructive/10 p-2.5 text-xs text-destructive">
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0"
            />
            {reason}
          </p>
        )}

        <Button
          variant={best ? 'accent' : 'outline'}
          className="mt-auto w-full"
          disabled={!eligible}
          aria-label={
            eligible
              ? `Assign Faculty · Assign ${faculty.name}`
              : `Cannot Assign ${faculty.name}`
          }
          onClick={(event) => onAssign(event.currentTarget)}
        >
          {eligible ? 'Assign Faculty' : 'Cannot Assign'}
          {eligible && <ArrowRight />}
        </Button>
      </CardContent>
    </Card>
  );
}
