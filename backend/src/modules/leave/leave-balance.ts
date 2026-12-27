// Which leave policies are for a person, and their balance under one; needs no
// database.
import type {
  EmployeeWithCategoryRecord,
  LeaveBalanceAdjustmentRecord,
  LeavePolicyRecord,
} from './leave-policy.repository.js';
import type { StaffCategoryType } from './leave-policy.schema.js';
import type { TakenRecord } from './leave.repository.js';
import { isParentalLeave } from './leave.rules.js';
import type { OnDutyDays } from './on-duty-days.js';

export interface ComputedLeaveBalance {
  leaveCode: string;
  leaveName: string;
  policyId: string;
  policyYear: string;
  employeeCategory: StaffCategoryType;
  entitlementUnit: string;
  entitled: number | null;
  carriedIn: number;
  adjustments: number;
  used: number;
  pending: number;
  remaining: number | null;
  allowHalfDay: boolean;
  attachmentRequired: boolean;
  requiresAcademicCoverage: boolean;
  requiresOperationalCoverage: boolean;
  attendanceStatus: string;
  isPolicyBased: boolean;
}

type PolicyHolder = Pick<
  EmployeeWithCategoryRecord,
  'departmentId' | 'employmentType' | 'policyGroupId' | 'designation'
>;

/** Group and department first, then group, then department, then general. */
const scopeRank = (policy: LeavePolicyRecord) =>
  (policy.policyGroupId ? 2 : 0) + (policy.departmentId ? 1 : 0);

/** A policy for the person's own staff category beats one for all staff. */
const ownRank = (policy: LeavePolicyRecord, employee: PolicyHolder) =>
  (policy.employeeCategory === employee.designation.category ? 4 : 0) +
  scopeRank(policy);

const inOwnScope = (policy: LeavePolicyRecord, employee: PolicyHolder) =>
  (policy.departmentId === null ||
    policy.departmentId === employee.departmentId) &&
  (policy.policyGroupId === null ||
    policy.policyGroupId === employee.policyGroupId);

/** The most specific policy; the version decides only between equals. */
function mostSpecific(
  policies: LeavePolicyRecord[],
  rank: (policy: LeavePolicyRecord) => number,
): LeavePolicyRecord | undefined {
  return policies.reduce<LeavePolicyRecord | undefined>(
    (best, policy) =>
      !best ||
      rank(policy) > rank(best) ||
      (rank(policy) === rank(best) && policy.version > best.version)
        ? policy
        : best,
    undefined,
  );
}

/** The one policy per leave code that applies to the person. */
export function applicablePolicies(
  policies: LeavePolicyRecord[],
  employee: PolicyHolder,
): LeavePolicyRecord[] {
  const fitting = policies.filter(
    (policy) =>
      (policy.appliesToAllCategories ||
        policy.employeeCategory === employee.designation.category) &&
      (policy.employmentType === null ||
        policy.employmentType === employee.employmentType) &&
      inOwnScope(policy, employee),
  );
  return [...new Set(fitting.map((policy) => policy.code))].map((code) =>
    mostSpecific(
      fitting.filter((policy) => policy.code === code),
      (policy) => ownRank(policy, employee),
    )!,
  );
}

/**
 * The same choice as `findPolicyByCodeAndContext`, from active policies of one
 * year that are already loaded.
 */
export function policyForCode(
  policies: LeavePolicyRecord[],
  code: string,
  employee: PolicyHolder,
): LeavePolicyRecord | null {
  const sameCode = policies.filter((policy) => policy.code === code);
  return (
    mostSpecific(
      sameCode.filter(
        (policy) =>
          policy.employeeCategory === employee.designation.category &&
          inOwnScope(policy, employee),
      ),
      scopeRank,
    ) ??
    mostSpecific(
      sameCode.filter((policy) => policy.appliesToAllCategories),
      () => 0,
    ) ??
    null
  );
}

/** Written by the year-end rollover, not by hand. */
export const isRolloverEntry = (
  adjustment: Pick<LeaveBalanceAdjustmentRecord, 'rolloverFromYear' | 'reason'>,
) =>
  (adjustment.rolloverFromYear ?? null) !== null ||
  adjustment.reason.startsWith('[ANNUAL_ROLLOVER_');

/**
 * `taken`, `adjustmentsList` and `onDuty` are the person's own; `numYear` is
 * the policy year. On-Duty days count as used or pending OOD or ODE. They do
 * not change `entitled`, which is all that the check of a new request reads.
 */
