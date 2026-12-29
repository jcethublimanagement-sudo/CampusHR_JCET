import { z } from 'zod';
import { apiRequest } from '@/services/api';

export const EMPLOYMENT_TYPES = {
  PERMANENT: 'Permanent',
  CONTRACT: 'Contract',
  PROBATIONARY: 'Probationary',
  VISITING: 'Visiting',
} as const;
export type EmploymentType = keyof typeof EMPLOYMENT_TYPES;

export const STAFF_CATEGORIES = {
  TEACHING: 'Teaching',
  NON_TEACHING: 'Non-teaching',
} as const;

const employeeSchema = z.object({
  id: z.string(),
  employeeCode: z.string(),
  biometricPin: z.string().nullable().optional(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  employmentType: z.enum(['PERMANENT', 'CONTRACT', 'PROBATIONARY', 'VISITING']),
  joiningDate: z.string(),
  // Left out for people who may not see them, such as an HOD.
  probationEndDate: z.string().nullable().optional(),
  contractEndDate: z.string().nullable().optional(),
  retirementDate: z.string().nullable().optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  /** Their login and personal details were deleted for good. */
  accountDeleted: z.boolean().default(false),
  qualification: z.string().nullable(),
  specialization: z.string().nullable(),
  experienceYears: z.number().nullable(),
  department: z.object({ id: z.number(), code: z.string(), name: z.string() }),
  designation: z.object({
    id: z.number(),
    name: z.string(),
    category: z.enum(['TEACHING', 'NON_TEACHING']),
  }),
  isHod: z.boolean(),
  // Sent back on save, so an out-of-date edit is refused.
  updatedAt: z.string().optional(),
});
export type Employee = z.infer<typeof employeeSchema>;

const listSchema = z.object({
  data: z.array(employeeSchema),
  meta: z.object({
    page: z.number(),
    pageSize: z.number(),
    total: z.number(),
    teaching: z.number(),
    nonTeaching: z.number(),
  }),
});
export type EmployeeList = z.infer<typeof listSchema>;
const oneSchema = z.object({ data: employeeSchema });

export interface EmployeeFilters {
  search?: string;
  departmentId?: number;
  category?: 'TEACHING' | 'NON_TEACHING';
  status: 'ACTIVE' | 'ARCHIVED';
  page: number;
  pageSize: number;
}

export interface EmployeeInput {
  employeeCode: string;
  biometricPin?: string | null;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  departmentId: number;
  designationId: number;
  employmentType: EmploymentType;
  joiningDate: string;
  probationEndDate?: string | null;
  contractEndDate?: string | null;
  retirementDate?: string | null;
  qualification: string | null;
  specialization: string | null;
  experienceYears: number | null;
}

/** Goes with a change of department, designation or employment type. */
export interface PostingInput {
  updatedAt?: string;
  effectiveDate?: string;
  orderRef?: string | null;
  /** Fixes the latest history entry instead of adding one. */
  correction?: boolean;
}

const serviceEventSchema = z.object({
  id: z.number(),
  kind: z.enum(['PAST', 'JOINED', 'OPENING', 'CHANGED', 'LEFT']),
  effectiveDate: z.string(),
  employmentType: employeeSchema.shape.employmentType,
  orderRef: z.string().nullable(),
  // The leaving date set by a completed exit can't be corrected.
  isFromExit: z.boolean(),
  department: employeeSchema.shape.department,
  designation: z.object({ id: z.number(), name: z.string() }),
});
export type ServiceEvent = z.infer<typeof serviceEventSchema>;
const historySchema = z.object({ data: z.array(serviceEventSchema) });

export type ServiceHistoryInput = {
  effectiveDate: string;
  orderRef: string | null;
} & (
  | {
      kind: 'LEFT';
      /** The leaving entry the editor saw, null if there was none. */
      previous: Pick<ServiceEvent, 'effectiveDate' | 'orderRef'> | null;
    }
  | ({ kind: 'PAST' } & Pick<
      EmployeeInput,
      'departmentId' | 'designationId' | 'employmentType'
    >)
);

export async function listEmployees(filters: EmployeeFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return listSchema.parse(await apiRequest(`/employees?${params}`));
}

export async function getEmployee(id: string) {
  return oneSchema.parse(
    await apiRequest(`/employees/${encodeURIComponent(id)}`),
  ).data;
}

export async function updateEmployee(
  id: string,
  input: Partial<EmployeeInput> & PostingInput,
) {
  return oneSchema.parse(
    await apiRequest(`/employees/${id}`, { method: 'PATCH', body: input }),
  ).data;
}

export async function archiveEmployee(id: string) {
  return oneSchema.parse(
    await apiRequest(`/employees/${id}`, { method: 'DELETE' }),
  ).data;
}

/** Deletes the login and personal details of someone who left, for good. */
export async function deleteAccount(id: string) {
  return oneSchema.parse(
    await apiRequest(`/employees/${id}/delete-account`, { method: 'POST' }),
  ).data;
}

/** Oldest first. */
export async function getServiceHistory(id: string) {
  return historySchema.parse(
    await apiRequest(`/employees/${id}/service-history`),
  ).data;
}

export async function addServiceHistory(
  id: string,
  input: ServiceHistoryInput,
) {
  return historySchema.parse(
    await apiRequest(`/employees/${id}/service-history`, {
      method: 'POST',
      body: input,
    }),
  ).data;
}

export async function removeServiceHistory(id: string, eventId: number) {
  return historySchema.parse(
    await apiRequest(`/employees/${id}/service-history/${eventId}`, {
      method: 'DELETE',
    }),
  ).data;
}
