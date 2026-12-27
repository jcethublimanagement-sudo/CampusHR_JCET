import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, RefreshCw } from 'lucide-react';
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
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { Employee } from '@/features/employees/api/employees';
import { ApiError } from '@/services/api';
import { createLeaveAdjustment } from '../api/leave';
import { formatLeaveDate, THIS_YEAR } from '../utils/leave';
import { LeaveTypeSelect } from './LeaveTypeSelect';
import { StaffSearch } from './StaffSearch';

const REASON_MAX = 500;
/** Today on this device, as YYYY-MM-DD. */
const today = () => new Date().toLocaleDateString('en-CA');

export function NewAdjustmentDialog({
  years,
  onClose,
}: {
  /** Years that have leave policies. */
  years: string[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [leaveCode, setLeaveCode] = useState('CL');
  const [policyYear, setPolicyYear] = useState(
    years.includes(THIS_YEAR) ? THIS_YEAR : (years.at(-1) ?? THIS_YEAR),
  );
  const [adjustmentType, setAdjustmentType] = useState<
    'CREDIT' | 'DEBIT' | 'OPENING_CORRECTION'
  >('CREDIT');
  const [days, setDays] = useState('1');
  const [workedOn, setWorkedOn] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');

  const isCompOff = leaveCode === 'COMP_OFF';
  const asksWorkedOn = isCompOff && adjustmentType === 'CREDIT';
  const fullReason =
    asksWorkedOn && workedOn
      ? `Worked on ${formatLeaveDate(workedOn)}. ${reason.trim()}`
      : reason.trim();

  const save = useMutation({
    mutationFn: (employeeId: string) => {
      return createLeaveAdjustment({
        employeeId,
        leaveCode,
        policyYear,
        adjustmentType,
        days: Number(days),
        reason: fullReason,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['leave-adjustments'] });
      void queryClient.invalidateQueries({ queryKey: ['leave'] });
      toast.success('Recorded balance adjustment successfully.');
      onClose();
    },
    onError: (err) => {
      setProblem(
        err instanceof ApiError ? err.message : 'Failed to record adjustment',
      );
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!employee) {
      setProblem('Search for a staff member and choose them from the list');
      return;
    }
    if (isNaN(Number(days)) || Number(days) <= 0) {
      setProblem('Enter a positive number of days');
      return;
    }
    if (isCompOff && !Number.isInteger(Number(days) * 2)) {
      setProblem('Compensatory off is counted in half days, e.g. 0.5 or 1');
      return;
    }
    if (asksWorkedOn && !workedOn) {
      setProblem('Enter the day they worked');
      return;
    }
    if (asksWorkedOn && workedOn > today()) {
      setProblem('The day they worked cannot be in the future');
      return;
    }
    if (reason.trim().length < 3) {
      setProblem('Enter a reason of at least 3 characters');
      return;
    }
    if (fullReason.length > REASON_MAX) {
      setProblem(`Shorten the reason to fit ${REASON_MAX} characters`);
      return;
    }
    setProblem('');
    save.mutate(employee.id);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RefreshCw className="size-5" />
            Record Balance Adjustment
          </DialogTitle>
          <DialogDescription>
            Audited manual adjustment to credit, debit, or correct an employee's
            leave balance.
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={submit}
          noValidate
          className="flex min-w-0 flex-col gap-4 text-xs"
        >
          <StaffSearch value={employee} onChange={setEmployee} />

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="adj-code">Leave type</FieldLabel>
              <LeaveTypeSelect
                id="adj-code"
                value={leaveCode}
                onChange={setLeaveCode}
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="adj-year">Year</FieldLabel>
              <Select value={policyYear} onValueChange={setPolicyYear}>
                <SelectTrigger id="adj-year" className="min-h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years.map((year) => (
                    <SelectItem key={year} value={year}>
                      {year}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="adj-type">Adjustment Type</FieldLabel>
              <Select
                value={adjustmentType}
                onValueChange={(v) =>
                  setAdjustmentType(
                    v as 'CREDIT' | 'DEBIT' | 'OPENING_CORRECTION',
                  )
                }
              >
                <SelectTrigger id="adj-type" className="min-h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="CREDIT">CREDIT (+)</SelectItem>
                  <SelectItem value="DEBIT">DEBIT (-)</SelectItem>
                  <SelectItem value="OPENING_CORRECTION">
                    OPENING CORRECTION
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="adj-days">Days</FieldLabel>
              <Input
                id="adj-days"
                className="min-h-11"
                inputMode="decimal"
                value={days}
                onChange={(e) => setDays(e.target.value)}
              />
            </Field>
          </div>

          {asksWorkedOn && (
            <Field>
              <FieldLabel htmlFor="adj-worked-on">Worked on</FieldLabel>
              <Input
                id="adj-worked-on"
                className="min-h-11"
                type="date"
                max={today()}
                value={workedOn}
                aria-describedby="adj-worked-on-help"
                onChange={(e) => setWorkedOn(e.target.value)}
              />
              <p id="adj-worked-on-help" className="text-muted-foreground">
                The Sunday or holiday they worked. It is saved with the reason.
              </p>
            </Field>
          )}

          <Field>
            <FieldLabel htmlFor="adj-reason">Audit Reason</FieldLabel>
            <Textarea
              id="adj-reason"
              rows={2}
              placeholder="Official institutional reason for adjustment"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>

          {problem && (
            <p role="alert" className="text-destructive font-medium">
              {problem}
            </p>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && (
                <LoaderCircle className="size-3.5 animate-spin mr-1.5" />
              )}
              Save Adjustment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
