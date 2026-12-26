import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, KeyRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Detail } from '@/features/employees/components/Detail';
import { campusToday, showDate } from '@/features/employees/utils/dates';
import { ApiError } from '@/services/api';
import {
  APPROVERS,
  EXIT_TYPES,
  getExit,
  type ExitDetail,
  type ExitLetters,
} from '../api/exits';
import { showInstant } from '../utils/dates';
import { ExitActionDialog, type ExitAction } from './ExitActionDialog';
import { ExitClearances } from './ExitClearances';
import { ExitFormDialog } from './ExitFormDialog';
import { ExitHandover } from './ExitHandover';
import { ExitLetterDialog } from './ExitLetterDialog';
import { ExitStatusBadge } from './ExitStatusBadge';

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t pt-4">
      <h3 className="text-sm font-semibold text-primary">{title}</h3>
      {children}
    </section>
  );
}

/** What still stops HR from completing an approved exit. */
function CompleteStep({
  exit,
  onComplete,
}: {
  exit: ExitDetail;
  onComplete: () => void;
}) {
  const { actions } = exit;
  if (actions.completeNeedsSuperAdmin) {
    return (
      <p className="text-sm text-muted-foreground">
        This person has an HOD, Principal or Super Admin login, so only the
        Principal or a Super Admin can complete the exit.
      </p>
    );
  }
  if (!actions.complete) return null;
  const open = exit.totalSections - exit.clearedSections;
  const waiting = [
    ...(open > 0 ? [`${plural(open, 'no-dues section')} to confirm`] : []),
    ...(exit.lastWorkingDay > campusToday()
      ? [`the last working day, ${showDate(exit.lastWorkingDay)}`]
      : []),
  ];
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        disabled={waiting.length > 0}
        aria-describedby={waiting.length > 0 ? 'exit-waiting' : undefined}
        onClick={onComplete}
      >
        Complete exit
      </Button>
      {waiting.length > 0 && (
        <p id="exit-waiting" className="text-sm text-muted-foreground">
          Waiting for {waiting.join(' and ')}.
        </p>
      )}
    </div>
  );
}

