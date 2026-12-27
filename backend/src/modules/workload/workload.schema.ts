import { z } from 'zod';

export const workloadListSchema = z.object({
  departmentId: z.coerce.number().int().positive().optional(),
});
export type WorkloadListQuery = z.infer<typeof workloadListSchema>;

// A week has at most 6 days × 12 periods.
const HOURS = 'Weekly hours must be a whole number from 0 to 72.';
export const weeklyHoursSchema = z
  .number()
  .int(HOURS)
  .min(0, HOURS)
  .max(72, HOURS);

export const thresholdInputSchema = z
  .object({ minHours: weeklyHoursSchema, maxHours: weeklyHoursSchema })
  .strict()
  .refine((band) => band.minHours <= band.maxHours, {
    message: 'The minimum cannot be above the maximum.',
    path: ['minHours'],
  });
export type ThresholdInput = z.infer<typeof thresholdInputSchema>;
