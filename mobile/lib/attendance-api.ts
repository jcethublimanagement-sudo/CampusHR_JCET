import { z } from 'zod';
import { ApiError, apiFetch, type AuthUser } from './session';
import { actsAsHod } from './roles';
import { attendanceSchema, homeUnavailable, canReadHome } from './home-api';

/** What staff may ask for. On duty has its own request and approval. */
export const requestableStatuses = [
  'PRESENT',
  'ABSENT',
  'HALF_DAY',
  'ON_LEAVE',
  'LATE',
] as const;
const timestamp = z.iso.datetime({ offset: true });
export const recordSchema = attendanceSchema.extend({
  // Null for a working day without a record: absent, on leave or not punched.
  id: z.uuid().nullable(),
  source: z.enum(['WEB', 'MOBILE', 'BIOMETRIC', 'MANUAL']).nullable(),
  notes: z.string().nullable(),
});
const employeeSummarySchema = z.object({
  id: z.uuid(),
  employeeCode: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  departmentId: z.number().int().optional(),
  department: z
    .object({ id: z.number().int(), code: z.string(), name: z.string() })
    .optional(),
});
export const correctionSchema = z.object({
  id: z.uuid(),
  employeeId: z.uuid(),
  date: timestamp,
  requestedCheckIn: timestamp.nullable(),
  requestedCheckOut: timestamp.nullable(),
  requestedStatus: attendanceSchema.shape.status,
  reason: z.string(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']),
  reviewNote: z.string().nullable().optional(),
  createdAt: timestamp,
  employee: employeeSummarySchema.optional(),
  attendanceId: z.uuid().nullable().optional(),
});
const metaSchema = z.object({
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
  totalPages: z.number().int().positive(),
});
export type AttendanceRecord = z.infer<typeof recordSchema>;
export type Correction = z.infer<typeof correctionSchema>;
/** JCET is on IST (UTC+05:30, no daylight saving); the server keys days the same way. */
const CAMPUS_OFFSET_MS = 330 * 60_000;
/** Today's campus (IST) date, `YYYY-MM-DD`. */
export function attendanceDay(now = new Date()) {
  return new Date(now.getTime() + CAMPUS_OFFSET_MS).toISOString().slice(0, 10);
}
export function monthRange(month: string) {
  z.string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .parse(month);
  const end = new Date(`${month}-01T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  return { startDate: `${month}-01`, endDate: end.toISOString().slice(0, 10) };
}
export function shiftMonth(month: string, offset: number) {
  monthRange(month);
  const date = new Date(`${month}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}
function own(
  user: AuthUser | null,
  token: string | null,
  permission = 'attendance.read',
) {
  const reason = homeUnavailable(user, token, permission);
  if (reason) throw new Error(reason);
  return user!.employeeId!;
}
function checkOwner<T extends { employeeId: string }>(
  record: T,
  employeeId: string,
): T {
  if (record.employeeId !== employeeId)
    throw new Error('Attendance response belongs to another employee.');
  return record;
}
// `workedOut` asks for every status, and for the days nobody recorded. Without
// it the server answers as older installed apps need.
export async function getAttendanceToday(
  user: AuthUser | null,
  token: string | null,
  date = attendanceDay(),
) {
  const employeeId = own(user, token);
  const response = await apiFetch('/attendance/today?workedOut=true');
  const { data } = z
    .object({ data: recordSchema.nullable() })
    .parse(await response.json());
  if (data && data.date.slice(0, 10) !== date)
    throw new Error('Attendance day changed. Refresh the screen.');
  return data ? checkOwner(data, employeeId) : null;
}
export async function getAttendanceHistory(
  user: AuthUser | null,
  token: string | null,
  month: string,
) {
  const employeeId = own(user, token);
  const range = monthRange(month);
  const response = await apiFetch(
    `/attendance?${new URLSearchParams({ ...range, employeeId, page: '1', limit: '50', workedOut: 'true' })}`,
  );
  const result = z
    .object({ data: z.array(recordSchema), meta: metaSchema })
    .parse(await response.json());
  if (result.meta.totalPages > 1 || result.meta.page !== 1)
    throw new Error('The server did not return the full attendance month.');
  for (const record of result.data) {
    checkOwner(record, employeeId);
    if (record.date.slice(0, 7) !== month)
      throw new Error('Attendance record is outside the selected month.');
  }
  return result.data;
}
export async function getAttendanceCorrections(
  user: AuthUser | null,
  token: string | null,
  page = 1,
) {
  const employeeId = own(user, token);
  z.number().int().positive().parse(page);
  const response = await apiFetch(
    `/attendance/corrections?${new URLSearchParams({ employeeId, page: String(page), limit: '10' })}`,
  );
  const result = z
    .object({ data: z.array(correctionSchema), meta: metaSchema })
    .parse(await response.json());
  if (result.meta.page !== page)
    throw new Error('The server returned another request page.');
  result.data.forEach((record) => checkOwner(record, employeeId));
  return result;
}
export async function getAttendancePolicy(
  user: AuthUser | null,
  token: string | null,
) {
  own(user, token);
  const response = await apiFetch('/attendance/settings');
  const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
  return z
    .object({
      data: z.object({
        workDayStart: time,
        workDayEnd: time,
        gracePeriodMinutes: z.number().nonnegative(),
        halfDayHours: z.number().positive(),
        fullDayHours: z.number().positive(),
      }),
    })
    .parse(await response.json()).data;
}
export const correctionInputSchema = z
  .object({
    date: z.iso.date(),
    checkIn: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .or(z.literal('')),
    checkOut: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .or(z.literal('')),
    requestedStatus: z.enum(requestableStatuses),
    reason: z
      .string()
      .trim()
      .min(3, 'Give a reason with at least 3 characters.')
      .max(500, 'Keep the reason within 500 characters.'),
  })
  .superRefine((value, context) => {
    if (value.date > attendanceDay())
      context.addIssue({
        code: 'custom',
        path: ['date'],
        message: 'Choose today or an earlier attendance date.',
      });
    if (value.checkOut && (!value.checkIn || value.checkOut <= value.checkIn))
      context.addIssue({
        code: 'custom',
        path: ['checkOut'],
        message: 'Check-out must be later than check-in.',
      });
    if (
      ['PRESENT', 'LATE', 'HALF_DAY'].includes(value.requestedStatus) &&
      !value.checkIn
    )
      context.addIssue({
        code: 'custom',
        path: ['checkIn'],
        message: 'Enter the requested check-in time.',
      });
  });
export type CorrectionInput = z.infer<typeof correctionInputSchema>;
let writing = false;
async function write(path: string, body: unknown) {
  if (writing)
    throw new ApiError(
      409,
      'WRITE_PENDING',
      'Another attendance action is still pending.',
    );
  writing = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    return await response.json();
  } finally {
    clearTimeout(timeout);
    writing = false;
  }
}
export async function punchAttendance(
  user: AuthUser | null,
  token: string | null,
  action: 'CHECK_IN' | 'CHECK_OUT',
  date = attendanceDay(),
) {
  const employeeId = own(user, token, 'attendance.check_in');
  z.enum(['CHECK_IN', 'CHECK_OUT']).parse(action);
  z.iso.date().parse(date);
  const raw = await write('/attendance/punch?workedOut=true', {
    source: 'MOBILE',
    action,
    date,
  });
  const { data } = z.object({ data: recordSchema }).parse(raw);
  checkOwner(data, employeeId);
  if (
    data.date.slice(0, 10) !== date ||
    !data.checkIn ||
    (action === 'CHECK_OUT' && !data.checkOut)
  )
    throw new Error(
      'The server did not confirm the requested punch. Refresh attendance.',
    );
  return data;
}
export async function requestAttendanceCorrection(
  user: AuthUser | null,
  token: string | null,
  input: CorrectionInput,
) {
  const employeeId = own(user, token, 'attendance_correction.request');
  const value = correctionInputSchema.parse(input);
  const body = {
    date: value.date,
    requestedCheckIn: value.checkIn
      ? new Date(`${value.date}T${value.checkIn}:00+05:30`).toISOString()
      : null,
    requestedCheckOut: value.checkOut
      ? new Date(`${value.date}T${value.checkOut}:00+05:30`).toISOString()
      : null,
    requestedStatus: value.requestedStatus,
    reason: value.reason,
  };
  const raw = await write('/attendance/corrections', body);
  const { data } = z.object({ data: correctionSchema }).parse(raw);
  checkOwner(data, employeeId);
  if (
    data.date.slice(0, 10) !== value.date ||
    data.status !== 'PENDING' ||
    data.requestedCheckIn !== body.requestedCheckIn ||
    data.requestedCheckOut !== body.requestedCheckOut ||
    data.requestedStatus !== body.requestedStatus ||
    data.reason !== body.reason
  )
    throw new Error('The server did not confirm a pending correction request.');
  return data;
}

export async function cancelAttendanceCorrection(
  user: AuthUser | null,
  token: string | null,
  id: string,
) {
  own(user, token, 'attendance_correction.request');
  z.uuid().parse(id);
  const response = await apiFetch(`/attendance/corrections/${id}/cancel`, {
    method: 'POST',
  });
  const raw = await response.json();
  const { data } = z.object({ data: correctionSchema }).parse(raw);
  if (data.status !== 'CANCELLED')
    throw new Error('The server did not confirm cancellation.');
  return data;
}

export async function getDepartmentAttendanceCorrections(
  user: AuthUser | null,
  token: string | null,
  filters: {
    status?: 'PENDING' | 'APPROVED' | 'REJECTED';
    page?: number;
    limit?: number;
  } = {},
) {
  if (!user || !token)
    throw new Error('Sign in to view department corrections.');
  if (
    !canReadHome(user, 'attendance_correction.approve') &&
    !canReadHome(user, 'attendance.read')
  )
    throw new Error(
      'You do not have permission to view attendance corrections.',
    );

  const params = new URLSearchParams();
  if (filters.status) params.set('status', filters.status);
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));

  const queryStr = params.toString() ? `?${params.toString()}` : '';
  const response = await apiFetch(`/attendance/corrections${queryStr}`);
  const result = z
    .object({ data: z.array(correctionSchema), meta: metaSchema })
    .parse(await response.json());
  return result;
}

