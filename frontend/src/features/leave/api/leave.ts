import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { entrySchema } from '@/features/timetable/api/timetable';
import { apiRequest } from '@/services/api';

export const LEAVE_STATUS_LABEL = {
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
} as const;
export type LeaveStatus = keyof typeof LEAVE_STATUS_LABEL;

export const leaveTypeSchema = z.object({
  id: z.number(),
  code: z.string(),
  name: z.string(),
  description: z.string().optional(),
  yearlyQuota: z.number().nullable(),
  annualEntitlement: z.number().nullable().optional(),
  carryForwardAllowed: z.boolean().optional(),
  carryForwardMax: z.number(),
  allowHalfDay: z.boolean(),
  attachmentRequired: z.boolean().optional(),
  reasonRequired: z.boolean().optional(),
  minimumNoticeDays: z.number().optional(),
  maximumConsecutiveDays: z.number().optional(),
  approvalChain: z.array(z.string()).optional(),
  attendanceStatus: z.string().optional(),
  affectsTimetable: z.boolean().optional(),
  requiresCoverage: z.boolean().optional(),
  applicableEmployeeTypes: z
    .array(z.enum(['TEACHING', 'NON_TEACHING']))
    .optional(),
  active: z.boolean(),
  displayOrder: z.number().optional(),
  colorToken: z
    .enum(['blue', 'violet', 'rose', 'teal', 'cyan', 'amber', 'sky'])
    .optional(),
});
export type LeaveType = z.infer<typeof leaveTypeSchema>;
export type LeaveTypeInput = Partial<Omit<LeaveType, 'id'>> & {
  code: string;
  name: string;
};

export const balanceSchema = z.object({
  leaveType: z.object({
    id: z.number(),
    code: z.string(),
    name: z.string(),
    colorToken: z.string().optional(),
    attendanceStatus: z.string().optional(),
  }),
  active: z.boolean(),
  year: z.number(),
  entitlementUnit: z.string().optional(),
  entitled: z.number().nullable(),
  carriedIn: z.number(),
  used: z.number(),
  pending: z.number(),
  remaining: z.number().nullable(),
  allowHalfDay: z.boolean().optional(),
  requiresOperationalCoverage: z.boolean().optional(),
});
export type Balance = z.infer<typeof balanceSchema>;

export const requestSchema = z.object({
  id: z.string(),
  employee: z.object({
    id: z.string(),
    employeeCode: z.string(),
    name: z.string(),
  }),
  department: z.object({ id: z.number(), code: z.string(), name: z.string() }),
  leaveType: z.object({
    id: z.number(),
    code: z.string(),
    name: z.string(),
    colorToken: z.string().optional(),
    attendanceStatus: z.string().optional(),
  }),
  startDate: z.string(),
  endDate: z.string(),
  halfDay: z.enum(['FIRST', 'SECOND']).nullable(),
  days: z.number(),
  reason: z.string(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']),
  approverRoles: z.array(z.string()),
  pendingRole: z.string().nullable(),
  /** The request waits for the signed-in user, by the server's rules. */
  canDecide: z.boolean(),
  // Duty & official assignment fields (OOD / ODE)
  dutyType: z.string().nullable().optional(),
  organisation: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  referenceNumber: z.string().nullable().optional(),
  restrictedHolidayId: z.string().nullable().optional(),
  vacationPeriodId: z.string().nullable().optional(),
  policyId: z.string().nullable().optional(),
  policyVersion: z.number().nullable().optional(),
  policySnapshot: z.record(z.string(), z.unknown()).nullable().optional(),
  employeeCategory: z.string().optional(),
  affectsTimetable: z.boolean().optional(),
  coverageRequired: z.boolean().nullable().optional(),
  operationalCoverageRole: z.string().nullable().optional(),
  operationalCoverageNote: z.string().nullable().optional(),
  decisions: z.array(
    z.object({
      step: z.number(),
      role: z.string(),
      approved: z.boolean(),
      note: z.string().nullable(),
      decidedAt: z.string(),
      decidedBy: z.string(),
    }),
  ),
  createdAt: z.string(),
});
export type LeaveRequest = z.infer<typeof requestSchema>;

export interface LeaveApplyInput {
  leaveTypeId: number;
  startDate: string;
  endDate: string;
  halfDay: 'FIRST' | 'SECOND' | null;
  reason: string;
  dutyType?: string;
  organisation?: string;
  location?: string;
  referenceNumber?: string;
  restrictedHolidayId?: string;
  vacationPeriodId?: string;
  coverageRequired?: boolean;
  operationalCoverageRole?: string;
  operationalCoverageNote?: string;
}

export interface RequestFilters {
  status?: LeaveStatus;
  awaitingMe?: boolean;
  employeeId?: string;
  /** Requests with a day in this month, YYYY-MM. */
  month?: string;
}

const list = <T extends z.ZodType>(schema: T) =>
  z.object({ data: z.array(schema) });
const one = <T extends z.ZodType>(schema: T) => z.object({ data: schema });

export async function listLeaveTypes() {
  return list(leaveTypeSchema).parse(await apiRequest('/leave/types')).data;
}

export async function saveLeaveType(
  id: number | undefined,
  input: LeaveTypeInput,
) {
  return one(leaveTypeSchema).parse(
    await apiRequest(id ? `/leave/types/${id}` : '/leave/types', {
      method: id ? 'PATCH' : 'POST',
      body: input,
    }),
  ).data;
}

/** One person's balances for a year; the signed-in person's by default. */
export const balancesQuery = (year: number, employeeId?: string) =>
  queryOptions({
    queryKey: ['leave', 'balances', year, employeeId ?? 'mine'],
    queryFn: async () => {
      const search = new URLSearchParams({ year: String(year) });
      if (employeeId) search.set('employeeId', employeeId);
      return list(balanceSchema).parse(
        await apiRequest(`/leave/balances?${search}`),
      ).data;
    },
  });

const leaveCalendarSchema = z.object({
  restrictedHolidays: z.array(
    z.object({ id: z.string(), name: z.string(), date: z.string() }),
  ),
  vacations: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      startDate: z.string(),
      endDate: z.string(),
    }),
  ),
});