function ExitBody({ exit }: { exit: ExitDetail }) {
  const [action, setAction] = useState<ExitAction | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [letter, setLetter] = useState<ExitLetters['items'][number] | null>(
    null,
  );
  const { actions, employee, letters, notice } = exit;
  const isApprovedOnce =
    exit.status === 'APPROVED' || exit.status === 'COMPLETED';

  return (
    <div className="flex flex-col gap-5 px-4 pb-6">
      {exit.isLoginStillOn && (
        <div
          role="status"
          className="flex flex-col items-start gap-2 rounded-lg border border-warning-ink/25 bg-warning-surface p-4 text-warning-ink"
        >
          <p className="text-sm">
            <strong>Login still on.</strong> Their last working day has passed,
            but they can still sign in.
          </p>
          <Button asChild variant="outline" className="text-foreground">
            <Link to={`/employees?employee=${employee.id}`}>
              <KeyRound />
              Open their login settings
            </Link>
          </Button>
        </div>
      )}

      {(actions.decide ||
        actions.edit ||
        actions.withdraw ||
        actions.cancel) && (
        <div className="flex flex-wrap gap-2">
          {actions.decide && (
            <>
              <Button onClick={() => setAction('approve')}>Approve</Button>
              <Button variant="outline" onClick={() => setAction('reject')}>
                Reject
              </Button>
            </>
          )}
          {actions.edit && (
            <Button variant="outline" onClick={() => setIsEditing(true)}>
              Change dates
            </Button>
          )}
          {actions.withdraw && (
            <Button variant="outline" onClick={() => setAction('withdraw')}>
              Withdraw
            </Button>
          )}
          {actions.cancel && (
            <Button variant="outline" onClick={() => setAction('cancel')}>
              Cancel exit
            </Button>
          )}
        </div>
      )}

      <dl className="grid grid-cols-2 gap-4">
        <Detail label="Type">{EXIT_TYPES[exit.type]}</Detail>
        <Detail label="Last working day">
          <strong className="font-semibold">
            {showDate(exit.lastWorkingDay)}
          </strong>
        </Detail>
        <Detail label="Notice date">{showDate(exit.noticeDate)}</Detail>
        <Detail label="Notice period">
          {exit.noticePeriodMonths === null
            ? 'Not recorded'
            : plural(exit.noticePeriodMonths, 'month')}
        </Detail>
        {exit.status === 'PENDING' && (
          <Detail label="Waiting for">{APPROVERS[exit.approver]}</Detail>
        )}
        <Detail label="Joined">{showDate(exit.joiningDate)}</Detail>
      </dl>
      {notice && notice.shortByDays > 0 && (
        <p className="rounded-lg bg-warning-surface px-3 py-2 text-sm text-warning-ink">
          Notice ends on {showDate(notice.endsOn)}. They leave{' '}
          {plural(notice.shortByDays, 'day')} earlier.
        </p>
      )}

      {letters && (
        <Section title="Letters">
          <p className="text-sm text-muted-foreground">
            Reference {letters.refNo}
          </p>
          <div className="flex flex-wrap gap-2">
            {letters.items.map((item) => (
              <Button
                key={item.kind}
                variant="outline"
                onClick={() => setLetter(item)}
              >
                <FileText />
                {item.title}
              </Button>
            ))}
          </div>
        </Section>
      )}

      <Section title="Reason">
        {exit.canSeeReason ? (
          <p className="text-sm break-words whitespace-pre-line">
            {exit.reason}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Only HR, the Principal, Super Admins and the approver can see the
            reason.
          </p>
        )}
      </Section>

      {exit.decidedAt && (
        <Section title="Decision">
          <p className="text-sm">
            {exit.isCancelled
              ? 'Cancelled'
              : exit.status === 'REJECTED'
                ? 'Not approved'
                : 'Approved'}
            {exit.decidedBy && ` by ${exit.decidedBy}`} on{' '}
            {showInstant(exit.decidedAt)}
          </p>
          {exit.decisionNote && (
            <p className="text-sm break-words whitespace-pre-line text-muted-foreground">
              {exit.decisionNote}
            </p>
          )}
        </Section>
      )}

      {isApprovedOnce && (
        <Section
          title={`No dues (${exit.clearedSections} of ${exit.totalSections})`}
        >
          <ExitClearances exit={exit} />
          <CompleteStep exit={exit} onComplete={() => setAction('complete')} />
        </Section>
      )}

      {exit.handover && (
        <Section title="To hand over">
          <ExitHandover
            handover={exit.handover}
            department={employee.department.name}
          />
        </Section>
      )}

      {action && (
        <ExitActionDialog
          exit={exit}
          action={action}
          onClose={() => setAction(null)}
        />
      )}
      {isEditing && (
        <ExitFormDialog
          form={{ mode: 'edit', exit }}
          onClose={() => setIsEditing(false)}
        />
      )}
      {letter && letters && (
        <ExitLetterDialog
          letters={letters}
          letter={letter}
          onClose={() => setLetter(null)}
        />
      )}
    </div>
  );
}

export function ExitDetailSheet({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: ['exits', 'detail', id],
    queryFn: () => getExit(id),
    retry: false,
  });
  const exit = query.data;
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle className="text-xl">
            {exit
              ? `${exit.employee.firstName} ${exit.employee.lastName}`
              : 'Exit'}
          </SheetTitle>
          <SheetDescription>
            {exit
              ? `${exit.employee.designation} · ${exit.employee.department.name}`
              : 'Details of one exit.'}
          </SheetDescription>
          {exit && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">
                {exit.employee.employeeCode}
              </span>
              <ExitStatusBadge exit={exit} />
            </div>
          )}
        </SheetHeader>
        {exit ? (
          <ExitBody exit={exit} />
        ) : query.isError ? (
          <div className="flex flex-col items-start gap-3 px-4">
            <p role="alert" className="text-sm text-destructive">
              {query.error instanceof ApiError
                ? query.error.message
                : 'Could not load this exit.'}
            </p>
            <Button variant="outline" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <div
            role="status"
            aria-label="Loading exit"
            className="flex flex-col gap-3 px-4"
          >
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
