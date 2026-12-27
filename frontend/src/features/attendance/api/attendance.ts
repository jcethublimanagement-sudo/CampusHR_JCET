import { z } from 'zod';
import { apiRequest } from '@/services/api';
import {
  listEmployees,
  type Employee,
} from '@/features/employees/api/employees';

export const ATTENDANCE_STATUS_MAP = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  HALF_DAY: 'Half Day',
  ON_LEAVE: 'On Leave',
  LATE: 'Late',
  ON_DUTY: 'On duty',
  NOT_PUNCHED: 'Not punched yet',
} as const;

/** What a list row can show. NOT_PUNCHED is worked out, never stored. */
export type DayStatusKey = keyof typeof ATTENDANCE_STATUS_MAP;
export type AttendanceStatusKey = Exclude<DayStatusKey, 'NOT_PUNCHED'>;

const STORED_STATUSES = [
  'PRESENT',
  'ABSENT',
  'HALF_DAY',
  'ON_LEAVE',
  'LATE',
  'ON_DUTY',
] as const satisfies AttendanceStatusKey[];

export const attendanceRecordSchema = z.object({
  // Null for a working day without a record: absent, on leave or not punched.
  id: z.string().nullable(),
  employeeId: z.string(),
  date: z.string(),
  checkIn: z.string().nullable().optional(),
  checkOut: z.string().nullable().optional(),
  status: z.enum([...STORED_STATUSES, 'NOT_PUNCHED']),
  source: z.enum(['WEB', 'MOBILE', 'BIOMETRIC', 'MANUAL']).nullable(),
  notes: z.string().nullable().optional(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
  employee: z.object({
    id: z.string(),
    employeeCode: z.string(),
    firstName: z.string(),
    lastName: z.string(),
    departmentId: z.number(),
    department: z.object({
      id: z.number(),
      code: z.string(),
      name: z.string(),
    }),
  }),
});

export type AttendanceRecord = z.infer<typeof attendanceRecordSchema>;

export const correctionRecordSchema = z.object({
  id: z.string(),
  attendanceId: z.string().nullable().optional(),
  employeeId: z.string(),
  date: z.string(),
  requestedCheckIn: z.string().nullable().optional(),
  requestedCheckOut: z.string().nullable().optional(),
  requestedStatus: z.enum(STORED_STATUSES),
  reason: z.string(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']),
  reviewedByUserId: z.string().nullable().optional(),
  reviewedAt: z.string().nullable().optional(),
  reviewNote: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Whether the server accepts a decision from the signed-in user. */
  canDecide: z.boolean().optional(),
  employee: z.object({
    id: z.string(),
    employeeCode: z.string(),
    firstName: z.string(),
    lastName: z.string(),
    departmentId: z.number(),
    department: z.object({
      id: z.number(),
      code: z.string(),
      name: z.string(),
    }),
  }),
  reviewedByUser: z
    .object({
      id: z.string(),
      email: z.string(),
      employee: z
        .object({
          firstName: z.string(),
          lastName: z.string(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});

export type AttendanceCorrection = z.infer<typeof correctionRecordSchema>;

export interface PunchInput {
  action?: 'CHECK_IN' | 'CHECK_OUT';
  /** The day the button was shown for, `YYYY-MM-DD`. */
  date?: string;
  source?: 'WEB' | 'MOBILE' | 'BIOMETRIC' | 'MANUAL';
  notes?: string;
}

export interface ManualRecordInput {
  employeeId: string;
  date: string;
  checkIn?: string | null;
  checkOut?: string | null;
  status: AttendanceStatusKey;
  notes?: string | null;
}

export interface CorrectionRequestInput {
  date: string;
  requestedCheckIn?: string | null;
  requestedCheckOut?: string | null;
  requestedStatus?: AttendanceStatusKey;
  reason: string;
}

export interface ReviewCorrectionInput {
  status: 'APPROVED' | 'REJECTED';
  reviewNote?: string | null;
}

export interface ListAttendanceFilters {
  date?: string;
  startDate?: string;
  endDate?: string;
  departmentId?: number;
  employeeId?: string;
  status?: DayStatusKey;
  page?: number;
  limit?: number;
}

export interface AttendanceSettings {
  workDayStart: string;
  workDayEnd: string;
  gracePeriodMinutes: number;
  halfDayHours: number;
  fullDayHours: number;
  /** The first day attendance is counted, `YYYY-MM-DD`; null until HR sets it. */
  attendanceStartDate: string | null;
}

const oneAttendance = z.object({ data: attendanceRecordSchema.nullable() });
const oneCorrection = z.object({ data: correctionRecordSchema });
const listAttendanceResponse = z.object({
  data: z.array(attendanceRecordSchema),
  meta: z.object({
    total: z.number(),
    page: z.number(),
    limit: z.number(),
    totalPages: z.number(),
  }),
});
const listCorrectionResponse = z.object({
  data: z.array(correctionRecordSchema),
  meta: z.object({
    total: z.number(),
    page: z.number(),
    limit: z.number(),
    totalPages: z.number(),
  }),
});

// `workedOut` asks for every status, and for the days nobody recorded. Without
// it the server answers as older installed apps need.
export async function punchAttendance(input: PunchInput = {}) {
  const res = await apiRequest('/attendance/punch?workedOut=true', {
    method: 'POST',
    body: input,
  });
  return oneAttendance.parse(res).data;
}

export async function getTodayAttendance(): Promise<AttendanceRecord | null> {
  const res = await apiRequest('/attendance/today?workedOut=true');
  return oneAttendance.parse(res).data;
}

export async function listAttendance(filters: ListAttendanceFilters = {}) {
  const params = new URLSearchParams({ workedOut: 'true' });
  if (filters.date) params.set('date', filters.date);
  if (filters.startDate) params.set('startDate', filters.startDate);
  if (filters.endDate) params.set('endDate', filters.endDate);
  if (filters.departmentId)
    params.set('departmentId', String(filters.departmentId));
  if (filters.employeeId) params.set('employeeId', filters.employeeId);
  if (filters.status) params.set('status', filters.status);
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));

  const res = await apiRequest(`/attendance?${params}`);
  return listAttendanceResponse.parse(res);
}

export async function recordManualAttendance(input: ManualRecordInput) {
  const res = await apiRequest('/attendance/record', {
    method: 'POST',
    body: input,
  });
  return oneAttendance.parse(res).data;
}

export async function requestAttendanceCorrection(
  input: CorrectionRequestInput,
) {
  const res = await apiRequest('/attendance/corrections', {
    method: 'POST',
    body: input,
  });
  return oneCorrection.parse(res).data;
}

export async function listAttendanceCorrections(
  filters: {
    employeeId?: string;
    status?: string;
    page?: number;
    limit?: number;
  } = {},
) {
  const params = new URLSearchParams();
  if (filters.employeeId) params.set('employeeId', filters.employeeId);
  if (filters.status) params.set('status', filters.status);
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));

  const url = `/attendance/corrections${params.toString() ? `?${params.toString()}` : ''}`;
  const res = await apiRequest(url);
  return listCorrectionResponse.parse(res);
}

export async function reviewAttendanceCorrection(
  id: string,
  input: ReviewCorrectionInput,
) {
  const res = await apiRequest(`/attendance/corrections/${id}`, {
    method: 'PATCH',
    body: input,
  });
  return oneCorrection.parse(res).data;
}

export async function cancelAttendanceCorrection(id: string) {
  const res = await apiRequest(`/attendance/corrections/${id}/cancel`, {
    method: 'POST',
  });
  return oneCorrection.parse(res).data;
}

export async function getAttendanceSettings(): Promise<AttendanceSettings> {
  const res = await apiRequest('/attendance/settings');
  return (res as { data: AttendanceSettings }).data;
}

export async function updateAttendanceSettings(
  input: AttendanceSettings,
): Promise<AttendanceSettings> {
  const res = await apiRequest('/attendance/settings', {
    method: 'PUT',
    body: input,
  });
  return (res as { data: AttendanceSettings }).data;
}

export interface BiometricImportPayload {
  deviceId?: string;
  rows: Array<{
    employeeCode: string;
    date: string;
    checkIn?: string | null;
    checkOut?: string | null;
    status?: AttendanceStatusKey;
    notes?: string | null;
  }>;
}

export interface BiometricImportResult {
  importedCount: number;
  unmatchedCount: number;
  unmatchedCodes: string[];
  recordsCreatedOrUpdated: number;
  /** Days left alone: on duty, on leave, entered by hand, or nothing to add. */
  skippedCount: number;
  /** Rows dated in the future or before the attendance start date. */
  outsideDatesCount: number;
  /** Rows of the signed-in person, who cannot import their own. */
  ownCount: number;
  /** Rows whose times cannot be right. */
  rejectedRows?: { employeeCode: string; date: string; problem: string }[];
}

export interface BiometricDevice {
  serialNumber: string;
  lastContactAt: string | null;
}

export interface BiometricStatsResult {
  todayBiometricCount: number;
  totalAttendanceToday: number;
  recentPunches: AttendanceRecord[];
  lastSyncTime: string | null;
}

export async function importBiometricRows(
  payload: BiometricImportPayload,
): Promise<BiometricImportResult> {
  const res = await apiRequest('/attendance/biometric/import', {
    method: 'POST',
    body: payload,
  });
  return (res as { data: BiometricImportResult }).data;
}

export async function getBiometricStats(): Promise<BiometricStatsResult> {
  const res = await apiRequest('/attendance/biometric/stats');
  return (res as { data: BiometricStatsResult }).data;
}

export async function getBiometricDevices(): Promise<BiometricDevice[]> {
  const res = await apiRequest('/attendance/biometric/devices');
  return (res as { data: BiometricDevice[] }).data;
}

const STAFF_PAGE_SIZE = 100;

/** Active staff whose record has no machine ID, by name. */
export async function getStaffWithoutMachineId(): Promise<Employee[]> {
  const staff: Employee[] = [];
  for (let page = 1; ; page++) {
    const { data, meta } = await listEmployees({
      status: 'ACTIVE',
      page,
      pageSize: STAFF_PAGE_SIZE,
    });
    staff.push(...data);
    if (data.length === 0 || page * STAFF_PAGE_SIZE >= meta.total) break;
  }
  return staff.filter(({ biometricPin }) => !biometricPin?.trim());
}