/** Restricted holidays and vacations HR has published for this person. */
export const leaveCalendarQuery = queryOptions({
  queryKey: ['leave', 'calendar'],
  queryFn: async () =>
    one(leaveCalendarSchema).parse(await apiRequest('/leave/calendar')).data,
});

/** The days the server would count, or its reason to refuse. */
export const leavePreviewQuery = (
  input: Pick<
    LeaveApplyInput,
    'leaveTypeId' | 'startDate' | 'endDate' | 'halfDay'
  >,
) =>
  queryOptions({
    queryKey: ['leave', 'preview', input],
    queryFn: async () => {
      const search = new URLSearchParams({
        leaveTypeId: String(input.leaveTypeId),
        startDate: input.startDate,
        endDate: input.endDate,
      });
      if (input.halfDay) search.set('halfDay', input.halfDay);
      return one(z.object({ days: z.number() })).parse(
        await apiRequest(`/leave/preview?${search}`),
      ).data.days;
    },
    retry: false,
  });

export async function listRequests(filters: RequestFilters) {
  const search = new URLSearchParams();
  if (filters.status) search.set('status', filters.status);
  if (filters.awaitingMe) search.set('awaitingMe', 'true');
  if (filters.employeeId) search.set('employeeId', filters.employeeId);
  if (filters.month) search.set('month', filters.month);
  return list(requestSchema).parse(
    await apiRequest(`/leave/requests?${search}`),
  ).data;
}

/** The applicant's weekly classes, for anyone who may see the request. */
export async function listApplicantClasses(requestId: string) {
  return z
    .object({ data: z.array(entrySchema) })
    .parse(await apiRequest(`/leave/requests/${requestId}/classes`)).data;
}

export async function getRequest(id: string) {
  return one(requestSchema).parse(await apiRequest(`/leave/requests/${id}`))
    .data;
}

export async function applyLeave(input: LeaveApplyInput) {
  return one(requestSchema).parse(
    await apiRequest('/leave/requests', { method: 'POST', body: input }),
  ).data;
}

