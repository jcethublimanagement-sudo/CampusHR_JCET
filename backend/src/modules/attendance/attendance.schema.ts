import { z } from 'zod';
import { campusDay } from '../../common/campus-time.js';
import {
  MAX_REPORT_RANGE_DAYS,
  reportRangeDays,
} from '../reports/reports.schema.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const punchSchema = z.object({
  action: z.enum(['CHECK_IN', 'CHECK_OUT']).optional(),
  date: z.iso.date().optional(),
  // MANUAL and BIOMETRIC are set by the server only: HR entry and machines.
  source: z.enum(['WEB', 'MOBILE']).default('WEB'),
  notes: z.string().max(250).optional(),
});

export const manualRecordSchema = z.object({
  employeeId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  checkIn: z.string().datetime().optional().nullable(),
  checkOut: z.string().datetime().optional().nullable(),
  status: z
    .enum(['PRESENT', 'ABSENT', 'HALF_DAY', 'ON_LEAVE', 'LATE', 'ON_DUTY'])
    .default('PRESENT'),
  notes: z.string().max(250).optional().nullable(),
});

/** The mobile app shows the same rule and words. */
export const CHECK_OUT_ORDER = 'Check-out must be later than check-in.';
export const endsBeforeItStarts = (
  checkIn?: string | Date | null,
  checkOut?: string | Date | null,
) => !!checkIn && !!checkOut && new Date(checkOut) <= new Date(checkIn);

export const correctionRequestSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
    requestedCheckIn: z.string().datetime().optional().nullable(),
    requestedCheckOut: z.string().datetime().optional().nullable(),
    requestedStatus: z
      .enum(['PRESENT', 'ABSENT', 'HALF_DAY', 'ON_LEAVE', 'LATE'])
      .default('PRESENT'),
    reason: z.string().min(3, 'Reason must be at least 3 characters').max(500),
  })
  .refine(
    (request) =>
      !endsBeforeItStarts(request.requestedCheckIn, request.requestedCheckOut),
    { path: ['requestedCheckOut'], message: CHECK_OUT_ORDER },
  );

export const reviewCorrectionSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  reviewNote: z.string().max(500).optional().nullable(),
});

export const listAttendanceQuerySchema = z
  .object({
    date: z.iso.date().optional(),
    startDate: z.iso.date().optional(),
    endDate: z.iso.date().optional(),
    departmentId: z.coerce.number().int().positive().optional(),
    employeeId: z.string().uuid().optional(),
    status: z
      .enum([
        'PRESENT',
        'ABSENT',
        'HALF_DAY',
        'ON_LEAVE',
        'LATE',
        'ON_DUTY',
        'NOT_PUNCHED',
      ])
      .optional(),
    // Sent by clients that can show every status, and days without a record.
    workedOut: z
      .stringbool({ truthy: ['true'], falsy: ['false'] })
      .default(false),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine(
    ({ startDate, endDate }) =>
      !startDate ||
      !endDate ||
      reportRangeDays(startDate, endDate) <= MAX_REPORT_RANGE_DAYS,
    {
      path: ['endDate'],
      message: `Date range cannot exceed ${MAX_REPORT_RANGE_DAYS} days.`,
    },
  );

// Scans before the start date are not kept, so a mistyped year loses them all.
const MAX_DAYS_TO_START = 60;

export const attendanceSettingsSchema = z
  .object({
    workDayStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    workDayEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    gracePeriodMinutes: z.coerce.number().int().min(0).max(120),
    halfDayHours: z.coerce.number().min(1).max(12),
    fullDayHours: z.coerce.number().min(2).max(16),
    // Left out, the saved date stays; null clears it.
    attendanceStartDate: z.iso
      .date()
      .refine(
        (date) =>
          campusDay(date).getTime() - campusDay().getTime() <=
          MAX_DAYS_TO_START * DAY_MS,
        `Choose a date within the next ${MAX_DAYS_TO_START} days.`,
      )
      .nullable()
      .optional(),
  })
  .refine((value) => value.workDayStart < value.workDayEnd, {
    path: ['workDayEnd'],
    message: 'The end time must be after the start time.',
  })
  .refine((value) => value.halfDayHours <= value.fullDayHours, {
    path: ['halfDayHours'],
    message: 'Half-day hours cannot be more than full-day hours.',
  });

export type PunchInput = z.infer<typeof punchSchema>;
export type ManualRecordInput = z.infer<typeof manualRecordSchema>;
export type CorrectionRequestInput = z.infer<typeof correctionRequestSchema>;
export type ReviewCorrectionInput = z.infer<typeof reviewCorrectionSchema>;
export type ListAttendanceQuery = z.infer<typeof listAttendanceQuerySchema>;
export type AttendanceSettingsInput = z.infer<typeof attendanceSettingsSchema>;

export const listCorrectionsQuerySchema = z.object({
  employeeId: z.uuid().optional(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const biometricPunchItemSchema = z.object({
  employeeCode: z.string().min(1, 'Employee code is required'),
  timestamp: z.string().min(1, 'Timestamp is required'),
  punchType: z.enum(['IN', 'OUT', 'AUTO']).default('AUTO'),
  deviceId: z.string().optional(),
  verificationType: z
    .enum(['FINGERPRINT', 'FACE', 'RFID', 'MANUAL'])
    .optional(),
});

export const biometricSyncPayloadSchema = z.object({
  deviceId: z.string().optional().default('TERMINAL_MAIN_GATE'),
  location: z.string().optional(),
  punches: z
    .array(biometricPunchItemSchema)
    .min(1, 'At least one punch is required')
    .max(5000),
});

// The offset is required: without one the server would guess the time zone.
const importTime = z.iso
  .datetime({
    offset: true,
    message: 'Write times like 2026-11-04T09:00:00+05:30',
  })
  .nullish();

export const biometricImportPayloadSchema = z.object({
  deviceId: z.string().optional().default('CSV_IMPORT'),
  rows: z
    .array(
      z.object({
        employeeCode: z.string().min(1),
        date: z.iso.date('Date must be YYYY-MM-DD'),
        checkIn: importTime,
        checkOut: importTime,
        status: z
          .enum([
            'PRESENT',
            'ABSENT',
            'HALF_DAY',
            'ON_LEAVE',
            'LATE',
            'ON_DUTY',
          ])
          .optional(),
        notes: z.string().max(250).optional().nullable(),
      }),
    )
    .min(1)
    .max(5000),
});

export type BiometricPunchItem = z.infer<typeof biometricPunchItemSchema>;
export type BiometricSyncPayload = z.infer<typeof biometricSyncPayloadSchema>;
export type BiometricImportPayload = z.infer<
  typeof biometricImportPayloadSchema
>;
