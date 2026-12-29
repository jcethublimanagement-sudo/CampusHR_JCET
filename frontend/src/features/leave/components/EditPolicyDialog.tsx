import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { ApiError } from '@/services/api';
import {
  fetchPolicyGroups,
  saveLeavePolicy,
  type LeavePolicyDto,
} from '../api/leave';
import {
  countsCalendarDays,
  isParentalLeave,
  needsApprovedPolicy,
  NEXT_YEAR,
} from '../utils/leave';
import { LeaveTypeSelect } from './LeaveTypeSelect';

export function EditPolicyDialog({
  policy,
  initialYear,
  years,
  copyNotice,
  copiedToNextYear,
  onClose,
}: {
  policy?: LeavePolicyDto;
  initialYear: string;
  years: string[];
  copyNotice: string | null;
  /** Next year already has its own copy of the policy being edited. */
  copiedToNextYear: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const policyGroupsQuery = useQuery({
    queryKey: ['policy-groups'],
    queryFn: () => fetchPolicyGroups(),
  });
  const [code, setCode] = useState(policy?.code ?? 'CL');
  const [name, setName] = useState(policy?.name ?? '');
  const [description, setDescription] = useState(policy?.description ?? '');
  const [policyYear, setPolicyYear] = useState(
    policy?.policyYear ?? initialYear,
  );
  const [category, setCategory] = useState<'TEACHING' | 'NON_TEACHING'>(
    policy?.employeeCategory ?? 'TEACHING',
  );
  const [policyGroupId, setPolicyGroupId] = useState(
    policy?.policyGroupId ?? 'ALL',
  );
  const [approvalStatus, setApprovalStatus] = useState<
    'DRAFT' | 'AWAITING_APPROVAL' | 'APPROVED'
  >(policy?.approvalStatus ?? 'AWAITING_APPROVAL');
  const [asPerPolicy, setAsPerPolicy] = useState(
    policy ? policy.annualEntitlement === null : false,
  );
  const [entitlement, setEntitlement] = useState(
    policy?.annualEntitlement?.toString() ?? '12',
  );
  const [entitlementUnit, setEntitlementUnit] = useState(
    policy?.entitlementUnit ?? 'DAYS',
  );
  const [minimumServiceDays, setMinimumServiceDays] = useState(
    policy?.minimumServiceDays?.toString() ?? '',
  );
  const [carryForwardAllowed, setCarryForwardAllowed] = useState(
    policy?.carryForwardAllowed ?? false,
  );
  const [carryForwardLimit, setCarryForwardLimit] = useState(
    policy?.carryForwardLimit !== null &&
      policy?.carryForwardLimit !== undefined
      ? policy.carryForwardLimit.toString()
      : '',
  );
  const [halfDayAllowed, setHalfDayAllowed] = useState(
    policy?.halfDayAllowed ?? false,
  );
  const [minimumNoticeDays, setMinimumNoticeDays] = useState(
    policy?.minimumNoticeDays?.toString() ?? '1',
  );
  const [maximumConsecutiveDays, setMaximumConsecutiveDays] = useState(
    policy ? (policy.maximumConsecutiveDays?.toString() ?? '') : '15',
  );
  const [attendanceStatus, setAttendanceStatus] = useState(
    policy?.attendanceStatus ?? 'ON_LEAVE',
  );
  const [affectsTimetable, setAffectsTimetable] = useState(
    policy?.affectsTimetable ?? category === 'TEACHING',
  );
  const [active, setActive] = useState(policy?.active ?? true);
  const [problem, setProblem] = useState('');

  const isCompOff = code === 'COMP_OFF';
  const isParental = isParentalLeave(code);
  const everyDay = countsCalendarDays(entitlementUnit);
  const carriesForward = carryForwardAllowed && !isParental;
  const approvalFirst = needsApprovedPolicy(code);
  const canBeActive = !approvalFirst || approvalStatus === 'APPROVED';
  const noFixedQuota = asPerPolicy && !approvalFirst;

  function changeCode(next: string) {
    setCode(next);
    setHalfDayAllowed(next === 'COMP_OFF');
    setEntitlementUnit(isParentalLeave(next) ? 'CALENDAR_DAYS' : 'DAYS');
    setMaximumConsecutiveDays(needsApprovedPolicy(next) ? '' : '15');
    // The college decides maternity and paternity days, so suggest none.
    setEntitlement(
      next === 'COMP_OFF' ? '0' : needsApprovedPolicy(next) ? '' : '12',
    );
  }

  const save = useMutation({
    mutationFn: () => {
      const payload: Partial<LeavePolicyDto> = {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        description: description.trim() || null,
        policyYear,
        employeeCategory: category,
        policyGroupId:
          policyGroupId && policyGroupId !== 'ALL' ? policyGroupId : null,
        approvalStatus,
        annualEntitlement: noFixedQuota ? null : Number(entitlement),
        entitlementUnit,
        carryForwardAllowed: carriesForward,
        carryForwardLimit:
          carriesForward && carryForwardLimit.trim()
            ? Number(carryForwardLimit)
            : null,
        lapseAtYearEnd: !carriesForward,
        halfDayAllowed: halfDayAllowed && !everyDay,
        minimumServiceDays: minimumServiceDays.trim()
          ? Number(minimumServiceDays)
          : null,
        minimumNoticeDays: Number(minimumNoticeDays),
        maximumConsecutiveDays: maximumConsecutiveDays.trim()
          ? Number(maximumConsecutiveDays)
          : null,
        attendanceStatus,
        affectsTimetable: category === 'TEACHING' ? affectsTimetable : false,
        // Not on this form, so an edit leaves the saved values alone.
        ...(!policy && {
          requiresAcademicCoverage: category === 'TEACHING',
          requiresOperationalCoverage: category === 'NON_TEACHING',
        }),
        active: active && canBeActive,
        // The API takes plain dates but returns full timestamps.
        effectiveFrom: policy
          ? policy.effectiveFrom.slice(0, 10)
          : `${policyYear.slice(0, 4)}-01-01`,
      };
      return saveLeavePolicy(policy?.id, payload);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['leave-policies'] });
      void queryClient.invalidateQueries({ queryKey: ['leave'] });
      toast.success(`Saved leave policy for ${saved.name}.`);
      onClose();
    },
    onError: (error) => {
      setProblem(
        error instanceof ApiError ? error.message : 'Failed to save policy',
      );
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setProblem('Please enter a policy name');
      return;
    }
    // Anything else would be saved as "no limit".
    const isNumber = (value: string) => /^\d+(\.\d+)?$/.test(value.trim());
    const invalid = [
      !noFixedQuota && !isNumber(entitlement) && 'days per calendar year',
      carriesForward &&
        carryForwardLimit.trim() &&
        !isNumber(carryForwardLimit) &&
        'carry-forward limit',
      !isNumber(minimumNoticeDays) && 'advance notice',
      maximumConsecutiveDays.trim() &&
        !isNumber(maximumConsecutiveDays) &&
        'maximum consecutive days',
      minimumServiceDays.trim() &&
        !/^\d+$/.test(minimumServiceDays.trim()) &&
        'minimum service (a whole number)',
    ].filter(Boolean);
    if (invalid.length > 0) {
      setProblem(`Enter a number for: ${invalid.join(', ')}.`);
      return;
    }
    setProblem('');
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SlidersHorizontal className="size-5" />
            {policy ? `Configure ${policy.name}` : 'New Leave Policy'}
          </DialogTitle>
          <DialogDescription>
            Configure leave entitlements, category eligibility, carry-forward,
            and coverage requirements.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="flex flex-col gap-4 text-xs">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field className="col-span-2 sm:col-span-1">
              <FieldLabel htmlFor="pol-code">Leave Code</FieldLabel>
              {policy ? (
                <Input
                  id="pol-code"
                  className="font-mono uppercase font-semibold"
                  value={code}
                  disabled
                />
              ) : (
                <LeaveTypeSelect
                  id="pol-code"
                  value={code}
                  onChange={changeCode}
                />
              )}
            </Field>

            <Field>
              <FieldLabel htmlFor="pol-year">Policy Year</FieldLabel>
              <Select
                value={policyYear}
                disabled={Boolean(policy)}
                onValueChange={setPolicyYear}
              >
                <SelectTrigger id="pol-year">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="pol-cat">Workforce</FieldLabel>
              <Select
                value={category}
                disabled={Boolean(policy)}
                onValueChange={(val) => {
                  setCategory(val as 'TEACHING' | 'NON_TEACHING');
                  if (val === 'NON_TEACHING') setAffectsTimetable(false);
                }}
              >
                <SelectTrigger id="pol-cat">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="TEACHING">Teaching Faculty</SelectItem>
                  <SelectItem value="NON_TEACHING">
                    Non-Teaching Staff
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>

          {!policy && copyNotice && policyYear === NEXT_YEAR && (
            <p
              role="status"
              className="rounded-lg border bg-muted/40 p-3 text-foreground"
            >
              {copyNotice}
            </p>
          )}

          {copiedToNextYear && (
            <p
              role="status"
              className="rounded-lg border bg-muted/40 p-3 text-foreground"
            >
              {NEXT_YEAR} already has its own copy of this policy. Make the same
              change there if it should continue.
            </p>
          )}

          <Field>
            <FieldLabel htmlFor="pol-name">Policy Display Name</FieldLabel>
            <Input
              id="pol-name"
              value={name}
              placeholder="e.g. Casual Leave (Teaching Faculty)"
              onChange={(e) => setName(e.target.value)}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="pol-group">Policy Group</FieldLabel>
              <Select value={policyGroupId} onValueChange={setPolicyGroupId}>
                <SelectTrigger id="pol-group">
                  <SelectValue placeholder="All Groups" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">
                    All Groups ({category === 'TEACHING' ? 'Faculty' : 'Staff'})
                  </SelectItem>
                  {(policyGroupsQuery.data ?? [])
                    .filter((g) => g.employeeCategory === category)
                    .map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="pol-approval-status">
                Institutional Approval
              </FieldLabel>
              <Select
                value={approvalStatus}
                onValueChange={(val) =>
                  setApprovalStatus(
                    val as 'DRAFT' | 'AWAITING_APPROVAL' | 'APPROVED',
                  )
                }
              >
                <SelectTrigger id="pol-approval-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="AWAITING_APPROVAL">
                    Awaiting Approval
                  </SelectItem>
                  <SelectItem value="APPROVED">Approved by JCET</SelectItem>
                  <SelectItem value="DRAFT">Draft Policy</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="pol-attendance">
                Attendance Status Treatment
              </FieldLabel>
              <Select
                value={attendanceStatus}
                onValueChange={setAttendanceStatus}
              >
                <SelectTrigger id="pol-attendance">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ON_LEAVE">On Leave</SelectItem>
                  <SelectItem value="ON_DUTY">
                    Official Duty (Never Absent)
                  </SelectItem>
                  <SelectItem value="RESTRICTED_HOLIDAY">
                    Restricted Holiday
                  </SelectItem>
                  <SelectItem value="VACATION_LEAVE">Vacation Leave</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="pol-notice">
                Notice (Working Days)
              </FieldLabel>
              <Input
                id="pol-notice"
                inputMode="numeric"
                value={minimumNoticeDays}
                onChange={(e) => setMinimumNoticeDays(e.target.value)}
              />
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="pol-desc">Description</FieldLabel>
            <Textarea
              id="pol-desc"
              rows={2}
              value={description}
              placeholder="Guidelines displayed to applicant"
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>

          {/* Entitlement Quota */}
          <div className="rounded-xl border bg-muted/30 p-3 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-foreground">
                Annual Entitlement
              </span>
              {!approvalFirst && (
                <label className="flex items-center gap-2 cursor-pointer font-medium text-foreground">
                  <Checkbox
                    checked={asPerPolicy}
                    onCheckedChange={(checked) =>
                      setAsPerPolicy(checked === true)
                    }
                  />
                  As per policy (no fixed quota)
                </label>
              )}
            </div>
            {isCompOff && (
              <p className="text-muted-foreground">
                0 days a year. Staff get days only when HR records a credit
                under Balance adjustments.
              </p>
            )}
            {!isCompOff && (
              <div className="grid gap-3 sm:grid-cols-2">
                {!noFixedQuota && (
                  <Field>
                    <FieldLabel htmlFor="pol-quota">
                      Days per calendar year
                    </FieldLabel>
                    <Input
                      id="pol-quota"
                      inputMode="decimal"
                      value={entitlement}
                      onChange={(e) => setEntitlement(e.target.value)}
                    />
                  </Field>
                )}
                <Field>
                  <FieldLabel htmlFor="pol-unit">Which days count</FieldLabel>
                  <Select
                    value={entitlementUnit}
                    onValueChange={setEntitlementUnit}
                  >
                    <SelectTrigger id="pol-unit">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="DAYS">Working days only</SelectItem>
                      <SelectItem value="CALENDAR_DAYS">
                        Every calendar day
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            )}
            {everyDay && (
              <p className="text-muted-foreground">
                Sundays and holidays count, and half days are not possible.
                {isParental &&
                  ' All days count in the year the leave starts, even if it continues into the next year.'}
              </p>
            )}
          </div>

          {/* Carry Forward: never for maternity or paternity leave */}
          {!isParental && (
            <div className="rounded-xl border bg-muted/30 p-3 flex flex-col gap-3">
              <label className="flex items-center gap-2 cursor-pointer font-semibold text-foreground">
                <Checkbox
                  checked={carryForwardAllowed}
                  onCheckedChange={(checked) =>
                    setCarryForwardAllowed(checked === true)
                  }
                />
                Allow Carry Forward to Next Year
              </label>
              {carryForwardAllowed && (
                <Field>
                  <FieldLabel htmlFor="pol-carry">
                    Maximum Carry Forward Days (Leave blank if Not Configured)
                  </FieldLabel>
                  <Input
                    id="pol-carry"
                    inputMode="numeric"
                    value={carryForwardLimit}
                    placeholder="Not Configured (Awaiting Approval)"
                    onChange={(e) => setCarryForwardLimit(e.target.value)}
                  />
                </Field>
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="pol-max">
                Max Consecutive Days (Leave blank for no maximum)
              </FieldLabel>
              <Input
                id="pol-max"
                inputMode="numeric"
                value={maximumConsecutiveDays}
                onChange={(e) => setMaximumConsecutiveDays(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="pol-service">
                Minimum Service in Days (Leave blank for none)
              </FieldLabel>
              <Input
                id="pol-service"
                inputMode="numeric"
                value={minimumServiceDays}
                onChange={(e) => setMinimumServiceDays(e.target.value)}
              />
            </Field>
          </div>

          <div className="flex flex-col gap-2 rounded-xl border p-3">
            <label className="flex items-center gap-2 cursor-pointer font-medium">
              <Checkbox
                checked={halfDayAllowed && !everyDay}
                disabled={everyDay}
                onCheckedChange={(checked) =>
                  setHalfDayAllowed(checked === true)
                }
              />
              Allow Half-Day Applications
            </label>

            {category === 'TEACHING' && (
              <label className="flex items-center gap-2 cursor-pointer font-medium">
                <Checkbox
                  checked={affectsTimetable}
                  onCheckedChange={(checked) =>
                    setAffectsTimetable(checked === true)
                  }
                />
                Affects Teaching Timetable (Triggers Smart Substitution)
              </label>
            )}

            <label className="flex items-center gap-2 cursor-pointer font-medium">
              <Checkbox
                checked={active && canBeActive}
                disabled={!canBeActive}
                aria-describedby={canBeActive ? undefined : 'pol-active-help'}
                onCheckedChange={(checked) => setActive(checked === true)}
              />
              Policy Active & Available for Application
            </label>
            {!canBeActive && (
              <p id="pol-active-help" className="text-muted-foreground">
                Staff can use this leave only after you set Institutional
                Approval to “Approved by JCET”.
              </p>
            )}
          </div>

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
              Save Policy
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
