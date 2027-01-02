import { SEMESTER_LIMIT } from './semester-limit.js';
import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import type { Access } from '../auth/auth.service.js';
import { hasFullAccess } from '../auth/permissions.js';
import type { AcademicCalendarService } from '../academic-calendar/academic-calendar.service.js';
import {
  createLeavePolicySchema,
  type CreateLeaveBalanceAdjustmentInput,
  type CreateLeavePolicyInput,
  type QueryLeaveBalanceAdjustmentInput,
  type QueryLeavePolicyInput,
  type StaffCategoryType,
  type UpdateLeavePolicyInput,
  type UpdateOnDutyDutyMappingInput,
} from './leave-policy.schema.js';
import type {
  EmployeeWithCategoryRecord,
  LeaveBalanceAdjustmentRecord,
  LeavePolicyRecord,
  LeavePolicyRepository,
  OnDutyDutyMappingRecord,
} from './leave-policy.repository.js';
import {
  applicablePolicies,
  isRolloverEntry,
  policyBalance,
  policyForCode,
  type ComputedLeaveBalance,
} from './leave-balance.js';
import type { LeaveRepository } from './leave.repository.js';
import {
  needsApprovedPolicy,
  policyProblem,
  rangesOverlap,
} from './leave.rules.js';

const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);
const forbidden = (message: string) => new HttpError(403, 'FORBIDDEN', message);
/** For leave that JCET must approve before anyone can use it. */
export const policyNotApproved = (message: string) =>
  new HttpError(409, 'POLICY_NOT_APPROVED', message);
const notFound = (message = 'Resource not found') =>
  new HttpError(404, 'NOT_FOUND', message);

export interface LeavePolicyService {
  listPolicies(
    access: Access,
    query: QueryLeavePolicyInput,
  ): Promise<LeavePolicyRecord[]>;
  getApplicablePolicies(
    access: Access,
    employeeId?: string,
    policyYear?: string,
    referenceDate?: Date,
  ): Promise<LeavePolicyRecord[]>;
  getPolicyById(access: Access, id: string): Promise<LeavePolicyRecord>;
  createPolicy(
    access: Access,
    input: CreateLeavePolicyInput,
    ip?: string,
  ): Promise<LeavePolicyRecord>;
  updatePolicy(
    access: Access,
    id: string,
    input: UpdateLeavePolicyInput,
    ip?: string,
  ): Promise<LeavePolicyRecord>;
  deletePolicy(
    access: Access,
    id: string,
    ip?: string,
  ): Promise<LeavePolicyRecord>;
  getEmployee(employeeId: string): Promise<EmployeeWithCategoryRecord>;
  calculateEmployeeBalance(
    access: Access,
    employeeId: string,
    leaveCode: string,
    policyYear?: string,
    resolvedPolicy?: LeavePolicyRecord,
  ): Promise<ComputedLeaveBalance>;
  calculateAllBalances(
    access: Access,
    employeeId: string,
    policyYear?: string,
  ): Promise<ComputedLeaveBalance[]>;
  createAdjustment(
    access: Access,
    input: CreateLeaveBalanceAdjustmentInput,
    ip?: string,
  ): Promise<LeaveBalanceAdjustmentRecord>;
  /** Everything the year-end rollover needs, in a fixed number of queries. */
  loadRollover(
    departmentId: number | undefined,
    fromYear: number,
    toYear: number,
  ): Promise<{
    employees: EmployeeWithCategoryRecord[];
    policiesFrom: LeavePolicyRecord[];
    policiesTo: LeavePolicyRecord[];
    /** Of `fromYear`, newest first. */
    adjustments: LeaveBalanceAdjustmentRecord[];
    /** People whose rollover into `toYear` is already in the ledger. */
    rolledOver: Set<string>;
  }>;
  /** All or nothing; 409 if anyone in `entries` was rolled over before. */
  executeRolloverLedger(
    access: Access,
    fromYear: number,
    toYear: number,
    entries: Array<{
      employeeId: string;
      leaveCode: string;
      policyYear: string;
      adjustmentType: 'CARRY_FORWARD_CORRECTION' | 'LAPSE';
      days: number;
      reason: string;
    }>,
  ): Promise<number>;
  listAdjustments(
    access: Access,
    query: QueryLeaveBalanceAdjustmentInput,
  ): Promise<LeaveBalanceAdjustmentRecord[]>;
  getPolicyGroups(
    access: Access,
    category?: StaffCategoryType,
  ): ReturnType<LeavePolicyRepository['findPolicyGroups']>;
  getDutyMappings(access: Access): Promise<OnDutyDutyMappingRecord[]>;
  updateDutyMapping(
    access: Access,
    input: UpdateOnDutyDutyMappingInput,
  ): Promise<OnDutyDutyMappingRecord>;
  resolveDutyLeaveCode(dutyCategory: string): Promise<'ODE' | 'OOD'>;
}

