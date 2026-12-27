// Year-end leave rollover: preview, run and CSV (features/LEAVE_MANAGEMENT.md).
// Maternity and paternity leave are left out: they never carry forward.
import { campusDay } from '../../common/campus-time.js';
import { escapeCsvCell } from '../../common/csv.js';
import { HttpError } from '../../common/http-error.js';
import type { Access } from '../auth/auth.service.js';
import type { Notifier } from '../notifications/notifications.service.js';
import type { LeavePolicyService } from './leave-policy.service.js';
import type { LeavePolicyRecord } from './leave-policy.repository.js';
import type { LeaveRepository, TakenRecord } from './leave.repository.js';
import {
  applicablePolicies,
  policyBalance,
  policyForCode,
} from './leave-balance.js';
import { daysByYear, isParentalLeave, yearBalance } from './leave.rules.js';
import type { RolloverExecuteInput, RolloverQuery } from './leave.schema.js';

export interface EmployeeRolloverRecord {
  employeeId: string;
  employeeCode: string;
  name: string;
  department: { id: number; code: string; name: string };
  joiningDate: string;
  balances: Array<{
    leaveTypeId: number;
    leaveTypeCode: string;
    leaveTypeName: string;
    yearlyQuota: number | null;
    carryForwardMax: number;
    closingBalance: number | null;
    carriedForward: number;
    lapsed: number;
    nextYearOpening: number | null;
  }>;
}

/**
 * The totals and departments count only the people a run would still do. The
 * records of a preview list everyone.
 */
export interface RolloverSummary {
  fromYear: number;
  toYear: number;
  /** People already rolled over into `toYear`. */
  rolledOverIds: string[];
  /** Some are done and nobody else has days to write: a run is refused. */
  nothingLeft: boolean;
  /**
   * Policies that carry days forward with no maximum. Balances read that as no
   * limit, so lapsing the days here would contradict them: a run is refused.
   */
  policiesWithoutLimit: string[];
  totalEmployees: number;
  totalDaysCarriedForward: number;
  totalDaysLapsed: number;
  departmentSummaries: Array<{
    departmentCode: string;
    departmentName: string;
    employeeCount: number;
    carriedForward: number;
    lapsed: number;
  }>;
  records: EmployeeRolloverRecord[];
}

type RolloverBalance = EmployeeRolloverRecord['balances'][number];

const forbidden = (message: string) => new HttpError(403, 'FORBIDDEN', message);

const round = (days: number) => Math.round(days * 100) / 100;
const total = (balances: RolloverBalance[], key: 'carriedForward' | 'lapsed') =>
  round(balances.reduce((sum, balance) => sum + balance[key], 0));

function groupByEmployee<T extends { employeeId: string }>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.employeeId);
    if (group) group.push(row);
    else groups.set(row.employeeId, [row]);
  }
  return groups;
}

/** Next year's policy, or this year's when there is none, sets the limits. */
function carryOver(
  from: LeavePolicyRecord,
  to: LeavePolicyRecord | undefined,
  closingBalance: number,
) {
  const rules = to ?? from;
  const carriedForward = rules.carryForwardAllowed
    ? Math.min(rules.carryForwardLimit ?? 0, closingBalance)
    : 0;
  const surplus = Math.max(0, closingBalance - carriedForward);
  const entitlement = to?.annualEntitlement ?? from.annualEntitlement;
  return {
    closingBalance,
    carriedForward,
    lapsed: rules.lapseAtYearEnd || rules.carryForwardAllowed ? surplus : 0,
    nextYearOpening: entitlement === null ? null : entitlement + carriedForward,
  };
}

