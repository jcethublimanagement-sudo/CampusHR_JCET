import { z } from 'zod';
import { apiFetch } from './session';

// Mirrors frontend/src/features/employees/api/account-requests.ts.
const accountRequestSchema = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  phone: z.string(),
  /** Came through the HOD link, so it is approved on the website. */
  forHod: z.boolean().default(false),
  verifiedAt: z.string(),
  department: z.object({ id: z.number(), code: z.string(), name: z.string() }),
  designation: z.object({ id: z.number(), name: z.string() }),
  /** The staff record with the same email, if there is one. */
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
  /** Active staff with the same name or phone but another email. */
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

export const EMPLOYMENT_TYPES = [
  { value: 'PERMANENT', label: 'Permanent' },
  { value: 'CONTRACT', label: 'Contract' },
  { value: 'PROBATIONARY', label: 'Probation' },
  { value: 'VISITING', label: 'Visiting' },
] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number]['value'];

export interface ApprovalDetails {
  employmentType: EmploymentType;
  /** Blank means the approval day. */
  joiningDate: string;
  /** Their ID on the eSSL machine. */
  biometricPin: string;
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export async function listAccountRequests() {
  const response = await apiFetch('/account-requests');
  return z
    .object({ data: z.array(accountRequestSchema) })
    .parse(await response.json()).data;
}

/** Someone already in the staff list keeps their record, so nothing is sent. */
export async function approveAccountRequest(
  request: AccountRequest,
  details: ApprovalDetails,
) {
  const response = await apiFetch(
    `/account-requests/${request.id}/approve`,
    json(
      request.existingEmployee
        ? {}
        : {
            firstName: request.firstName,
            lastName: request.lastName,
            phone: request.phone || null,
            departmentId: request.department.id,
            designationId: request.designation.id,
            employmentType: details.employmentType,
            joiningDate: details.joiningDate || null,
            biometricPin: details.biometricPin.trim() || null,
          },
    ),
  );
  return z
    .object({ data: z.object({ employeeCode: z.string() }) })
    .parse(await response.json()).data;
}

export async function rejectAccountRequest(id: string, reason: string) {
  await apiFetch(
    `/account-requests/${id}/reject`,
    json({ reason: reason.trim() }),
  );
}
