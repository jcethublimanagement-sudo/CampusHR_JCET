import { z } from 'zod';
import { apiRequest } from '@/services/api';
import type { Employee } from './employees';

const accountRequestSchema = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  phone: z.string(),
  // Came through the HOD link.
  forHod: z.boolean(),
  verifiedAt: z.string(),
  department: z.object({ id: z.number(), code: z.string(), name: z.string() }),
  // Id 0 when they were not asked, as on the HOD form.
  designation: z.object({ id: z.number(), name: z.string() }),
  // The staff record with the same email, if there is one.
  existingEmployee: z
    .object({
      employeeCode: z.string(),
      firstName: z.string(),
      lastName: z.string(),
      status: z.enum(['ACTIVE', 'ARCHIVED']),
      department: z.object({ id: z.number(), name: z.string() }),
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
  joiningDate: string | null;
  biometricPin: string | null;
}

/** Sent only for a request from the HOD link. */
export interface HodDecision {
  asHod: boolean;
  /** The department shown to the approver. */
  hodDepartmentId: number;
  /** The head shown to the approver, whom this person replaces. */
  replacesHodId: string | null;
}

export async function listAccountRequests() {
  return z
    .object({ data: z.array(accountRequestSchema) })
    .parse(await apiRequest('/account-requests')).data;
}

// `available` is false when the server has no way to email codes.
const signupSwitchSchema = z.object({
  data: z.object({ open: z.boolean(), available: z.boolean() }),
});

export async function readSignupSwitch() {
  return signupSwitchSchema.parse(await apiRequest('/account-requests/signup'))
    .data;
}

export async function setSignupSwitch(open: boolean) {
  return signupSwitchSchema.parse(
    await apiRequest('/account-requests/signup', {
      method: 'PUT',
      body: { open },
    }),
  ).data;
}

const hodLinkSchema = z.object({ token: z.string(), expiresAt: z.string() });

/** The link HODs can use now, or null. */
export async function readHodLink() {
  return z
    .object({ data: hodLinkSchema.nullable() })
    .parse(await apiRequest('/account-requests/hod-link')).data;
}

export async function createHodLink() {
  return z
    .object({ data: hodLinkSchema })
    .parse(await apiRequest('/account-requests/hod-link', { method: 'POST' }))
    .data;
}

export async function turnOffHodLink() {
  await apiRequest('/account-requests/hod-link', { method: 'DELETE' });
}

/** `input` is left out for someone already in the staff list. */
export async function approveAccountRequest(
  id: string,
  input?: ApprovalInput,
  hod?: HodDecision,
) {
  return z.object({ data: z.object({ employeeCode: z.string() }) }).parse(
    await apiRequest(`/account-requests/${id}/approve`, {
      method: 'POST',
      body: { ...input, ...hod },
    }),
  ).data;
}

export async function rejectAccountRequest(id: string, reason: string) {
  await apiRequest(`/account-requests/${id}/reject`, {
    method: 'POST',
    body: { reason },
  });
}
