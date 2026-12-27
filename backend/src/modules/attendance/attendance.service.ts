import { HttpError } from '../../common/http-error.js';
import type { CorrectionStatus } from '../../generated/prisma/enums.js';
import type { Access } from '../auth/auth.service.js';
import type { Scope } from '../auth/permissions.js';
import { hasHodReviewer } from '../departments/acting-hod.js';
import type { Notifier } from '../notifications/notifications.service.js';
import {
  dayKey,
  type AttendanceDay,
  type AttendanceRecord,
  type AttendanceRepository,
  type AttendanceSettingsData,
  type CorrectionRecord,
  type MachineDay,
  type StoredDay,
} from './attendance.repository.js';
import { CHECK_OUT_ORDER, endsBeforeItStarts } from './attendance.schema.js';
import type {
  AttendanceSettingsInput,
  BiometricImportPayload,
  BiometricSyncPayload,
  CorrectionRequestInput,
  ListAttendanceQuery,
  ManualRecordInput,
  PunchInput,
  ReviewCorrectionInput,
} from './attendance.schema.js';
import { campusDay, campusTime } from '../../common/campus-time.js';
import type { FirstHalfLeaveLookup } from './first-half-leave.js';

export interface AttendanceListResult {
  data: AttendanceDay[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface CorrectionListResult {
  /** `canDecide`: whether the caller may approve or reject it now. */
  data: (CorrectionRecord & { canDecide: boolean })[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface BiometricSyncResult {
  syncedCount: number;
  unmatchedCount: number;
  unmatchedCodes: string[];
  recordsCreatedOrUpdated: number;
  /** Days left alone: on duty, on leave or entered by hand. */
  skippedCount: number;
  /** Scans dated in the future or before the attendance start date. */
  outsideDatesCount: number;
  /** Scans of the signed-in person, who cannot record their own. */
  ownCount: number;
  datesAffected: string[];
  deviceId: string;
}

export interface BiometricImportResult {
  importedCount: number;
  unmatchedCount: number;
  unmatchedCodes: string[];
  recordsCreatedOrUpdated: number;
  /**
   * Days left alone: on duty, on leave or entered by hand, or punched already
   * with nothing to add from the file.
   */
  skippedCount: number;
  /** Rows dated in the future or before the attendance start date. */
  outsideDatesCount: number;
  /** Rows with impossible times, left out. */
  rejectedRows: { employeeCode: string; date: string; problem: string }[];
  /** Rows of the signed-in person, who cannot import their own. */
  ownCount: number;
}

export interface BiometricDevice {
  serialNumber: string;
  lastContactAt: Date | null;
}

export interface BiometricStatsResult {
  todayBiometricCount: number;
  totalAttendanceToday: number;
  recentPunches: AttendanceRecord[];
  lastSyncTime: string | null;
}

export interface AttendanceService {
  punch(access: Access, input: PunchInput): Promise<AttendanceRecord>;
  today(access: Access): Promise<AttendanceRecord | null>;
  list(
    access: Access,
    query: ListAttendanceQuery,
  ): Promise<AttendanceListResult>;
  manualRecord(
    access: Access,
    input: ManualRecordInput,
    ip?: string,
  ): Promise<AttendanceRecord>;
  requestCorrection(
    access: Access,
    input: CorrectionRequestInput,
  ): Promise<CorrectionRecord>;
  listCorrections(
    access: Access,
    query: {
      employeeId?: string;
      status?: CorrectionStatus;
      page?: number;
      limit?: number;
    },
    /** How far the caller may decide corrections; left out when they may not. */
    decides?: Scope,
  ): Promise<CorrectionListResult>;
  reviewCorrection(
    access: Access,
    id: string,
    input: ReviewCorrectionInput,
    ip?: string,
  ): Promise<CorrectionRecord>;
  cancelCorrection(access: Access, id: string): Promise<CorrectionRecord>;
  getSettings(): Promise<AttendanceSettingsData>;
  updateSettings(
    access: Access,
    input: AttendanceSettingsInput,
    ip?: string,
  ): Promise<AttendanceSettingsData>;
  syncBiometricPunches(
    payload: BiometricSyncPayload,
    machineDeviceId?: string,
    /** The person sending the punches, when it is not a machine. */
    sender?: { access: Access; ip?: string },
  ): Promise<BiometricSyncResult>;
  importBiometricRows(
    access: Access,
    payload: BiometricImportPayload,
    ip?: string,
  ): Promise<BiometricImportResult>;
  getBiometricStats(): Promise<BiometricStatsResult>;
  getBiometricDevices(allowedSerials: string[]): Promise<BiometricDevice[]>;
}

const startOfDate = campusDay;

const HOUR_MS = 60 * 60_000;
// People often scan twice on arrival; a second scan this soon is not leaving.
const REPEAT_SCAN_MS = 5 * 60_000;
// The first half of the day ends at lunch, as in substitution.rules.ts.
const AFTERNOON_FROM = '13:00';

const isOfficialDay = (status?: string) =>
  status === 'ON_DUTY' || status === 'ON_LEAVE';

/** Whether a machine or an imported file may change this stored day. */
const machineMayWrite = (day?: StoredDay) =>
  !day || (day.source !== 'MANUAL' && !isOfficialDay(day.status));

/** Whether attendance can be recorded for this day from a scan or request. */
const isCountedDay = (
  date: Date,
  { attendanceStartDate: start }: AttendanceSettingsData,
) => date <= campusDay() && (!start || date >= campusDay(start));

const punchTimes = (day?: StoredDay) =>
  [day?.checkIn, day?.checkOut].flatMap((time) => time ?? []);

/** First scan in, last scan out, whatever order they arrive in. */
function firstAndLast(times: Date[]) {
  const all = times.map((time) => time.getTime());
  const first = Math.min(...all);
  const last = Math.max(...all);
  return {
    checkIn: new Date(first),
    checkOut: last - first >= REPEAT_SCAN_MS ? new Date(last) : null,
  };
}

const sameTimes = (
  a: Pick<StoredDay, 'checkIn' | 'checkOut'> | undefined,
  b: Pick<StoredDay, 'checkIn' | 'checkOut'>,
) =>
  a?.checkIn?.getTime() === b.checkIn?.getTime() &&
  a?.checkOut?.getTime() === b.checkOut?.getTime();

function statusFor(
  date: Date,
  checkIn: Date,
  checkOut: Date | null,
  settings: AttendanceSettingsData,
  /** Approved leave in the first half: work starts in the afternoon. */
  onFirstHalfLeave: boolean,
) {
  if (
    checkOut &&
    checkOut.getTime() - checkIn.getTime() < settings.halfDayHours * HOUR_MS
  )
    return 'HALF_DAY';
  const start =
    onFirstHalfLeave && settings.workDayStart < AFTERNOON_FROM
      ? AFTERNOON_FROM
      : settings.workDayStart;
  return checkIn > campusTime(date, start, settings.gracePeriodMinutes)
    ? 'LATE'
    : 'PRESENT';
}

/** What makes a day's times impossible, or null. Used for HR entry and files. */
function timeProblem(date: Date, checkIn: Date | null, checkOut: Date | null) {
  if (date > startOfDate()) return 'The date is in the future.';
  const times = [checkIn, checkOut].filter((time) => time !== null);
  if (times.some((time) => startOfDate(time).getTime() !== date.getTime()))
    return 'Check-in and check-out must be on the same date as the record.';
  if (times.some((time) => time > new Date()))
    return 'A check-in or check-out time has not happened yet.';
  if (checkIn && checkOut && checkOut < checkIn)
    return 'Check-out is before check-in.';
  return null;
}

export function createAttendanceService(
  repo: AttendanceRepository,
  notifier?: Notifier,
  findFirstHalfLeave: FirstHalfLeaveLookup = async () => new Set(),
): AttendanceService {
  /** Active employees for the codes, by upper-case code. */
  async function employeesByCode(codes: string[]) {
    const employees = await repo.findEmployeesByCodes([...new Set(codes)]);
    return new Map(
      employees.map((employee) => [
        employee.employeeCode.toUpperCase(),
        employee,
      ]),
    );
  }

  /**
   * An Acting HOD reads only their own attendance, except the day of a
   * correction that waits for them.
   */
  async function isDayUnderReview(
    { scope, actingHod, departmentId }: Access,
    { employeeId, date }: ListAttendanceQuery,
  ) {
    if (scope !== 'own' || !actingHod || !departmentId || !employeeId || !date)
      return false;
    const waiting = await repo.findPendingCorrection(
      employeeId,
      startOfDate(date),
    );
    return (
      waiting?.employee.departmentId === departmentId &&
      !(await repo.headIds(departmentId)).includes(employeeId)
    );
  }

  return {
    async punch(access: Access, input: PunchInput) {
      if (!access.employeeId) {
        throw new HttpError(
          400,
          'NO_EMPLOYEE',
          'Only staff linked to an employee record can punch in/out.',
        );
      }

      const now = new Date();
      const today = startOfDate(now);
      if (input.date && input.date !== today.toISOString().slice(0, 10))
        throw new HttpError(
          409,
          'DATE_CHANGED',
          'Attendance day changed. Refresh before punching.',
        );
      const settings = await repo.getSettings();
      const day = { employeeId: access.employeeId, date: today };
      const onFirstHalfLeave = (await findFirstHalfLeave([day])).has(
        dayKey(day),
      );

      return repo.punch(day, (existing) => {
        if (
          input.action === 'CHECK_IN' &&
          (existing?.checkIn || existing?.checkOut)
        )
          throw new HttpError(
            409,
            'PUNCH_CHANGED',
            'Check-in is already recorded. Refresh attendance.',
          );
        if (
          input.action === 'CHECK_OUT' &&
          (!existing?.checkIn || existing.checkOut)
        )
          throw new HttpError(
            409,
            'PUNCH_CHANGED',
            'Check-out is unavailable or already recorded. Refresh attendance.',
          );
        const notes = input.notes ?? existing?.notes ?? null;
        if (!existing?.checkIn) {
          // First punch of the day: Check-In
          return {
            checkIn: now,
            checkOut: existing?.checkOut ?? null,
            status:
              existing && isOfficialDay(existing.status)
                ? existing.status
                : statusFor(today, now, null, settings, onFirstHalfLeave),
            source: input.source,
            notes,
          };
        }

        // Subsequent punch of the day: Check-Out
        const diffHours =
          (now.getTime() - existing.checkIn.getTime()) / HOUR_MS;
        return {
          checkIn: existing.checkIn,
          checkOut: now,
          status:
            diffHours < settings.halfDayHours && !isOfficialDay(existing.status)
              ? 'HALF_DAY'
              : existing.status,
          // A day HR entered stays theirs, so machine data cannot replace it.
          source: existing.source === 'MANUAL' ? 'MANUAL' : input.source,
          notes,
        };
      });
    },

    async today(access: Access) {
      if (!access.employeeId) {
        return null;
      }
      const today = startOfDate();
      return repo.findByEmployeeAndDate(access.employeeId, today);
    },

    async list(access: Access, query: ListAttendanceQuery) {
      const skip = (query.page - 1) * query.limit;
      const take = query.limit;

      if (
        (access.scope === 'own' && !access.employeeId) ||
        (access.scope === 'department' && !access.departmentId)
      )
        return {
          data: [],
          meta: {
            total: 0,
            page: query.page,
            limit: query.limit,
            totalPages: 1,
          },
        };
      let employeeId = query.employeeId;
      let departmentId = query.departmentId;

      if (await isDayUnderReview(access, query)) {
        departmentId = access.departmentId ?? undefined;
      } else if (access.scope === 'own') {
        employeeId = access.employeeId ?? undefined;
      } else if (access.scope === 'department') {
        departmentId = access.departmentId ?? undefined;
      }

      const date = query.date ? startOfDate(query.date) : undefined;
      const startDate = query.startDate
        ? startOfDate(query.startDate)
        : undefined;
      const endDate = query.endDate ? startOfDate(query.endDate) : undefined;

      const { items, total } = await repo.list({
        date,
        startDate,
        endDate,
        departmentId,
        employeeId,
        status: query.status,
        workedOut: query.workedOut,
        skip,
        take,
      });

      return {
        data: items,
        meta: {
          total,
          page: query.page,
          limit: query.limit,
          totalPages: Math.ceil(total / query.limit) || 1,
        },
      };
    },

    async manualRecord(access: Access, input: ManualRecordInput, ip) {
      if (input.employeeId === access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Someone else has to record your own attendance.',
        );
      }
      const date = startOfDate(input.date);
      const checkIn = input.checkIn ? new Date(input.checkIn) : undefined;
      const checkOut = input.checkOut ? new Date(input.checkOut) : undefined;
      const problem = timeProblem(date, checkIn ?? null, checkOut ?? null);
      if (problem) throw new HttpError(400, 'VALIDATION_ERROR', problem);

      return repo.recordPunch({
        employeeId: input.employeeId,
        date,
        checkIn,
        checkOut,
        status: input.status,
        source: 'MANUAL',
        notes: input.notes,
        actor: { actorUserId: access.userId, ip },
      });
    },

    async requestCorrection(access: Access, input: CorrectionRequestInput) {
      if (!access.employeeId) {
        throw new HttpError(
          400,
          'NO_EMPLOYEE',
          'Only staff linked to an employee record can request corrections.',
        );
      }

      const date = startOfDate(input.date);
      const settings = await repo.getSettings();
      if (!isCountedDay(date, settings))
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          date > startOfDate()
            ? 'Choose today or an earlier date.'
            : `Attendance is counted from ${settings.attendanceStartDate}. Choose a later date.`,
        );

      if (repo.findPendingCorrection) {
        const pending = await repo.findPendingCorrection(
          access.employeeId,
          date,
        );
        if (pending) {
          throw new HttpError(
            409,
            'ALREADY_REQUESTED',
            'A pending correction request already exists for this date.',
          );
        }
      }

      if (repo.hasConflictingLeaveOrOnDuty) {
        const conflicts = await repo.hasConflictingLeaveOrOnDuty(
          access.employeeId,
          date,
        );
        if (conflicts.conflictingLeave) {
          throw new HttpError(
            409,
            'CONFLICTING_SCHEDULE',
            'Cannot request attendance regularisation on a date with an approved full-day leave.',
          );
        }
        if (conflicts.conflictingOnDuty) {
          throw new HttpError(
            409,
            'CONFLICTING_SCHEDULE',
            'Cannot request attendance regularisation on a date with an approved On-Duty.',
          );
        }
      }

      const existing = await repo.findByEmployeeAndDate(
        access.employeeId,
        date,
      );

      const correction = await repo.createCorrection({
        attendanceId: existing?.id ?? null,
        employeeId: access.employeeId,
        date,
        requestedCheckIn: input.requestedCheckIn
          ? new Date(input.requestedCheckIn)
          : null,
        requestedCheckOut: input.requestedCheckOut
          ? new Date(input.requestedCheckOut)
          : null,
        requestedStatus: input.requestedStatus,
        reason: input.reason,
      });

      if (notifier) {
        const forHod =
          access.departmentId !== null &&
          !(await repo.headIds(access.departmentId)).includes(
            access.employeeId,
          ) &&
          hasHodReviewer(
            await repo.hodReviewers(access.departmentId),
            access.departmentId,
            access.employeeId,
          );
        await notifier.notifyRole(
          forHod
            ? 'HOD'
            : access.role === 'HR Admin'
              ? 'Principal'
              : 'HR Admin',
          forHod ? access.departmentId : null,
          {
            kind: 'attendance.correction.requested',
            title: 'Attendance correction requested',
            body: `An attendance correction for ${input.date} was submitted ${forHod ? 'for your department' : 'and is waiting for you'}.`,
            link: '/attendance?view=corrections',
          },
          access.employeeId,
        );
      }

      return correction;
    },

    async listCorrections(access: Access, query, decides) {
      const page = query.page ?? 1;
      const limit = query.limit ?? 50;
      const skip = (page - 1) * limit;

      if (
        (access.scope === 'own' && !access.employeeId) ||
        (access.scope === 'department' && !access.departmentId)
      )
        return { data: [], meta: { total: 0, page, limit, totalPages: 1 } };
      let employeeId = query.employeeId;
      let departmentId: number | undefined;
      // attendance.read stays "own" for an Acting HOD; only corrections widen.
      const scope =
        access.scope === 'own' && access.actingHod
          ? 'department'
          : access.scope;

      if (scope === 'own') {
        employeeId = access.employeeId ?? undefined;
      } else if (scope === 'department') {
        departmentId = access.departmentId ?? undefined;
      }

      const heads = departmentId ? await repo.headIds(departmentId) : [];
      const { items, total } = await repo.listCorrections({
        employeeId,
        departmentId,
        // An Acting HOD sees only what they can decide, and their own.
        exceptEmployeeIds:
          scope === access.scope
            ? []
            : heads.filter((id) => id !== access.employeeId),
        status: query.status,
        skip,
        take: limit,
      });

      // The same rules as reviewCorrection.
      const canDecide = ({ status, employeeId, employee }: CorrectionRecord) =>
        status === 'PENDING' &&
        employeeId !== access.employeeId &&
        (decides === 'all' ||
          (decides === 'department' &&
            employee.departmentId === access.departmentId &&
            !heads.includes(employeeId)));

      return {
        data: items.map((item) => ({ ...item, canDecide: canDecide(item) })),
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit) || 1,
        },
      };
    },

    async reviewCorrection(
      access: Access,
      id: string,
      input: ReviewCorrectionInput,
      ip,
    ) {
      const correction = await repo.findCorrectionById(id);
      if (!correction) {
        throw new HttpError(404, 'NOT_FOUND', 'Correction request not found.');
      }

      if (correction.employeeId === access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Someone else has to decide your own correction request.',
        );
      }

      if (correction.status !== 'PENDING') {
        throw new HttpError(
          400,
          'ALREADY_REVIEWED',
          'Correction request has already been reviewed.',
        );
      }

      if (access.scope === 'department') {
        if (correction.employee.departmentId !== access.departmentId) {
          throw new HttpError(
            403,
            'FORBIDDEN',
            'Cannot review corrections outside your department.',
          );
        }
        if (
          (await repo.headIds(correction.employee.departmentId)).includes(
            correction.employeeId,
          )
        ) {
          throw new HttpError(
            403,
            'FORBIDDEN',
            'HR Admin or the Principal decides an HOD’s correction.',
          );
        }
      }
      if (
        input.status === 'APPROVED' &&
        !isCountedDay(correction.date, await repo.getSettings())
      ) {
        throw new HttpError(
          409,
          'OUTSIDE_DATES',
          'This date is in the future or before attendance starts. Reject the request.',
        );
      }
      if (
        input.status === 'APPROVED' &&
        endsBeforeItStarts(
          correction.requestedCheckIn,
          correction.requestedCheckOut,
        )
      ) {
        throw new HttpError(
          409,
          'INVALID_TIMES',
          `${CHECK_OUT_ORDER} Reject the request.`,
        );
      }

      const updated = await repo.decideCorrection(id, input, {
        actorUserId: access.userId,
        ip,
      });
      if (!updated) {
        throw new HttpError(
          400,
          'ALREADY_REVIEWED',
          'Correction request has already been reviewed.',
        );
      }

      // Notify the applicant
      if (notifier) {
        await notifier.notifyEmployee(correction.employeeId, {
          kind: `attendance.correction.${input.status.toLowerCase()}`,
          title: `Attendance correction ${input.status.toLowerCase()}`,
          body: `Your attendance correction request for ${new Date(correction.date).toISOString().split('T')[0]} was ${input.status.toLowerCase()}.`,
          link: '/attendance',
        });
      }

      return updated;
    },

