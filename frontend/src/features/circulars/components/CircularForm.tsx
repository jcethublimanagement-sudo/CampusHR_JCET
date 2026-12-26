import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { WorkflowDialog } from '@/components/shared/WorkflowDialog';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { useScope } from '@/features/auth/hooks/useCan';
import { useSession } from '@/features/auth/hooks/useSession';
import { listDepartments } from '@/features/departments/api/departments';
import { ApiError } from '@/services/api';
import {
  createCircular,
  updateCircular,
  type Circular,
} from '../api/circulars';

const FIELD_CLASS =
  'mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground';
const LABEL_CLASS = 'block text-xs font-semibold text-foreground';

/** Today in India, where the college is, as YYYY-MM-DD. */
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format();

/** Publishes a new circular, or corrects `circular` when one is given. */
export function CircularForm({
  circular,
  onClose,
  onSaved,
}: {
  circular?: Circular;
  onClose: () => void;
  onSaved: (saved: Circular) => void;
}) {
  const session = useSession();
  const isWholeCollege = useScope()('circular.manage') === 'all';
  const ownDepartmentId =
    session.status === 'signedIn' ? session.user.departmentId : null;
  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: listDepartments,
  });
  const ownDepartment = departments.data?.find(
    ({ id }) => id === ownDepartmentId,
  );

  const [form, setForm] = useState({
    title: circular?.title ?? '',
    content: circular?.content ?? '',
    category: circular?.category ?? 'ADMINISTRATIVE',
    priority: circular?.priority ?? 'NORMAL',
    targetAudience: circular?.targetAudience ?? 'ALL',
    targetDepartmentId: String(circular?.targetDepartmentId ?? ''),
    attachmentUrl: circular?.attachmentUrl ?? '',
    expiresAt: circular?.expiresAt?.slice(0, 10) ?? '',
  });
  const set = (changes: Partial<typeof form>) =>
    setForm((current) => ({ ...current, ...changes }));

  const save = useMutation({
    mutationFn: () => {
      const audience = isWholeCollege
        ? form.targetAudience
        : ('DEPARTMENT' as const);
      const input = {
        title: form.title.trim(),
        content: form.content.trim(),
        category: form.category,
        priority: form.priority,
        targetAudience: audience,
        targetDepartmentId:
          audience !== 'DEPARTMENT'
            ? null
            : isWholeCollege
              ? Number(form.targetDepartmentId)
              : ownDepartmentId,
        attachmentUrl: form.attachmentUrl.trim() || null,
        expiresAt: form.expiresAt || null,
      };
      return circular
        ? updateCircular(circular.id, input)
        : createCircular(input);
    },
    onSuccess: onSaved,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!save.isPending) save.mutate();
  };
  const needsDepartment =
    isWholeCollege && form.targetAudience === 'DEPARTMENT';

  return (
    <WorkflowDialog
      error={
        save.error &&
        (save.error instanceof ApiError
          ? save.error.message
          : 'Couldn’t save the circular. Try again.')
      }
      busy={save.isPending}
      onDismiss={onClose}
      className="p-6 sm:max-w-lg"
    >
      <DialogTitle className="text-lg font-semibold">
        {circular ? 'Correct Circular' : 'Publish Official Circular'}
      </DialogTitle>
      {circular && (
        <p className="mt-1 text-sm text-muted-foreground">
          Everyone it is for will be told it was corrected.
        </p>
      )}

      <form
        aria-busy={save.isPending}
        onSubmit={submit}
        className="mt-4 space-y-4"
      >
        <div>
          <label htmlFor="circular-title" className={LABEL_CLASS}>
            Circular Title
          </label>
          <input
            id="circular-title"
            type="text"
            placeholder="e.g. Schedule of VTU Practical & Theory Examinations"
            value={form.title}
            onChange={(event) => set({ title: event.target.value })}
            required
            minLength={3}
            maxLength={200}
            className={FIELD_CLASS}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="circular-category" className={LABEL_CLASS}>
              Category
            </label>
            <select
              id="circular-category"
              value={form.category}
              onChange={(event) =>
                set({ category: event.target.value as Circular['category'] })
              }
              className={FIELD_CLASS}
            >
              <option value="ADMINISTRATIVE">Administrative</option>
              <option value="ACADEMIC">Academic</option>
              <option value="VTU_NOTIFICATION">VTU Circular</option>
              <option value="EXAMINATION">Examination</option>
              <option value="HOLIDAY">Holiday</option>
              <option value="EVENT">Event</option>
              <option value="URGENT">Urgent Notice</option>
            </select>
          </div>
          <div>
            <label htmlFor="circular-priority" className={LABEL_CLASS}>
              Priority
            </label>
            <select
              id="circular-priority"
              value={form.priority}
              onChange={(event) =>
                set({ priority: event.target.value as Circular['priority'] })
              }
              className={FIELD_CLASS}
            >
              <option value="NORMAL">Normal</option>
              <option value="HIGH">High Priority</option>
              <option value="URGENT">Urgent (also emailed)</option>
            </select>
          </div>
        </div>

        {isWholeCollege ? (
          <div>
            <label htmlFor="circular-audience" className={LABEL_CLASS}>
              Target Audience
            </label>
            <select
              id="circular-audience"
              value={form.targetAudience}
              onChange={(event) =>
                set({
                  targetAudience: event.target
                    .value as Circular['targetAudience'],
                })
              }
              className={FIELD_CLASS}
            >
              <option value="ALL">All College (Teaching & Non-Teaching)</option>
              <option value="TEACHING_ONLY">
                Faculty & Teaching Staff Only
              </option>
              <option value="NON_TEACHING_ONLY">Non-Teaching Staff Only</option>
              <option value="DEPARTMENT">One Department</option>
            </select>
          </div>
        ) : (
          <p className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
            {ownDepartmentId === null
              ? 'Your login is not linked to a department. Ask HR to link it.'
              : `This goes to everyone in ${ownDepartment?.name ?? 'your department'}.`}
          </p>
        )}

        {needsDepartment && (
          <div>
            <label htmlFor="circular-department" className={LABEL_CLASS}>
              Department
            </label>
            <select
              id="circular-department"
              value={form.targetDepartmentId}
              onChange={(event) =>
                set({ targetDepartmentId: event.target.value })
              }
              required
              className={FIELD_CLASS}
            >
              <option value="">
                {departments.isPending
                  ? 'Loading departments...'
                  : 'Choose a department'}
              </option>
              {departments.data?.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            {departments.isError && (
              <p role="alert" className="mt-1 text-xs text-destructive">
                Couldn’t load the departments.{' '}
                <button
                  type="button"
                  className="min-h-11 underline"
                  onClick={() => void departments.refetch()}
                >
                  Try again
                </button>
              </p>
            )}
          </div>
        )}

        <div>
          <label htmlFor="circular-content" className={LABEL_CLASS}>
            Circular Content / Body
          </label>
          <textarea
            id="circular-content"
            placeholder="Draft the official notification details..."
            rows={5}
            value={form.content}
            onChange={(event) => set({ content: event.target.value })}
            required
            minLength={10}
            className={FIELD_CLASS}
          />
        </div>

        <div>
          <label htmlFor="circular-expiry" className={LABEL_CLASS}>
            Last Day to Show (optional)
          </label>
          <input
            id="circular-expiry"
            type="date"
            min={circular ? undefined : today()}
            value={form.expiresAt}
            onChange={(event) => set({ expiresAt: event.target.value })}
            aria-describedby="circular-expiry-hint"
            className={FIELD_CLASS}
          />
          <p
            id="circular-expiry-hint"
            className="mt-1 text-xs text-muted-foreground"
          >
            Staff stop seeing it after this day. Leave it empty to keep it.
          </p>
        </div>

        <div>
          <label htmlFor="circular-attachment" className={LABEL_CLASS}>
            Document Link (optional)
          </label>
          <input
            id="circular-attachment"
            type="text"
            placeholder="https://..."
            value={form.attachmentUrl}
            onChange={(event) => set({ attachmentUrl: event.target.value })}
            className={FIELD_CLASS}
          />
        </div>

        <div className="flex justify-end gap-2 border-t pt-3">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={save.isPending}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={
              save.isPending || (!isWholeCollege && ownDepartmentId === null)
            }
          >
            {circular ? 'Save Correction' : 'Publish Notice'}
          </Button>
        </div>
      </form>
    </WorkflowDialog>
  );
}
