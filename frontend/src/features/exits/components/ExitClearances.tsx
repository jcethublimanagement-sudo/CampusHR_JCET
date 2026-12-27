import { useState, type FormEvent } from 'react';
import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { CircleCheck, CircleDashed, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useScope } from '@/features/auth/hooks/useCan';
import { useSession } from '@/features/auth/hooks/useSession';
import { getEmployee } from '@/features/employees/api/employees';
import { showAtOnce } from '@/lib/optimistic';
import { ApiError } from '@/services/api';
import {
  EXIT_SECTIONS,
  setExitClearance,
  type ExitClearance,
  type ExitDetail,
  type ExitSection,
} from '../api/exits';
import { showInstant } from '../utils/dates';

const errorText = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : 'Something went wrong. Try again.';

function ConfirmForm({
  exitId,
  section,
  name,
  onDone,
}: {
  exitId: string;
  section: ExitSection;
  name: string;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [clearedByName, setClearedByName] = useState(name);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const save = useMutation({
    mutationFn: () =>
      setExitClearance(exitId, section, {
        cleared: true,
        clearedByName: clearedByName.trim(),
        note: note.trim() || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['exits'] });
      onDone();
    },
    onError: (error) => setProblem(errorText(error)),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!clearedByName.trim()) return setProblem('Enter who confirmed it.');
    setProblem('');
    save.mutate();
  };
  return (
    <form
      onSubmit={submit}
      noValidate
      className="mt-2 flex flex-col gap-3 rounded-lg border p-3"
    >
      <Field data-invalid={Boolean(problem)}>
        <FieldLabel htmlFor={`cleared-by-${section}`}>Confirmed by</FieldLabel>
        <Input
          id={`cleared-by-${section}`}
          autoFocus
          autoComplete="off"
          maxLength={120}
          value={clearedByName}
          aria-invalid={Boolean(problem)}
          onChange={(event) => setClearedByName(event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`clearance-note-${section}`}>
          Note (optional)
        </FieldLabel>
        <Input
          id={`clearance-note-${section}`}
          autoComplete="off"
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>
      {problem && <FieldError>{problem}</FieldError>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Close
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <LoaderCircle className="animate-spin" />}
          Confirm no dues
        </Button>
      </div>
    </form>
  );
}

/** The no-dues list, with the sections the viewer may confirm. */
export function ExitClearances({ exit }: { exit: ExitDetail }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const scopeOf = useScope();
  const [editing, setEditing] = useState<ExitSection | null>(null);
  // An HOD confirms their own department, so their name is filled in.
  const hodId =
    session.status === 'signedIn' && scopeOf('exit.clear') === 'department'
      ? session.user.employeeId
      : null;
  const hod = useQuery({
    queryKey: ['employees', 'detail', hodId],
    queryFn: hodId ? () => getEmployee(hodId) : skipToken,
  });
  const undo = useMutation({
    mutationFn: (section: ExitSection) =>
      setExitClearance(exit.id, section, { cleared: false, note: null }),
    onMutate: (section) =>
      showAtOnce<ExitDetail>(
        queryClient,
        ['exits', 'detail', exit.id],
        (shown) => ({
          ...shown,
          clearances: shown.clearances.map((item) =>
            item.section === section
              ? { ...item, clearedAt: null, clearedByName: null, note: null }
              : item,
          ),
        }),
      ),
    onError: (_error, _section, restore) => restore?.(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['exits'] }),
  });

  const row = ({ section, clearedAt, clearedByName, note }: ExitClearance) => {
    const label = EXIT_SECTIONS[section];
    const canClear = exit.actions.clearSections.includes(section);
    const Icon = clearedAt ? CircleCheck : CircleDashed;
    return (
      <li key={section} className="py-2">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <div className="flex min-w-0 gap-2.5">
            <Icon
              aria-hidden="true"
              className={
                clearedAt
                  ? 'mt-0.5 size-4 shrink-0 text-positive-ink'
                  : 'mt-0.5 size-4 shrink-0 text-muted-foreground'
              }
            />
            <div className="min-w-0">
              <p className="text-sm font-medium">{label}</p>
              <p className="text-xs break-words text-muted-foreground">
                {clearedAt
                  ? `No dues. Confirmed by ${clearedByName}, ${showInstant(clearedAt)}`
                  : 'Not confirmed yet'}
              </p>
              {note && (
                <p className="text-xs break-words text-muted-foreground">
                  {note}
                </p>
              )}
            </div>
          </div>
          {canClear &&
            editing !== section &&
            (clearedAt ? (
              <Button
                variant="ghost"
                aria-label={`Undo ${label}`}
                disabled={undo.isPending}
                onClick={() => undo.mutate(section)}
              >
                Undo
              </Button>
            ) : (
              <Button
                variant="outline"
                aria-label={`Confirm ${label}`}
                onClick={() => setEditing(section)}
              >
                Confirm
              </Button>
            ))}
        </div>
        {canClear && editing === section && (
          <ConfirmForm
            exitId={exit.id}
            section={section}
            name={hod.data ? `${hod.data.firstName} ${hod.data.lastName}` : ''}
            onDone={() => setEditing(null)}
          />
        )}
      </li>
    );
  };

  return (
    <>
      <ul className="divide-y">{exit.clearances.map(row)}</ul>
      {undo.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorText(undo.error)}
        </p>
      )}
    </>
  );
}