function quotaBalance(
  type: Awaited<ReturnType<LeaveRepository['types']>>[number],
  taken: TakenRecord[],
  fromYear: number,
  toYear: number,
  firstYear: number,
): RolloverBalance {
  const row = {
    leaveTypeId: type.id,
    leaveTypeCode: type.code,
    leaveTypeName: type.name,
    yearlyQuota: type.yearlyQuota,
    carryForwardMax: type.carryForwardMax,
  };
  const days = daysByYear(taken, type.id);
  const from = yearBalance(type, days, fromYear, firstYear);
  const to = yearBalance(type, days, toYear, firstYear);
  if (from.entitled === null) {
    return {
      ...row,
      closingBalance: null,
      carriedForward: 0,
      lapsed: 0,
      nextYearOpening: null,
    };
  }
  const closingBalance = Math.max(0, from.entitled - from.used);
  return {
    ...row,
    closingBalance,
    carriedForward: to.carriedIn,
    lapsed: Math.max(0, closingBalance - to.carriedIn),
    nextYearOpening: to.entitled,
  };
}

const toRecord = (
  employee: Awaited<ReturnType<LeaveRepository['activeEmployees']>>[number],
  balances: RolloverBalance[],
): EmployeeRolloverRecord => ({
  employeeId: employee.id,
  employeeCode: employee.employeeCode,
  name: `${employee.firstName} ${employee.lastName}`,
  department: employee.department,
  joiningDate: employee.joiningDate.toISOString().slice(0, 10),
  balances,
});

function summarise(
  fromYear: number,
  toYear: number,
  records: EmployeeRolloverRecord[],
  rolledOver: Set<string>,
  policiesWithoutLimit: string[],
): RolloverSummary {
  const left = records.filter((record) => !rolledOver.has(record.employeeId));
  const departments = new Map<
    string,
    RolloverSummary['departmentSummaries'][number]
  >();
  for (const { department, balances } of left) {
    const before = departments.get(department.code);
    departments.set(department.code, {
      departmentCode: department.code,
      departmentName: department.name,
      employeeCount: (before?.employeeCount ?? 0) + 1,
      carriedForward: round(
        (before?.carriedForward ?? 0) + total(balances, 'carriedForward'),
      ),
      lapsed: round((before?.lapsed ?? 0) + total(balances, 'lapsed')),
    });
  }
  const all = left.flatMap((record) => record.balances);
  const totalDaysCarriedForward = total(all, 'carriedForward');
  const totalDaysLapsed = total(all, 'lapsed');
  return {
    fromYear,
    toYear,
    rolledOverIds: records
      .filter((record) => rolledOver.has(record.employeeId))
      .map((record) => record.employeeId),
    nothingLeft: totalDaysCarriedForward + totalDaysLapsed === 0,
    policiesWithoutLimit,
    totalEmployees: left.length,
    totalDaysCarriedForward,
    totalDaysLapsed,
    departmentSummaries: [...departments.values()],
    records,
  };
}

