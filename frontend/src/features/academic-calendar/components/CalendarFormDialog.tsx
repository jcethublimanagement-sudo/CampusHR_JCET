import { useId, useState, type ReactNode } from 'react';
import { WorkflowDialog } from '@/components/shared/WorkflowDialog';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { usePendingAction } from '@/lib/usePendingAction';
import { AUDIENCE_LABEL } from '../utils/dayTypes';

export const controlClass =
  'mt-1 min-h-11 w-full min-w-0 rounded-lg border border-border bg-card p-2 text-sm focus:ring-1 focus:ring-ring';

/** The dialog every calendar form uses: errors, busy state and buttons. */
export function CalendarFormDialog({
  title,
  description,
  submitLabel,
  onSubmit,
  onClose,
  canSubmit = true,
  className = 'p-6 sm:max-w-md',
  children,
}: {
  title: string;
  description: string;
  submitLabel: string;
  /** Saves, then the dialog closes; resolve to false to keep it open. */
  onSubmit: () => Promise<void | false>;
  onClose: () => void;
  canSubmit?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const { pending, run } = usePendingAction();
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    try {
      if ((await onSubmit()) !== false) onClose();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not save. Try again.',
      );
    }
  }

  return (
    <WorkflowDialog
      error={error}
      busy={pending}
      onDismiss={onClose}
      className={className}
    >
      <DialogTitle className="text-base font-semibold">{title}</DialogTitle>
      <p className="mt-1 text-xs text-muted-foreground">{description}</p>
      <form
        aria-busy={pending}
        onSubmit={(event) => {
          event.preventDefault();
          void run(submit);
        }}
        className="mt-4 space-y-3.5"
      >
        {children}
        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={pending || !canSubmit}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </WorkflowDialog>
  );
}

/** A labelled control; `children` gets the id the label points to. */
export function FormField({
  label,
  children,
}: {
  label: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-xs font-medium">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

export function DateField({
  label,
  value,
  onChange,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  return (
    <FormField label={required ? `${label} *` : label}>
      {(id) => (
        <input
          id={id}
          type="date"
          required={required}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={controlClass}
        />
      )}
    </FormField>
  );
}

export function CheckField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 rounded text-interactive focus:ring-ring"
      />
      {label}
    </label>
  );
}

export function AudienceField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <FormField label="Applies to">
      {(id) => (
        <select
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={controlClass}
        >
          {Object.entries(AUDIENCE_LABEL).map(([audience, label]) => (
            <option key={audience} value={audience}>
              {label}
            </option>
          ))}
        </select>
      )}
    </FormField>
  );
}
