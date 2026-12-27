import { z } from 'zod';
import { newPasswordSchema } from '../auth/auth.schema.js';
import { employeeCreateSchema } from '../employees/employee.schema.js';

const { shape } = employeeCreateSchema;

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
    designationId: shape.designationId,
    password: newPasswordSchema,
  })
  .strict();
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
    designationId: shape.designationId,
    employmentType: shape.employmentType,
    // Left blank, the approval day stands in until the record is edited.
    joiningDate: shape.joiningDate.nullish(),
    biometricPin: shape.biometricPin,
  })
  .strict();
export type ApproveInput = z.infer<typeof approveSchema>;

export const switchSchema = z.object({ open: z.boolean() }).strict();

export const rejectSchema = z
  .object({ reason: z.string().trim().min(3).max(300) })
  .strict();
