import { z } from 'zod';
import { apiRequest } from '@/services/api';

const optionsSchema = z.object({
  enabled: z.boolean(),
  departments: z.array(z.object({ id: z.number(), name: z.string() })),
  designations: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      category: z.enum(['TEACHING', 'NON_TEACHING']),
    }),
  ),
});

export interface SignupInput {
  collegeCode: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  departmentId: number;
  designationId: number;
  password: string;
}

export async function signupOptions() {
  return z
    .object({ data: optionsSchema })
    .parse(await apiRequest('/auth/signup/options')).data;
}

/** Saves the details and emails a six-digit code. */
export async function requestSignup(input: SignupInput) {
  return z
    .object({
      data: z.object({ requestId: z.string(), resendAfter: z.number() }),
    })
    .parse(
      await apiRequest('/auth/signup/request', { method: 'POST', body: input }),
    ).data;
}

export async function verifySignup(input: { requestId: string; code: string }) {
  await apiRequest('/auth/signup/verify', { method: 'POST', body: input });
}