export async function decideLeave(
  id: string,
  action: 'approve' | 'reject' | 'cancel' | 'recommend' | 'recommend_coverage',
  note?: string,
) {
  const isApproveType =
    action === 'approve' ||
    action === 'recommend' ||
    action === 'recommend_coverage';
  const apiEndpoint =
    action === 'cancel'
      ? `/leave/requests/${id}/cancel`
      : isApproveType
        ? `/leave/requests/${id}/approve`
        : `/leave/requests/${id}/reject`;

  const finalNote =
    action === 'recommend_coverage'
      ? `Recommended with coverage requirement. ${note ?? ''}`.trim()
      : action === 'recommend'
        ? `Recommended. ${note ?? ''}`.trim()
        : note;

  return one(requestSchema).parse(
    await apiRequest(apiEndpoint, {
      method: 'PATCH',
      body: action === 'cancel' ? {} : finalNote ? { note: finalNote } : {},
    }),
  ).data;
}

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

/** The totals and departments count only the people a run would still do. */
export interface RolloverSummary {
  fromYear: number;
  toYear: number;
  rolledOverIds: string[];
  /** Everyone with days to carry or lapse is done: a run is refused. */
  nothingLeft: boolean;
  /** These carry days forward with no maximum: a run is refused. */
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

export interface RolloverQuery {
  year?: number;
  targetYear?: number;
  departmentId?: number;
}

export interface RolloverExecuteInput {
  fromYear: number;
  toYear: number;
  departmentId?: number;
  notes?: string;
}

function rolloverSearch(query: RolloverQuery) {
  const search = new URLSearchParams();
  if (query.year) search.set('year', String(query.year));
  if (query.targetYear) search.set('targetYear', String(query.targetYear));
  if (query.departmentId)
    search.set('departmentId', String(query.departmentId));
  return search;
}

export async function previewLeaveRollover(
  query: RolloverQuery = {},
): Promise<RolloverSummary> {
  const res = await apiRequest(
    `/leave/rollover/preview?${rolloverSearch(query)}`,
  );
  return (res as { data: RolloverSummary }).data;
}

/** The statement as the server writes it, safe to open in a spreadsheet. */
export async function getRolloverCsv(query: RolloverQuery) {
  return (await apiRequest(`/leave/rollover/export?${rolloverSearch(query)}`, {
    responseType: 'blob',
  })) as Blob;
}

export async function executeLeaveRollover(
  input: RolloverExecuteInput,
): Promise<{ success: boolean; executedAt: string; summary: RolloverSummary }> {
  const res = await apiRequest('/leave/rollover/execute', {
    method: 'POST',
    body: input,
  });
  return (
    res as {
      data: { success: boolean; executedAt: string; summary: RolloverSummary };
    }
  ).data;
}

export interface LeavePolicyDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  policyYear: string;
  employeeCategory: 'TEACHING' | 'NON_TEACHING';
  appliesToAllCategories: boolean;
  employmentType: string | null;
  departmentId: number | null;
  department?: { id: number; code: string; name: string } | null;
  leaveTypeId: number | null;
  leaveType?: { id: number; code: string; name: string } | null;
  annualEntitlement: number | null;
  entitlementUnit: string;
  carryForwardAllowed: boolean;
  carryForwardLimit: number | null;
  carryForwardExpiryMonths: number | null;
  lapseAtYearEnd: boolean;
  halfDayAllowed: boolean;
  minimumNoticeDays: number;
  maximumConsecutiveDays: number | null;
  minimumServiceDays: number | null;
  attachmentRequired: boolean;
  attachmentRequiredAfterDays: number | null;
  reasonRequired: boolean;
  attendanceStatus: string;
  affectsTimetable: boolean;
  requiresAcademicCoverage: boolean;
  requiresOperationalCoverage: boolean;
  reservePendingBalance: boolean;
  approvalPolicyKey: string | null;
  approvalStatus: 'DRAFT' | 'AWAITING_APPROVAL' | 'APPROVED';
  policyGroupId: string | null;
  policyGroup?: { id: string; name: string } | null;
  calendarPolicyKey: string | null;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface LeaveBalanceAdjustmentDto {
  id: string;
  employeeId: string;
  employee?: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
  };
  leaveTypeId: number | null;
  policyId: string | null;
  leaveCode: string;
  policyYear: string;
  adjustmentType:
    | 'CREDIT'
    | 'DEBIT'
    | 'OPENING_CORRECTION'
    | 'CARRY_FORWARD_CORRECTION'
    | 'LAPSE';
  days: number;
  reason: string;
  actorUserId: string;
  createdAt: string;
}

