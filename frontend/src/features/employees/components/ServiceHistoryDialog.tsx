import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/services/api';
import {
  addServiceHistory,
  removeServiceHistory,
  updateEmployee,
  type Employee,
  type EmploymentType,
  type ServiceEvent,
} from '../api/employees';
import { showDate } from '../utils/dates';
import {
  DepartmentSelect,
  DesignationSelect,
  EmploymentTypeSelect,
} from './PostSelects';

export type HistoryAction =
  | { type: 'past' }
  | { type: 'left' }
  | { type: 'correct'; event: ServiceEvent }
  | { type: 'correctLeft'; event: ServiceEvent }
  | { type: 'remove'; event: ServiceEvent };

const COPY = {
  past: {
    title: 'Add earlier post',
    description:
      'A post held before the latest entry. This does not change their current post.',
    dateLabel: 'Started on',
    submit: 'Add post',
    done: 'Earlier post added.',
  },
  left: {
    title: 'Add leaving date',
    description: 'They were archived before CampusHR recorded leaving dates.',
    dateLabel: 'Last working day',
    submit: 'Add leaving date',
    done: 'Leaving date added.',
  },
  correct: {
    title: 'Correct this posting',
    description:
      'Fixes the date or order number. To fix the post itself, use Edit and choose “Correction”.',
    dateLabel: 'Started on',
    submit: 'Save correction',
    done: 'Posting corrected.',
  },
  correctLeft: {
    title: 'Correct leaving date',
    description:
      'Fixes the last working day or order number. The audit log keeps the old date.',
    dateLabel: 'Last working day',
    submit: 'Save correction',
    done: 'Leaving date corrected.',
  },
  remove: {
    title: 'Remove earlier post?',
    description: '',
    dateLabel: '',
    submit: 'Remove post',
    done: 'Earlier post removed.',
  },
} as const;

/** HR adds, corrects or removes one entry in an employee's service history. */
export function ServiceHistoryDialog({
  employee,
  action,
  onClose,
}: {
  employee: Employee;
  action: HistoryAction;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const copy = COPY[action.type];
  const event = 'event' in action ? action.event : undefined;
  const [date, setDate] = useState(event?.effectiveDate ?? '');
  const [orderRef, setOrderRef] = useState(event?.orderRef ?? '');
  const [departmentId, setDepartmentId] = useState('');
  const [designationId, setDesignationId] = useState('');
  const [employmentType, setEmploymentType] = useState('');
  const [problem, setProblem] = useState('');
  // The version these fields came from. The employee is refreshed while this
  // is open, and a save must not pass as having seen the newer one.
  const [updatedAt] = useState(employee.updatedAt);

  const save = useMutation<unknown>({
    mutationFn: () => {
      const entry = { effectiveDate: date, orderRef: orderRef.trim() || null };
      switch (action.type) {
        case 'past':
          return addServiceHistory(employee.id, {
            kind: 'PAST',
            ...entry,
            departmentId: Number(departmentId),
            designationId: Number(designationId),
            employmentType: employmentType as EmploymentType,
          });
        case 'left':
        case 'correctLeft':
          return addServiceHistory(employee.id, {
            kind: 'LEFT',
            ...entry,
            previous: event
              ? { effectiveDate: event.effectiveDate, orderRef: event.orderRef }
              : null,
          });
        case 'correct':
          return updateEmployee(employee.id, {
            ...entry,
            correction: true,
            updatedAt,
          });
        case 'remove':
          return removeServiceHistory(employee.id, action.event.id);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success(copy.done);
      onClose();
    },
    onError: (error) => {
      // Fetch the latest, to show it once this is closed.
      if (error instanceof ApiError && error.code === 'RECORD_CHANGED') {
        void queryClient.invalidateQueries({ queryKey: ['employees'] });
        setProblem(
          'This employee’s record changed after you opened it. Close this, check the history and try again.',
        );
        return;
      }
      setProblem(
        error instanceof ApiError
          ? error.message
          : 'Something went wrong. Try again.',
      );
    },
  });

  const submit = (submitted: FormEvent) => {
    submitted.preventDefault();
    if (
      action.type === 'past' &&
      (!departmentId || !designationId || !employmentType)
    ) {
      return setProblem(
        'Choose the department, designation and employment type.',
      );
    }
    if (action.type !== 'remove' && !date) return setProblem('Enter the date.');
    setProblem('');
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>
            {action.type === 'remove'
              ? `${action.event.designation.name}, ${action.event.department.name}, from ${showDate(action.event.effectiveDate)}. The audit log keeps a copy.`
              : copy.description}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {action.type === 'past' && (
            <>
              <Field>
                <FieldLabel htmlFor="history-department">Department</FieldLabel>
                <DepartmentSelect
                  id="history-department"
                  value={departmentId}
                  onChange={setDepartmentId}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="history-designation">
                  Designation
                </FieldLabel>
                <DesignationSelect
                  id="history-designation"
                  value={designationId}
                  onChange={setDesignationId}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="history-type">Employment type</FieldLabel>
                <EmploymentTypeSelect
                  id="history-type"
                  value={employmentType}
                  onChange={setEmploymentType}
                />
              </Field>
            </>
          )}
          {action.type !== 'remove' && (
            <>
              <Field>
                <FieldLabel htmlFor="history-date">{copy.dateLabel}</FieldLabel>
                <Input
                  id="history-date"
                  type="date"
                  value={date}
                  aria-describedby={problem ? 'history-problem' : undefined}
                  onChange={(changed) => setDate(changed.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="history-order">
                  Office order number (optional)
                </FieldLabel>
                <Input
                  id="history-order"
                  autoComplete="off"
                  maxLength={100}
                  value={orderRef}
                  aria-describedby="history-order-hint"
                  onChange={(changed) => setOrderRef(changed.target.value)}
                />
                <FieldDescription id="history-order-hint">
                  The number only. Do not write the reason here.
                </FieldDescription>
              </Field>
            </>
          )}
          {problem && <FieldError id="history-problem">{problem}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={action.type === 'remove' ? 'destructive' : 'default'}
              disabled={save.isPending}
            >
              {save.isPending && <LoaderCircle className="animate-spin" />}
              {copy.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