export function createLeaveRollover(
  repo: LeaveRepository,
  notifier?: Notifier,
  policyService?: LeavePolicyService,
) {
  /** Balances under the leave policies, computed from one load of each table. */
  async function policyRecords(
    policies: LeavePolicyService,
    departmentId: number | undefined,
    fromYear: number,
    toYear: number,
  ) {
    const [types, data] = await Promise.all([
      repo.types(),
      policies.loadRollover(departmentId, fromYear, toYear),
    ]);
    const taken = groupByEmployee(
      await repo.allTaken(data.employees.map((employee) => employee.id)),
    );
    const adjustments = groupByEmployee(data.adjustments);
    const onDuty = groupByEmployee(
      await repo.onDutyDays(data.employees.map((employee) => employee.id)),
    );
    const withoutLimit = new Set<string>();

    const records = data.employees.map((employee) => {
      const nextPolicies = applicablePolicies(data.policiesTo, employee);
      const balances = applicablePolicies(data.policiesFrom, employee)
        .filter((policy) => !isParentalLeave(policy.code))
        .map((policy): RolloverBalance => {
          const row = {
            leaveTypeId: types.find((t) => t.code === policy.code)?.id ?? 0,
            leaveTypeCode: policy.code,
            leaveTypeName: policy.name,
            yearlyQuota: policy.annualEntitlement,
            carryForwardMax: policy.carryForwardLimit ?? 0,
          };
          if (policy.annualEntitlement === null) {
            return {
              ...row,
              closingBalance: null,
              carriedForward: 0,
              lapsed: 0,
              nextYearOpening: null,
            };
          }
          // The policy that the balance screens use.
          const counted =
            policyForCode(data.policiesFrom, policy.code, employee) ?? policy;
          const { entitled, used } = policyBalance(
            counted,
            employee.joiningDate,
            fromYear,
            taken.get(employee.id) ?? [],
            (adjustments.get(employee.id) ?? []).filter(
              (adjustment) => adjustment.leaveCode === counted.code,
            ),
            onDuty.get(employee.id) ?? [],
          );
          const next = nextPolicies.find((p) => p.code === policy.code);
          const closing = Math.max(0, entitled === null ? 0 : entitled - used);
          const rules = next ?? policy;
          if (
            rules.carryForwardAllowed &&
            rules.carryForwardLimit === null &&
            closing > 0 &&
            !data.rolledOver.has(employee.id)
          ) {
            const staff = rules.appliesToAllCategories
              ? 'all staff'
              : rules.employeeCategory === 'TEACHING'
                ? 'teaching'
                : 'non-teaching';
            withoutLimit.add(
              `${rules.name} (${rules.code} ${rules.policyYear}, ${staff})`,
            );
          }
          return { ...row, ...carryOver(policy, next, closing) };
        });
      return toRecord(employee, balances);
    });
    return {
      records,
      rolledOver: data.rolledOver,
      policiesWithoutLimit: [...withoutLimit].sort(),
    };
  }

  /** Balances from the leave types' own quotas, when there are no policies. */
  async function quotaRecords(
    departmentId: number | undefined,
    fromYear: number,
    toYear: number,
  ) {
    const [types, employees] = await Promise.all([
      repo.types(),
      repo.activeEmployees(departmentId),
    ]);
    const taken = groupByEmployee(
      await repo.allTaken(employees.map((employee) => employee.id)),
    );
    return employees.map((employee) =>
      toRecord(
        employee,
        types
          .filter((type) => type.active && !isParentalLeave(type.code))
          .map((type) =>
            quotaBalance(
              type,
              taken.get(employee.id) ?? [],
              fromYear,
              toYear,
              employee.joiningDate.getUTCFullYear(),
            ),
          ),
      ),
    );
  }

  async function load(access: Access, query: RolloverQuery) {
    if (access.scope === 'own') {
      throw forbidden(
        'Only Department Heads and HR Administrators can preview leave rollover.',
      );
    }
    if (access.scope === 'department' && !access.departmentId) {
      throw forbidden('Your login is not linked to a department.');
    }
    const departmentId =
      access.scope === 'department' ? access.departmentId! : query.departmentId;
    const fromYear = query.year;
    const toYear = query.targetYear ?? fromYear + 1;
    const loaded = policyService
      ? await policyRecords(policyService, departmentId, fromYear, toYear)
      : {
          records: await quotaRecords(departmentId, fromYear, toYear),
          rolledOver: new Set<string>(),
          policiesWithoutLimit: [],
        };
    return { fromYear, toYear, ...loaded };
  }

  return {
    /**
     * Previews institutional year-end leave rollover and carry-forward balances.
     */
    async previewRollover(
      access: Access,
      query: RolloverQuery,
    ): Promise<RolloverSummary> {
      const { fromYear, toYear, records, rolledOver, policiesWithoutLimit } =
        await load(access, query);
      return summarise(
        fromYear,
        toYear,
        records,
        rolledOver,
        policiesWithoutLimit,
      );
    },

    /**
     * Saves the year-end rollover in the balance ledger. People who already
     * have one for the new year are left out, so one department can go first.
     */
    async executeRollover(
      access: Access,
      input: RolloverExecuteInput,
      _ip?: string,
    ) {
      void _ip;
      if (access.scope !== 'all') {
        throw forbidden(
          'Only institutional HR Administrators can execute year-end leave rollover.',
        );
      }

      if (input.fromYear >= campusDay().getUTCFullYear()) {
        throw new HttpError(
          409,
          'YEAR_NOT_ENDED',
          `${input.fromYear} has not ended yet. Run the rollover from 1 January ${input.fromYear + 1}.`,
        );
      }

      const { fromYear, toYear, records, rolledOver, policiesWithoutLimit } =
        await load(access, {
          year: input.fromYear,
          targetYear: input.toYear,
          departmentId: input.departmentId,
        });
      const summary = {
        ...summarise(
          fromYear,
          toYear,
          records,
          rolledOver,
          policiesWithoutLimit,
        ),
        records: records.filter((record) => !rolledOver.has(record.employeeId)),
      };
      if (summary.nothingLeft && rolledOver.size === 0) {
        throw new HttpError(
          409,
          'NOTHING_TO_ROLL_OVER',
          `There is no unused leave from ${fromYear} to carry forward or lapse.`,
        );
      }
      if (summary.nothingLeft) {
        throw new HttpError(
          409,
          'ROLLOVER_ALREADY_EXECUTED',
          `Annual leave rollover from ${fromYear} to ${toYear} has already been executed.`,
        );
      }

      if (policiesWithoutLimit.length > 0) {
        throw new HttpError(
          409,
          'CARRY_FORWARD_LIMIT_MISSING',
          `Set a maximum carry forward first for: ${policiesWithoutLimit.join(', ')}.`,
        );
      }

      if (policyService) {
        const rolloverTag = `[ANNUAL_ROLLOVER_${fromYear}_${toYear}]`;
        const entries = summary.records.flatMap(({ employeeId, balances }) =>
          balances.flatMap((balance) => {
            const entry = {
              employeeId,
              leaveCode: balance.leaveTypeCode,
              policyYear: String(toYear),
            };
            return [
              {
                ...entry,
                adjustmentType: 'CARRY_FORWARD_CORRECTION' as const,
                days: balance.carriedForward,
                reason: `${rolloverTag} Carried forward ${balance.carriedForward} days from ${fromYear}`,
              },
              {
                ...entry,
                adjustmentType: 'LAPSE' as const,
                days: balance.lapsed,
                reason: `${rolloverTag} Lapsed ${balance.lapsed} unused days from ${fromYear}`,
              },
            ].filter(({ days }) => days > 0);
          }),
        );
        await policyService.executeRolloverLedger(
          access,
          fromYear,
          toYear,
          entries,
        );
      }

      if (notifier) {
        await notifier.notifyRole('HOD', null, {
          kind: 'leave.rollover.completed',
          title: `Annual Leave Rollover (${input.fromYear} → ${input.toYear}) Completed`,
          body: `Annual leave rollover successfully processed for ${summary.totalEmployees} employees. ${summary.totalDaysCarriedForward} days carried forward into ${input.toYear}.`,
          link: '/leave',
        });
      }

      return {
        success: true,
        executedAt: new Date().toISOString(),
        summary,
      };
    },

    /**
     * Exports institutional year-end leave rollover statement as CSV.
     */
    async exportRolloverCsv(
      access: Access,
      query: RolloverQuery,
    ): Promise<string> {
      const summary = await this.previewRollover(access, query);
      const headers = [
        'Employee Code',
        'Faculty Name',
        'Department',
        'Leave Code',
        'Leave Name',
        `Year ${summary.fromYear} Quota`,
        `Year ${summary.fromYear} Closing Balance`,
        `Carried Forward into ${summary.toYear}`,
        `Lapsed Days`,
        `Year ${summary.toYear} Opening Balance`,
      ];
      const rows = summary.records.flatMap((record) =>
        record.balances.map((balance) => [
          record.employeeCode,
          record.name,
          record.department.code,
          balance.leaveTypeCode,
          balance.leaveTypeName,
          balance.yearlyQuota ?? 'As per policy',
          balance.closingBalance ?? '—',
          balance.carriedForward,
          balance.lapsed,
          balance.nextYearOpening ?? 'As per policy',
        ]),
      );
      return [headers, ...rows]
        .map((cells) => cells.map(escapeCsvCell).join(','))
        .join('\r\n');
    },
  };
}