export async function reviewAttendanceCorrection(
  user: AuthUser | null,
  token: string | null,
  id: string,
  input: { status: 'APPROVED' | 'REJECTED'; reviewNote?: string | null },
) {
  if (!user || !token)
    throw new Error('Sign in to review attendance corrections.');
  if (!canReadHome(user, 'attendance_correction.approve'))
    throw new Error(
      'You do not have permission to review attendance corrections.',
    );
  z.uuid().parse(id);
  z.enum(['APPROVED', 'REJECTED']).parse(input.status);

  const response = await apiFetch(`/attendance/corrections/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const raw = await response.json();
  const { data } = z.object({ data: correctionSchema }).parse(raw);
  if (data.status !== input.status)
    throw new Error('The server did not confirm the review status.');
  return data;
}

export const uncertainWrite = (error: unknown) =>
  !(
    error instanceof ApiError &&
    [400, 401, 403, 404, 409, 422, 429].includes(error.status)
  );
export function recordedDuration(
  record: Pick<AttendanceRecord, 'checkIn' | 'checkOut'>,
) {
  if (!record.checkIn || !record.checkOut) return null;
  const minutes = Math.floor(
    (Date.parse(record.checkOut) - Date.parse(record.checkIn)) / 60_000,
  );
  if (minutes < 0) return null;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

const departmentCorrectionSchema = correctionSchema.extend({
  attendanceId: z.uuid().nullable(),
  reviewedAt: timestamp.nullable(),
  employee: z.object({
    id: z.uuid(),
    firstName: z.string(),
    lastName: z.string(),
    employeeCode: z.string(),
    departmentId: z.number(),
    department: z.object({ name: z.string() }),
  }),
  // Sent by newer servers; older ones leave it out.
  canDecide: z.boolean().optional(),
  // The day as stored now, sent with pending requests by newer servers.
  attendance: attendanceSchema
    .pick({ status: true, checkIn: true, checkOut: true })
    .nullable()
    .optional(),
});

export type DepartmentCorrection = z.infer<typeof departmentCorrectionSchema>;

/** Nobody decides their own request, and the server may rule out others. */
export const canDecideCorrection = (
  correction: DepartmentCorrection,
  user: AuthUser,
) =>
  correction.canDecide !== false && correction.employeeId !== user.employeeId;

const reviewsEveryDepartment = (user: AuthUser) =>
  user.permissions.includes('attendance_correction.approve.all');

export function canReviewDepartmentCorrections(
  user: AuthUser | null,
  token: string | null,
) {
  // HR and the Principal review everyone, with or without a staff record.
  if (
    user &&
    token &&
    !token.startsWith('demo-') &&
    reviewsEveryDepartment(user)
  )
    return true;
  return Boolean(
    user &&
    actsAsHod(user) &&
    user.departmentId !== null &&
    !homeUnavailable(user, token, 'attendance.read') &&
    user.permissions.some((permission) =>
      [
        'attendance_correction.approve.department',
        'attendance_correction.approve.all',
        'attendance_correction.approve',
      ].includes(permission),
    ),
  );
}

function checkDepartmentCorrection(raw: unknown, user: AuthUser) {
  const correction = departmentCorrectionSchema.parse(raw);
  if (
    (!reviewsEveryDepartment(user) &&
      correction.employee.departmentId !== user.departmentId) ||
    correction.employeeId !== correction.employee.id
  )
    throw new Error('Attendance correction is outside your department.');
  return correction;
}

export async function getDepartmentCorrections(
  user: AuthUser,
  token: string,
  status: Correction['status'],
  page = 1,
) {
  if (!canReviewDepartmentCorrections(user, token))
    throw new Error('Attendance review is unavailable for your account.');
  const query = new URLSearchParams({
    status,
    page: String(page),
    limit: '25',
  });
  const response = await apiFetch(`/attendance/corrections?${query}`);
  const { data, meta } = z
    .object({
      data: z.array(z.unknown()),
      meta: metaSchema,
    })
    .parse(await response.json());
  const corrections = data.map((record) =>
    checkDepartmentCorrection(record, user),
  );
  if (
    meta.page !== page ||
    corrections.some((record) => record.status !== status)
  )
    throw new Error('The server returned a different attendance queue.');
  return { data: corrections, meta };
}

export async function decideDepartmentCorrection(
  user: AuthUser,
  token: string,
  correction: DepartmentCorrection,
  status: 'APPROVED' | 'REJECTED',
  reviewNote: string,
) {
  if (!canReviewDepartmentCorrections(user, token))
    throw new Error('Attendance review is unavailable for your account.');
  checkDepartmentCorrection(correction, user);
  if (!canDecideCorrection(correction, user))
    throw new Error('Someone else must decide this request.');
  const response = await apiFetch(`/attendance/corrections/${correction.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, reviewNote: reviewNote.trim() || null }),
  });
  const { data } = z.object({ data: z.unknown() }).parse(await response.json());
  const updated = checkDepartmentCorrection(data, user);
  if (updated.id !== correction.id || updated.status !== status)
    throw new Error('The server did not confirm the attendance decision.');
  return updated;
}

export async function getCorrectionAttendance(
  user: AuthUser,
  token: string,
  correction: DepartmentCorrection,
) {
  if (!canReviewDepartmentCorrections(user, token))
    throw new Error('Attendance review is unavailable for your account.');
  checkDepartmentCorrection(correction, user);
  if (correction.attendance !== undefined) return correction.attendance;
  const date = correction.date.slice(0, 10);
  const query = new URLSearchParams({
    employeeId: correction.employeeId,
    date,
    limit: '1',
    workedOut: 'true',
  });
  const response = await apiFetch(`/attendance?${query}`);
  const { data } = z
    .object({ data: z.array(recordSchema).max(1) })
    .parse(await response.json());
  const current = data[0];
  if (!current) return null;
  if (current.date.slice(0, 10) !== date)
    throw new Error('The server returned attendance for a different date.');
  return checkOwner(current, correction.employeeId);
}
