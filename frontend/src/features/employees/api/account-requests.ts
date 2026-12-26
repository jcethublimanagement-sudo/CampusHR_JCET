import { z } from 'zod';
import { apiRequest } from '@/services/api';
import type { Employee } from './employees';

const accountRequestSchema = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  phone: z.string(),
  verifiedAt: z.string(),
  department: z.object({ id: z.number(), code: z.string(), name: z.string() }),
  designation: z.object({ id: z.number(), name: z.string() }),
  // The staff record with the same email, if there is one.
  existingEmployee: z
    .object({
      employeeCode: z.string(),
      firstName: z.string(),
      lastName: z.string(),
      status: z.enum(['ACTIVE', 'ARCHIVED']),
      department: z.object({ name: z.string() }),
      designation: z.object({ name: z.string() }),
    })
    .nullable(),
  // Active staff with the same name or phone but another email.
  possibleDuplicates: z.array(
    z.object({
      employeeCode: z.string(),
      firstName: z.string(),
      lastName: z.string(),
      email: z.string(),
    }),
  ),
});
export type AccountRequest = z.infer<typeof accountRequestSchema>;

export interface ApprovalInput {
  firstName: string;
  lastName: string;
  phone: string | null;
  departmentId: number;
  designationId: number;
  employmentType: Employee['employmentType'];
  joiningDate: string;
  biometricPin: string | null;
}

export async function listAccountRequests() {
  return z
    .object({ data: z.array(accountRequestSchema) })
    .parse(await apiRequest('/account-requests')).data;
}

/** `input` is left out for someone already in the staff list. */
export async function approveAccountRequest(id: string, input?: ApprovalInput) {
  return z.object({ data: z.object({ employeeCode: z.string() }) }).parse(
    await apiRequest(`/account-requests/${id}/approve`, {
      method: 'POST',
      body: input ?? {},
    }),
  ).data;
}

export async function rejectAccountRequest(id: string, reason: string) {
  await apiRequest(`/account-requests/${id}/reject`, {
    method: 'POST',
    body: { reason },
  });
}