    async cancelCorrection(access: Access, id: string) {
      const correction = await repo.findCorrectionById(id);
      if (!correction) {
        throw new HttpError(404, 'NOT_FOUND', 'Correction request not found.');
      }

      if (
        access.scope === 'own' &&
        correction.employeeId !== access.employeeId
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can only cancel your own correction requests.',
        );
      }

      if (correction.status !== 'PENDING') {
        throw new HttpError(
          400,
          'CANNOT_CANCEL',
          `Cannot cancel a correction request that is already ${correction.status.toLowerCase()}.`,
        );
      }

      const cancelled = await repo.cancelCorrection(id);
      if (!cancelled) {
        throw new HttpError(
          400,
          'CANNOT_CANCEL',
          'This correction request has already been decided.',
        );
      }
      return cancelled;
    },

    async getSettings() {
      return repo.getSettings();
    },

    async updateSettings(access: Access, input: AttendanceSettingsInput, ip) {
      return repo.updateSettings(input, { actorUserId: access.userId, ip });
    },

    async syncBiometricPunches(
      payload: BiometricSyncPayload,
      machineDeviceId?: string,
      sender?: { access: Access; ip?: string },
    ): Promise<BiometricSyncResult> {
      const deviceId =
        machineDeviceId || payload.deviceId || 'TERMINAL_MAIN_GATE';
      const employees = await employeesByCode(
        payload.punches.map((punch) => punch.employeeCode.trim()),
      );

      const unmatched = new Set<string>();
      const groups = new Map<
        string,
        { employeeId: string; date: Date; times: Date[] }
      >();
      const settings = await repo.getSettings();
      let syncedCount = 0;
      let outsideDatesCount = 0;
      let ownCount = 0;
      for (const punch of payload.punches) {
        const employee = employees.get(punch.employeeCode.trim().toUpperCase());
        if (!employee) {
          unmatched.add(punch.employeeCode);
          continue;
        }
        if (employee.id === sender?.access.employeeId) {
          ownCount++;
          continue;
        }
        const time = new Date(punch.timestamp);
        const day = { employeeId: employee.id, date: startOfDate(time) };
        if (!isNaN(time.getTime()) && !isCountedDay(day.date, settings)) {
          outsideDatesCount++;
          continue;
        }
        syncedCount++;
        if (isNaN(time.getTime())) continue;
        const group = groups.get(dayKey(day));
        groups.set(dayKey(day), {
          ...day,
          times: [...(group?.times ?? []), time],
        });
      }

      const notes = payload.location
        ? `Biometric terminal ${deviceId} (${payload.location})`
        : `Biometric terminal ${deviceId}`;
      let skippedCount = 0;
      const datesAffected = new Set<string>();
      const firstHalfLeave = await findFirstHalfLeave([...groups.values()]);
      const recordsCreatedOrUpdated = await repo.saveMachineDays(
        [...groups.values()],
        (existing) =>
          [...groups].flatMap(([key, { employeeId, date, times }]) => {
            const known = existing.get(key);
            if (!machineMayWrite(known)) {
              skippedCount++;
              return [];
            }
            // Over what is stored and what is new, so uploads may arrive in
            // any order and be sent again.
            const merged = firstAndLast([...times, ...punchTimes(known)]);
            if (sameTimes(known, merged)) return [];
            datesAffected.add(date.toISOString().slice(0, 10));
            const status = statusFor(
              date,
              merged.checkIn,
              merged.checkOut,
              settings,
              firstHalfLeave.has(key),
            );
            return [{ employeeId, date, ...merged, status, notes }];
          }),
        sender && { actorUserId: sender.access.userId, ip: sender.ip },
      );

      return {
        syncedCount,
        unmatchedCount: unmatched.size,
        unmatchedCodes: [...unmatched],
        recordsCreatedOrUpdated,
        skippedCount,
        outsideDatesCount,
        ownCount,
        datesAffected: [...datesAffected],
        deviceId,
      };
    },

    async importBiometricRows(
      access: Access,
      payload: BiometricImportPayload,
      ip,
    ): Promise<BiometricImportResult> {
      const employees = await employeesByCode(
        payload.rows.map((row) => row.employeeCode.trim()),
      );
      const settings = await repo.getSettings();
      const firstHalfLeave = await findFirstHalfLeave(
        payload.rows.flatMap((row) => {
          const employee = employees.get(row.employeeCode.trim().toUpperCase());
          return employee
            ? [{ employeeId: employee.id, date: startOfDate(row.date) }]
            : [];
        }),
      );
      const unmatched = new Set<string>();
      // A person's day listed twice keeps its last row.
      const byDay = new Map<string, MachineDay>();
      let importedCount = 0;
      let outsideDatesCount = 0;
      let ownCount = 0;
      const rejectedRows: BiometricImportResult['rejectedRows'] = [];
      const fromFile = new Map<string, { away: boolean; times: Date[] }>();
      for (const row of payload.rows) {
        const employee = employees.get(row.employeeCode.trim().toUpperCase());
        if (!employee) {
          unmatched.add(row.employeeCode);
          continue;
        }
        if (employee.id === access.employeeId) {
          ownCount++;
          continue;
        }
        const date = startOfDate(row.date);
        if (!isCountedDay(date, settings)) {
          outsideDatesCount++;
          continue;
        }
        const givenIn = row.checkIn ? new Date(row.checkIn) : null;
        const checkOut = row.checkOut ? new Date(row.checkOut) : null;
        const problem = timeProblem(date, givenIn, checkOut);
        if (problem) {
          rejectedRows.push({
            employeeCode: row.employeeCode,
            date: row.date,
            problem,
          });
          continue;
        }
        importedCount++;
        const away = row.status === 'ABSENT' || isOfficialDay(row.status);
        const dayStart = campusTime(date, settings.workDayStart);
        // Without a check-in the day start stands in, if it fits.
        const checkIn =
          givenIn ??
          (away || dayStart > new Date() || (checkOut && checkOut < dayStart)
            ? null
            : dayStart);
        const day: MachineDay = {
          employeeId: employee.id,
          date,
          checkIn,
          checkOut,
          status:
            row.status ??
            (checkIn
              ? statusFor(
                  date,
                  checkIn,
                  checkOut,
                  settings,
                  firstHalfLeave.has(dayKey({ employeeId: employee.id, date })),
                )
              : 'PRESENT'),
          notes:
            row.notes ||
            `Log file import (${payload.deviceId || 'eTimeTrackLite'})`,
        };
        byDay.set(dayKey(day), day);
        fromFile.set(dayKey(day), {
          away,
          times: [row.checkIn, row.checkOut].flatMap((time) =>
            time ? [new Date(time)] : [],
          ),
        });
      }

      const merge = (key: string, day: MachineDay, known?: StoredDay) => {
        if (!machineMayWrite(known)) return [];
        const punches = punchTimes(known);
        if (punches.length === 0) return [day];
        // A file says less than a punch: no times, or an absence, erase nothing.
        const { away, times } = fromFile.get(key)!;
        if (away || times.length === 0) return [];
        const merged = firstAndLast([...punches, ...times]);
        const status = sameTimes(day, merged)
          ? day.status
          : statusFor(
              day.date,
              merged.checkIn,
              merged.checkOut,
              settings,
              firstHalfLeave.has(key),
            );
        return sameTimes(known, merged) && known?.status === status
          ? []
          : [{ ...day, ...merged, status }];
      };
      const saved = await repo.saveMachineDays(
        [...byDay.values()],
        (existing) =>
          [...byDay].flatMap(([key, day]) =>
            merge(key, day, existing.get(key)),
          ),
        { actorUserId: access.userId, ip },
      );

      return {
        importedCount,
        unmatchedCount: unmatched.size,
        unmatchedCodes: [...unmatched],
        recordsCreatedOrUpdated: saved,
        skippedCount: byDay.size - saved,
        outsideDatesCount,
        ownCount,
        rejectedRows,
      };
    },

    async getBiometricStats(): Promise<BiometricStatsResult> {
      const stats = await repo.getBiometricStats(startOfDate());
      return {
        todayBiometricCount: stats.todayCount,
        totalAttendanceToday: stats.totalSyncedToday,
        recentPunches: stats.recentPunches,
        lastSyncTime: stats.recentPunches[0]?.updatedAt.toISOString() ?? null,
      };
    },

    async getBiometricDevices(allowedSerials) {
      const contacts = new Map(
        (await repo.machineContacts(allowedSerials)).map((row) => [
          row.serialNumber,
          row.lastContactAt,
        ]),
      );
      return allowedSerials.map((serialNumber) => ({
        serialNumber,
        lastContactAt: contacts.get(serialNumber) ?? null,
      }));
    },
  };
}
