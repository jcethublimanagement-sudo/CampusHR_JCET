import { z } from 'zod';

export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .optional();

export const employeeCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{1,30}$/, 'Use letters, digits and hyphens.');

export const experienceYearsSchema = z
  .number()
  .int('Enter whole years, 0–60.')
  .min(0, 'Enter whole years, 0–60.')
  .max(60, 'Enter whole years, 0–60.');

export const requiredPhoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number.');

export const phoneSchema = requiredPhoneSchema
  .or(z.literal('').transform(() => null))
  .nullable()
  .optional();

export const optionalDate = z.iso.date().nullable().optional();

const biometricPinSchema = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9_-]{1,32}$/,
    'Use letters, digits, underscores, or hyphens.',
  )
  .or(z.literal('').transform(() => null))
  .nullable()
  .optional();

// The dates HR is reminded about (staff-reminders.ts).
export const staffDatesShape = {
  probationEndDate: optionalDate,
  contractEndDate: optionalDate,
  retirementDate: optionalDate,
};
type StaffDates = z.infer<z.ZodObject<typeof staffDatesShape>>;

/** What is wrong with the dates, or undefined if nothing is. */
export function staffDatesError(
  joiningDate: string,
  { probationEndDate, contractEndDate, retirementDate }: StaffDates,
) {
  const early = Object.entries({
    'probation end date': probationEndDate,
    'contract end date': contractEndDate,
    'retirement date': retirementDate,
  }).find(([, date]) => date && date < joiningDate);
  return early && `The ${early[0]} can’t be before the joining date.`;
}

/** The dates that were sent, as stored; null clears one. */
export const toStaffDateColumns = (dates: StaffDates) =>
  Object.fromEntries(
    (Object.keys(staffDatesShape) as Array<keyof StaffDates>)
      .filter((key) => dates[key] !== undefined)
      .map((key) => [
        key,
        dates[key] ? new Date(`${dates[key]}T00:00:00Z`) : null,
      ]),
  ) as Partial<Record<keyof StaffDates, Date | null>>;

export const employeeCreateSchema = z.object({
  employeeCode: employeeCodeSchema,
  biometricPin: biometricPinSchema,
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z
    .email()
    .max(254)
    .transform((email) => email.toLowerCase()),
  phone: phoneSchema,
  departmentId: z.number().int().positive(),
  designationId: z.number().int().positive(),
  employmentType: z.enum(['PERMANENT', 'CONTRACT', 'PROBATIONARY', 'VISITING']),
  joiningDate: z.iso.date(),
  ...staffDatesShape,
  qualification: optionalText(200),
  specialization: optionalText(200),
  experienceYears: experienceYearsSchema.nullable().optional(),
});
export type EmployeeCreateInput = z.infer<typeof employeeCreateSchema>;

// The updatedAt the editor was looking at, so a stale save can be refused.
const updatedAtSchema = z.iso.datetime().optional();

export const employeeUpdateSchema = employeeCreateSchema
  .partial()
  .extend({
    updatedAt: updatedAtSchema,
    // About a change of department, designation or employment type.
    effectiveDate: z.iso.date().optional(),
    orderRef: optionalText(100),
    correction: z.boolean().optional(),
  })
  .strict();
export type EmployeeUpdateInput = z.infer<typeof employeeUpdateSchema>;

// Own-scope updates: contact details only (product/USER_ROLES.md, note 1).
export const ownUpdateSchema = z
  .object({ phone: phoneSchema, updatedAt: updatedAtSchema })
  .strict();

const pastPostSchema = z
  .object({
    kind: z.literal('PAST'),
    effectiveDate: z.iso.date(),
    departmentId: employeeCreateSchema.shape.departmentId,
    designationId: employeeCreateSchema.shape.designationId,
    employmentType: employeeCreateSchema.shape.employmentType,
    orderRef: optionalText(100),
  })
  .strict();
export type PastPostInput = z.infer<typeof pastPostSchema>;

export const serviceHistorySchema = z.discriminatedUnion('kind', [
  pastPostSchema,
  z
    .object({
      kind: z.literal('LEFT'),
      effectiveDate: z.iso.date(),
      orderRef: optionalText(100),
      // The leaving entry the editor was looking at, null if there was none,
      // so a stale save can be refused.
      previous: z
        .object({
          effectiveDate: z.iso.date(),
          orderRef: z.string().nullable(),
        })
        .strict()
        .nullable()
        .optional(),
    })
    .strict(),
]);
export type ServiceHistoryInput = z.infer<typeof serviceHistorySchema>;

export const employeeListSchema = z.object({
  search: z.string().trim().max(100).optional(),
  departmentId: z.coerce.number().int().positive().optional(),
  category: z.enum(['TEACHING', 'NON_TEACHING']).optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED']).default('ACTIVE'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type EmployeeListQuery = z.infer<typeof employeeListSchema>;