export const DEFAULT_DUTY_MAPPINGS: Record<string, 'ODE' | 'OOD'> = {
  UNIVERSITY_VALUATION: 'ODE',
  EXTERNAL_EXAMINER: 'ODE',
  CONFERENCE_SEMINAR: 'OOD',
  FDP_WORKSHOP: 'OOD',
  BOS_BOE_MEETING: 'OOD',
  OFFICIAL_COLLEGE_DUTY: 'OOD',
};

/** Saved as sent when a policy is edited. */
const EDITABLE_FIELDS = [
  'name',
  'description',
  'policyGroupId',
  'approvalStatus',
  'annualEntitlement',
  'entitlementUnit',
  'carryForwardAllowed',
  'carryForwardLimit',
  'carryForwardExpiryMonths',
  'lapseAtYearEnd',
  'halfDayAllowed',
  'minimumNoticeDays',
  'maximumConsecutiveDays',
  'minimumServiceDays',
  'attachmentRequired',
  'attachmentRequiredAfterDays',
  'reasonRequired',
  'attendanceStatus',
  'affectsTimetable',
  'requiresAcademicCoverage',
  'requiresOperationalCoverage',
  'reservePendingBalance',
  'approvalPolicyKey',
  'active',
] as const satisfies readonly (keyof UpdateLeavePolicyInput)[];

// A scoped login missing the department or employee that scopes it sees nothing.
const hasNoScope = (access: Access) =>
  (access.scope === 'department' && !access.departmentId) ||
  (access.scope === 'own' && !access.employeeId);