export function policyBalance(
  policy: LeavePolicyRecord,
  joiningDate: Date,
  numYear: number,
  taken: TakenRecord[],
  adjustmentsList: LeaveBalanceAdjustmentRecord[],
  onDuty: Pick<OnDutyDays, 'code' | 'startDate' | 'days' | 'status'>[] = [],
): ComputedLeaveBalance {
  // Calculate approved and pending days in this year for this leave type or code
  let used = 0;
  let pending = 0;
  for (const t of taken) {
    const tYear = t.startDate.getUTCFullYear();
    const matchesType = policy.leaveTypeId
      ? t.leaveTypeId === policy.leaveTypeId
      : false;
    if (tYear === numYear && matchesType) {
      if (t.status === 'APPROVED') {
        used += t.days;
      } else if (t.status === 'PENDING') {
        pending += t.days;
      }
    }
  }
  for (const duty of onDuty) {
    if (duty.code !== policy.code) continue;
    if (duty.startDate.getUTCFullYear() !== numYear) continue;
    if (duty.status === 'APPROVED') used += duty.days;
    else pending += duty.days;
  }

  // Check if an authoritative annual rollover carry-forward entry exists for this year
  const rolloverCarryAdj = adjustmentsList.find(
    (adj) =>
      adj.adjustmentType === 'CARRY_FORWARD_CORRECTION' && isRolloverEntry(adj),
  );

  // Calculate carriedIn from previous years if carryForwardAllowed
  let carriedIn = 0;
  if (rolloverCarryAdj) {
    carriedIn = rolloverCarryAdj.days;
  } else if (
    policy.carryForwardAllowed &&
    !isParentalLeave(policy.code) &&
    policy.annualEntitlement !== null
  ) {
    const joiningYear = joiningDate.getUTCFullYear();
    const maxCarry = policy.carryForwardLimit;
    for (let y = joiningYear; y < numYear; y++) {
      let prevUsed = 0;
      for (const t of taken) {
        if (
          t.startDate.getUTCFullYear() === y &&
          t.status === 'APPROVED' &&
          t.leaveTypeId === policy.leaveTypeId
        ) {
          prevUsed += t.days;
        }
      }
      const left = policy.annualEntitlement + carriedIn - prevUsed;
      carriedIn =
        maxCarry !== null
          ? Math.min(maxCarry, Math.max(0, left))
          : Math.max(0, left);
    }
  }

  let adjustments = 0;
  for (const adj of adjustmentsList) {
    if (isRolloverEntry(adj)) {
      // Rollover CARRY_FORWARD_CORRECTION is already accounted for in `carriedIn`;
      // Rollover LAPSE is an audit record of the prior year's uncarried surplus.
      continue;
    }
    if (
      adj.adjustmentType === 'CREDIT' ||
      adj.adjustmentType === 'OPENING_CORRECTION'
    ) {
      adjustments += adj.days;
    } else if (
      adj.adjustmentType === 'DEBIT' ||
      adj.adjustmentType === 'LAPSE'
    ) {
      adjustments -= adj.days;
    } else if (adj.adjustmentType === 'CARRY_FORWARD_CORRECTION') {
      adjustments += adj.days;
    }
  }

  const isPolicyBased = policy.annualEntitlement === null;
  let entitled: number | null = null;
  let remaining: number | null = null;

  if (!isPolicyBased && policy.annualEntitlement !== null) {
    entitled = policy.annualEntitlement + carriedIn + adjustments;
    const reservedPending = policy.reservePendingBalance ? pending : 0;
    remaining = entitled - used - reservedPending;
  }

  return {
    leaveCode: policy.code,
    leaveName: policy.name,
    policyId: policy.id,
    policyYear: policy.policyYear,
    employeeCategory: policy.employeeCategory,
    entitlementUnit: policy.entitlementUnit,
    entitled,
    carriedIn,
    adjustments,
    used,
    pending,
    remaining,
    allowHalfDay:
      policy.halfDayAllowed && policy.entitlementUnit !== 'CALENDAR_DAYS',
    attachmentRequired: policy.attachmentRequired,
    requiresAcademicCoverage: policy.requiresAcademicCoverage,
    requiresOperationalCoverage: policy.requiresOperationalCoverage,
    attendanceStatus: policy.attendanceStatus,
    isPolicyBased,
  };
}
