import { z } from 'zod';
import { newPasswordSchema } from '../auth/auth.schema.js';
import { employeeCreateSchema } from '../employees/employee.schema.js';

const { shape } = employeeCreateSchema;

const hodToken = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'This link is not complete.');
export const hodLinkSchema = z.object({ token: hodToken }).strict();

export const signupSchema = z
  .object({
    firstName: shape.firstName,
    lastName: shape.lastName,
    email: shape.email,
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number.'),
    departmentId: shape.departmentId,
    // Asked for on the ordinary page only.
    designationId: shape.designationId.optional(),
    password: newPasswordSchema,
    // From the HOD link. Left out on the ordinary page.
    hodToken: hodToken.optional(),
  })
  .strict()
  .refine((input) => input.hodToken || input.designationId !== undefined, {
    path: ['designationId'],
    message: 'Choose your designation.',
  });
export type SignupInput = z.infer<typeof signupSchema>;

export const verifySchema = z
  .object({
    requestId: z.uuid(),
    code: z.string().regex(/^\d{6}$/, 'Enter the six-digit code.'),
  })
  .strict();

// What the Super Admin checked and completed. Not used when the person is
// already in the staff list: their record stays as it is.
export const approveSchema = z
  .object({
    firstName: shape.firstName,
    lastName: shape.lastName,
    phone: shape.phone,
    departmentId: shape.departmentId,
    // The list gives id 0 when none was chosen, which app 1.1.3 sends back.
    designationId: z
      .number()
      .int()
      .positive('Choose the designation in Account requests on the website.'),
    employmentType: shape.employmentType,
    // Left blank, the approval day stands in until the record is edited.
    joiningDate: shape.joiningDate.nullish(),
    biometricPin: shape.biometricPin,
  })
  .strict();
export type ApproveInput = z.infer<typeof approveSchema>;

// How to approve a request that came through the HOD link.
export const hodDecisionSchema = z
  .object({
    asHod: z.boolean().optional(),
    // The department and head the approver saw.
    hodDepartmentId: shape.departmentId.optional(),
    replacesHodId: z.uuid().nullish(),
  })
  .strict();
export type HodDecision = z.infer<typeof hodDecisionSchema>;

export const switchSchema = z.object({ open: z.boolean() }).strict();

export const rejectSchema = z
  .object({ reason: z.string().trim().min(3).max(300) })
  .strict();