export function createLeavePolicyService(
  policyRepo: LeavePolicyRepository,
  leaveRepo: LeaveRepository,
  calendarService?: AcademicCalendarService,
): LeavePolicyService {
  void calendarService;

  async function resolveEmployee(
    employeeId?: string | null,
  ): Promise<EmployeeWithCategoryRecord> {
    if (!employeeId) throw invalid('Employee ID is required');
    const employee = await policyRepo.findEmployee(employeeId);
    if (!employee) throw notFound('Employee not found');
    return employee;
  }

  function assertManage(access: Access) {
    if (!hasFullAccess(access.role) && access.role !== 'HR Admin') {
      throw forbidden(
        'Only HR Admins, the Principal and Super Admins can manage leave policies',
      );
    }
  }

  return {
    async listPolicies(access: Access, query: QueryLeavePolicyInput) {
      if (hasNoScope(access)) return [];
      const where: Parameters<typeof policyRepo.findPolicies>[0] = {};
      if (query.policyYear) where.policyYear = query.policyYear;
      if (query.employeeCategory)
        where.employeeCategory = query.employeeCategory;
      if (query.code) where.code = query.code.toUpperCase();
      if (query.active !== undefined) where.active = query.active;

      if (access.scope !== 'all') {
        where.OR = [
          { departmentId: access.departmentId },
          { departmentId: null },
        ];
      } else if (query.departmentId !== undefined) {
        where.departmentId = query.departmentId;
      }

      return policyRepo.findPolicies(where);
    },

    async getApplicablePolicies(
      access: Access,
      employeeId?: string,
      policyYear?: string,
      referenceDate?: Date,
    ) {
      const targetId = employeeId ?? access.employeeId;
      const employee = await resolveEmployee(targetId);

      // Verify scope
      if (access.scope === 'own' && employee.id !== access.employeeId) {
        throw forbidden('You can only view your own applicable leave policies');
      }
      if (
        access.scope === 'department' &&
        employee.departmentId !== access.departmentId
      ) {
        throw forbidden(
          'You cannot view policies for employees of other departments',
        );
      }

      const year = policyYear ?? String(campusDay().getUTCFullYear());
      const policies = await policyRepo.findPolicies({
        policyYear: year,
        active: true,
      });
      const dateMatched = referenceDate
        ? policies.filter(
            (pol) =>
              pol.effectiveFrom.getTime() <= referenceDate.getTime() &&
              (!pol.effectiveTo ||
                pol.effectiveTo.getTime() >= referenceDate.getTime()),
          )
        : policies;
      return applicablePolicies(dateMatched, employee);
    },

    async getPolicyById(access: Access, id: string) {
      const policy = await policyRepo.findPolicyById(id);
      const visible =
        access.scope === 'all' ||
        policy?.departmentId == null ||
        policy.departmentId === access.departmentId;
      if (!policy || !visible) throw notFound('Leave policy not found');
      return policy;
    },

    async createPolicy(
      access: Access,
      rawInput: CreateLeavePolicyInput,
      ip?: string,
    ) {
      assertManage(access);
      const input = createLeavePolicySchema.parse(rawInput);

      const newFrom = new Date(`${input.effectiveFrom}T00:00:00Z`);
      const newTo = input.effectiveTo
        ? new Date(`${input.effectiveTo}T00:00:00Z`)
        : null;

      if (newTo && newTo < newFrom) {
        throw invalid(
          'effectiveTo date cannot be earlier than effectiveFrom date',
        );
      }
      const problem = policyProblem({
        code: input.code,
        active: input.active,
        approvalStatus: input.approvalStatus,
        annualEntitlement: input.annualEntitlement ?? null,
      });
      if (problem) throw invalid(problem);

      return policyRepo.writePolicy(async (transaction) => {
        // Used days are counted by leave type, so every policy needs one.
        const leaveTypeId = await transaction.findLeaveTypeId(input.code);
        if (leaveTypeId === null) {
          throw invalid(`There is no leave type with the code ${input.code}`);
        }

        // Check duplicate or overlapping effective date range in same scope
        const policies = await transaction.findPolicies({
          code: input.code,
          policyYear: input.policyYear,
          employeeCategory: input.employeeCategory,
        });
        const sameScope = policies.filter(
          (p) =>
            (p.departmentId ?? null) === (input.departmentId ?? null) &&
            (p.policyGroupId ?? null) === (input.policyGroupId ?? null),
        );
        const overlapping = sameScope.find(
          (p) =>
            p.active &&
            rangesOverlap(newFrom, newTo, p.effectiveFrom, p.effectiveTo),
        );
        if (overlapping) {
          throw new HttpError(
            409,
            'DUPLICATE_POLICY',
            `Policy for code ${input.code} already exists or has overlapping effective dates for year ${input.policyYear}, category ${input.employeeCategory}${input.policyGroupId ? ` and group ${input.policyGroupId}` : ''}`,
          );
        }

        const maxVersion = sameScope.reduce(
          (max, p) => Math.max(max, p.version ?? 1),
          0,
        );
        const nextVersion = maxVersion + 1;

        const created = await transaction.createPolicy({
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          policyYear: input.policyYear,
          employeeCategory: input.employeeCategory,
          appliesToAllCategories: input.appliesToAllCategories ?? false,
          employmentType: input.employmentType ?? null,
          departmentId: input.departmentId ?? null,
          policyGroupId: input.policyGroupId ?? null,
          approvalStatus: input.approvalStatus ?? 'AWAITING_APPROVAL',
          leaveTypeId,
          annualEntitlement: input.annualEntitlement ?? null,
          entitlementUnit: input.entitlementUnit ?? 'DAYS',
          carryForwardAllowed: input.carryForwardAllowed ?? false,
          carryForwardLimit: input.carryForwardLimit ?? null,
          carryForwardExpiryMonths: input.carryForwardExpiryMonths ?? null,
          lapseAtYearEnd: input.lapseAtYearEnd ?? true,
          halfDayAllowed: input.halfDayAllowed ?? false,
          minimumNoticeDays: input.minimumNoticeDays ?? 0,
          maximumConsecutiveDays: input.maximumConsecutiveDays ?? null,
          minimumServiceDays: input.minimumServiceDays ?? null,
          attachmentRequired: input.attachmentRequired ?? false,
          attachmentRequiredAfterDays:
            input.attachmentRequiredAfterDays ?? null,
          reasonRequired: input.reasonRequired ?? true,
          attendanceStatus: input.attendanceStatus ?? 'ON_LEAVE',
          affectsTimetable: input.affectsTimetable ?? true,
          requiresAcademicCoverage: input.requiresAcademicCoverage ?? true,
          requiresOperationalCoverage:
            input.requiresOperationalCoverage ?? false,
          reservePendingBalance: input.reservePendingBalance ?? true,
          approvalPolicyKey: input.approvalPolicyKey ?? 'STANDARD',
          calendarPolicyKey: input.calendarPolicyKey ?? 'INSTITUTION_CALENDAR',
          version: nextVersion,
          active: input.active ?? true,
          effectiveFrom: newFrom,
          effectiveTo: newTo,
        });
        await transaction.audit({
          actorUserId: access.userId,
          action: 'leave_policy.create',
          resourceId: created.id,
          after: created,
          ip,
        });
        return created;
      });
    },

    async updatePolicy(
      access: Access,
      id: string,
      input: UpdateLeavePolicyInput,
      ip?: string,
    ) {
      assertManage(access);
      return policyRepo.writePolicy(async (transaction) => {
        const existing = await transaction.findPolicyById(id);
        if (!existing) throw notFound('Leave policy not found');

        const nextFrom = input.effectiveFrom
          ? new Date(`${input.effectiveFrom}T00:00:00Z`)
          : existing.effectiveFrom;
        const nextTo =
          input.effectiveTo !== undefined
            ? input.effectiveTo
              ? new Date(`${input.effectiveTo}T00:00:00Z`)
              : null
            : existing.effectiveTo;

        if (nextTo && nextTo < nextFrom) {
          throw invalid(
            'effectiveTo date cannot be earlier than effectiveFrom date',
          );
        }

        const nextGroupId =
          input.policyGroupId !== undefined
            ? input.policyGroupId
            : existing.policyGroupId;
        const nextActive =
          input.active !== undefined ? input.active : existing.active;
        const problem = policyProblem({
          code: existing.code,
          active: nextActive,
          approvalStatus: input.approvalStatus ?? existing.approvalStatus,
          annualEntitlement:
            input.annualEntitlement !== undefined
              ? input.annualEntitlement
              : existing.annualEntitlement,
        });
        if (problem) throw invalid(problem);

        const siblings = await transaction.findPolicies({
          code: existing.code,
          policyYear: existing.policyYear,
          employeeCategory: existing.employeeCategory,
        });
        const sameScope = siblings.filter(
          (p) =>
            (p.departmentId ?? null) === (existing.departmentId ?? null) &&
            (p.policyGroupId ?? null) === (nextGroupId ?? null),
        );
        if (nextActive) {
          const overlapping = sameScope.find(
            (p) =>
              p.id !== id &&
              p.active &&
              rangesOverlap(nextFrom, nextTo, p.effectiveFrom, p.effectiveTo),
          );
          if (overlapping) {
            throw new HttpError(
              409,
              'DUPLICATE_POLICY',
              `Updated effective dates overlap with another active policy version for ${existing.code} in ${existing.policyYear}`,
            );
          }
        }

        const updateData: Parameters<typeof transaction.updatePolicy>[1] = {
          version:
            sameScope.reduce(
              (max, policy) => Math.max(max, policy.version ?? 1),
              existing.version ?? 1,
            ) + 1,
        };
        if (existing.leaveTypeId === null) {
          updateData.leaveTypeId = await transaction.findLeaveTypeId(
            existing.code,
          );
        }
        for (const field of EDITABLE_FIELDS) {
          if (input[field] !== undefined) {
            Object.assign(updateData, { [field]: input[field] });
          }
        }
        if (input.effectiveFrom) updateData.effectiveFrom = nextFrom;
        if (input.effectiveTo !== undefined) updateData.effectiveTo = nextTo;

        const updated = await transaction.updatePolicy(id, updateData);
        await transaction.audit({
          actorUserId: access.userId,
          action: 'leave_policy.update',
          resourceId: id,
          before: existing,
          after: updated,
          ip,
        });
        return updated;
      });
    },

    async deletePolicy(access: Access, id: string, ip?: string) {
      assertManage(access);
      return policyRepo.writePolicy(async (transaction) => {
        const existing = await transaction.findPolicyById(id);
        if (!existing) throw notFound('Leave policy not found');
        const deleted = await transaction.deletePolicy(id);
        await transaction.audit({
          actorUserId: access.userId,
          action: 'leave_policy.delete',
          resourceId: id,
          before: existing,
          ip,
        });
        return deleted;
      });
    },

    async getEmployee(employeeId: string) {
      return resolveEmployee(employeeId);
    },

    async calculateEmployeeBalance(
      access: Access,
      employeeId: string,
      leaveCode: string,
      policyYear?: string,
      resolvedPolicy?: LeavePolicyRecord,
    ): Promise<ComputedLeaveBalance> {
      const employee = await resolveEmployee(employeeId);
      const year = policyYear ?? String(campusDay().getUTCFullYear());
      const numYear = parseInt(year.slice(0, 4), 10);

      // Find applicable policy
      const policy =
        resolvedPolicy ??
        (await policyRepo.findPolicyByCodeAndContext(
          leaveCode.toUpperCase(),
          year,
          employee.designation.category,
          employee.departmentId,
          employee.policyGroupId,
        ));

      if (!policy) {
        throw notFound(
          `No active leave policy found for ${leaveCode} in ${year}`,
        );
      }

      // Fetch taken records for employee
      const taken = await leaveRepo.taken(employee.id);

      // Fetch balance adjustments for employee in this year and leaveCode
      const adjustmentsList = await policyRepo.findAdjustments({
        employeeId: employee.id,
        policyYear: year,
        leaveCode: policy.code,
      });

      return policyBalance(
        policy,
        employee.joiningDate,
        numYear,
        taken,
        adjustmentsList,
        policy.code in SEMESTER_LIMIT
          ? await leaveRepo.onDutyDays([employee.id])
          : [],
      );
    },

    async calculateAllBalances(
      access: Access,
      employeeId: string,
      policyYear?: string,
    ): Promise<ComputedLeaveBalance[]> {
      const applicablePolicies = await this.getApplicablePolicies(
        access,
        employeeId,
        policyYear,
      );
      const results: ComputedLeaveBalance[] = [];
      for (const policy of applicablePolicies) {
        const balance = await this.calculateEmployeeBalance(
          access,
          employeeId,
          policy.code,
          policyYear,
        );
        results.push(balance);
      }
      return results;
    },

    async createAdjustment(
      access: Access,
      input: CreateLeaveBalanceAdjustmentInput,
      ip?: string,
    ) {
      assertManage(access);
      if (input.employeeId === access.employeeId) {
        throw forbidden(
          'You cannot adjust your own leave balance. Ask another HR Admin or a Super Admin.',
        );
      }
      const employee = await resolveEmployee(input.employeeId);

      // Verify policy exists
      const policy = await policyRepo.findPolicyByCodeAndContext(
        input.leaveCode,
        input.policyYear,
        employee.designation.category,
        employee.departmentId,
        employee.policyGroupId,
      );
      if (needsApprovedPolicy(input.leaveCode)) {
        // The same lookup as when the person applies for the leave.
        const applicable = await this.getApplicablePolicies(
          access,
          employee.id,
          input.policyYear,
        );
        if (
          !applicable.some(
            (p) =>
              p.code === input.leaveCode && p.approvalStatus === 'APPROVED',
          )
        ) {
          throw policyNotApproved(
            `This person has no approved ${input.leaveCode} policy for ${input.policyYear}. Set up and approve the policy first.`,
          );
        }
      }
      if (
        !policy &&
        (await policyRepo.findPolicies({ policyYear: input.policyYear }))
          .length === 0
      ) {
        throw invalid(`There are no leave policies for ${input.policyYear}.`);
      }
      if (
        policy &&
        (input.adjustmentType === 'DEBIT' || input.adjustmentType === 'LAPSE')
      ) {
        const { remaining, adjustments } = await this.calculateEmployeeBalance(
          access,
          employee.id,
          input.leaveCode,
          input.policyYear,
          policy,
        );
        // A wrong credit can be taken back even after it was used.
        if (
          remaining !== null &&
          input.days > Math.max(remaining, adjustments)
        ) {
          throw new HttpError(
            400,
            'INSUFFICIENT_BALANCE',
            `Only ${Math.max(0, Math.round(remaining * 100) / 100)} days of ${input.leaveCode} are left in ${input.policyYear}.`,
          );
        }
      }

      return policyRepo.createAdjustment(
        {
          employeeId: employee.id,
          leaveTypeId: policy?.leaveTypeId ?? null,
          policyId: policy?.id ?? null,
          leaveCode: input.leaveCode.toUpperCase(),
          policyYear: input.policyYear,
          rolloverFromYear: null,
          adjustmentType: input.adjustmentType,
          days: input.days,
          reason: input.reason,
          actorUserId: access.userId,
        },
        ip,
      );
    },

    async loadRollover(departmentId, fromYear, toYear) {
      const employee = {
        status: 'ACTIVE' as const,
        ...(departmentId ? { departmentId } : {}),
      };
      const [employees, policiesFrom, policiesTo, adjustments, written] =
        await Promise.all([
          policyRepo.findActiveEmployees(departmentId),
          policyRepo.findPolicies({
            policyYear: String(fromYear),
            active: true,
          }),
          policyRepo.findPolicies({ policyYear: String(toYear), active: true }),
          policyRepo.findAdjustments({
            policyYear: String(fromYear),
            employee,
          }),
          policyRepo.findAdjustments({ policyYear: String(toYear), employee }),
        ]);
      return {
        employees,
        policiesFrom,
        policiesTo,
        adjustments,
        rolledOver: new Set(
          written.filter(isRolloverEntry).map((entry) => entry.employeeId),
        ),
      };
    },

    async executeRolloverLedger(access, fromYear, toYear, entries) {
      assertManage(access);
      const [employees, policies] = await Promise.all([
        policyRepo.findActiveEmployees(),
        policyRepo.findPolicies({ policyYear: String(toYear), active: true }),
      ]);
      const byId = new Map(employees.map((person) => [person.id, person]));
      return policyRepo.executeRolloverAdjustments(
        fromYear,
        toYear,
        entries.map((item) => {
          const employee = byId.get(item.employeeId);
          if (!employee) throw notFound('Employee not found');
          const policy = policyForCode(policies, item.leaveCode, employee);
          return {
            employeeId: employee.id,
            leaveTypeId: policy?.leaveTypeId ?? null,
            policyId: policy?.id ?? null,
            leaveCode: item.leaveCode.toUpperCase(),
            policyYear: item.policyYear,
            rolloverFromYear: fromYear,
            adjustmentType: item.adjustmentType,
            days: item.days,
            reason: item.reason,
            actorUserId: access.userId,
          };
        }),
      );
    },

    async listAdjustments(
      access: Access,
      query: QueryLeaveBalanceAdjustmentInput,
    ) {
      if (hasNoScope(access)) return [];
      const where: Parameters<typeof policyRepo.findAdjustments>[0] = {};
      if (query.employeeId) where.employeeId = query.employeeId;
      if (query.policyYear) where.policyYear = query.policyYear;
      if (query.leaveCode) where.leaveCode = query.leaveCode.toUpperCase();

      if (access.scope === 'own') {
        where.employeeId = access.employeeId!;
      } else if (access.scope === 'department') {
        where.employee = { departmentId: access.departmentId! };
      }

      return policyRepo.findAdjustments(where);
    },

    async getPolicyGroups(_access: Access, category?: StaffCategoryType) {
      void _access;
      return policyRepo.findPolicyGroups(category);
    },

    async getDutyMappings(_access: Access) {
      void _access;
      const mappings = await policyRepo.findDutyMappings();
      if (mappings.length === 0) {
        // Return default duty mappings
        return Object.entries(DEFAULT_DUTY_MAPPINGS).map(
          ([dutyCategory, targetLeaveCode]) => ({
            id: dutyCategory,
            dutyCategory,
            targetLeaveCode,
            title: dutyCategory.replaceAll('_', ' '),
            description: null,
            active: true,
            updatedAt: new Date(),
          }),
        );
      }
      return mappings;
    },

    async updateDutyMapping(
      access: Access,
      input: UpdateOnDutyDutyMappingInput,
    ) {
      assertManage(access);
      return policyRepo.upsertDutyMapping({
        dutyCategory: input.dutyCategory,
        targetLeaveCode: input.targetLeaveCode,
        title: input.title ?? input.dutyCategory.replaceAll('_', ' '),
        description: input.description ?? null,
        active: input.active ?? true,
      });
    },

    async resolveDutyLeaveCode(dutyCategory: string): Promise<'ODE' | 'OOD'> {
      const mapping = await policyRepo.findDutyMappingByCategory(dutyCategory);
      if (mapping && mapping.active) {
        return mapping.targetLeaveCode as 'ODE' | 'OOD';
      }
      return DEFAULT_DUTY_MAPPINGS[dutyCategory] ?? 'OOD';
    },
  };
}