export interface OnDutyDutyMappingDto {
  id: string;
  dutyCategory: string;
  targetLeaveCode: string;
  title: string;
  description: string | null;
  active: boolean;
  updatedAt: string;
}

export async function listLeavePolicies(
  query: {
    policyYear?: string;
    employeeCategory?: 'TEACHING' | 'NON_TEACHING';
    active?: boolean;
  } = {},
): Promise<LeavePolicyDto[]> {
  const search = new URLSearchParams();
  if (query.policyYear) search.set('policyYear', query.policyYear);
  if (query.employeeCategory)
    search.set('employeeCategory', query.employeeCategory);
  if (query.active !== undefined) search.set('active', String(query.active));

  const res = await apiRequest(`/leave-policies?${search}`);
  return (res as { data: LeavePolicyDto[] }).data;
}

export async function getApplicableLeavePolicies(
  query: {
    employeeId?: string;
    policyYear?: string;
  } = {},
): Promise<LeavePolicyDto[]> {
  const search = new URLSearchParams();
  if (query.employeeId) search.set('employeeId', query.employeeId);
  if (query.policyYear) search.set('policyYear', query.policyYear);

  const res = await apiRequest(`/leave-policies/applicable?${search}`);
  return (res as { data: LeavePolicyDto[] }).data;
}

export async function saveLeavePolicy(
  id: string | undefined,
  input: Partial<LeavePolicyDto>,
): Promise<LeavePolicyDto> {
  const res = await apiRequest(
    id ? `/leave-policies/${id}` : '/leave-policies',
    {
      method: id ? 'PATCH' : 'POST',
      body: input,
    },
  );
  return (res as { data: LeavePolicyDto }).data;
}

export async function deleteLeavePolicy(id: string): Promise<LeavePolicyDto> {
  const res = await apiRequest(`/leave-policies/${id}`, {
    method: 'DELETE',
  });
  return (res as { data: LeavePolicyDto }).data;
}

export async function listLeaveAdjustments(
  query: {
    employeeId?: string;
    policyYear?: string;
    leaveCode?: string;
  } = {},
): Promise<LeaveBalanceAdjustmentDto[]> {
  const search = new URLSearchParams();
  if (query.employeeId) search.set('employeeId', query.employeeId);
  if (query.policyYear) search.set('policyYear', query.policyYear);
  if (query.leaveCode) search.set('leaveCode', query.leaveCode);

  const res = await apiRequest(`/leave-adjustments?${search}`);
  return (res as { data: LeaveBalanceAdjustmentDto[] }).data;
}

export async function createLeaveAdjustment(input: {
  employeeId: string;
  leaveCode: string;
  policyYear: string;
  adjustmentType:
    | 'CREDIT'
    | 'DEBIT'
    | 'OPENING_CORRECTION'
    | 'CARRY_FORWARD_CORRECTION'
    | 'LAPSE';
  days: number;
  reason: string;
}): Promise<LeaveBalanceAdjustmentDto> {
  const res = await apiRequest('/leave-adjustments', {
    method: 'POST',
    body: input,
  });
  return (res as { data: LeaveBalanceAdjustmentDto }).data;
}

export async function getDutyMappings(): Promise<OnDutyDutyMappingDto[]> {
  const res = await apiRequest('/leave-policies/duty-mappings');
  return (res as { data: OnDutyDutyMappingDto[] }).data;
}

export async function fetchPolicyGroups(category?: string): Promise<
  Array<{
    id: string;
    name: string;
    description: string | null;
    employeeCategory: 'TEACHING' | 'NON_TEACHING';
    active: boolean;
  }>
> {
  const search = category ? `?category=${category}` : '';
  const res = await apiRequest(`/leave-policies/groups${search}`);
  return (
    res as {
      data: Array<{
        id: string;
        name: string;
        description: string | null;
        employeeCategory: 'TEACHING' | 'NON_TEACHING';
        active: boolean;
      }>;
    }
  ).data;
}

export async function updateDutyMapping(input: {
  dutyCategory: string;
  targetLeaveCode: 'ODE' | 'OOD';
  title?: string;
  description?: string;
  active?: boolean;
}): Promise<OnDutyDutyMappingDto> {
  const res = await apiRequest('/leave-policies/duty-mappings', {
    method: 'PATCH',
    body: input,
  });
  return (res as { data: OnDutyDutyMappingDto }).data;
}
