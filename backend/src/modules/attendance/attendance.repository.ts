import { randomUUID } from 'node:crypto';
import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { HttpError } from '../../common/http-error.js';
import { TRANSACTION_TIMEOUT_MS } from '../../common/transaction.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type {
  AttendanceStatus,
  AttendanceSource,
  CorrectionStatus,
} from '../../generated/prisma/enums.js';
import {
  findHodReviewers,
  type HodReviewer,
} from '../departments/acting-hod.js';
import {
  findMissingDays,
  lockAttendance,
  type DayStatus,
} from './attendance-days.js';
import { findHeadIds } from './department-heads.js';

/** Who made a change, for the audit log. */
export type Actor = Pick<AuditEntry, 'actorUserId' | 'ip'>;

/** Approved full-day leave or On-Duty on a date. */
async function conflictsOn(
  db: Prisma.TransactionClient,
  employeeId: string,
  date: Date,
) {
  const covers = {
    employeeId,
    status: 'APPROVED' as const,
    startDate: { lte: date },
    endDate: { gte: date },
  };
  const select = { id: true };
  const leave = await db.leaveRequest.findFirst({
    where: { ...covers, halfDay: null },
    select,
  });
  const onDuty = await db.onDutyRequest.findFirst({ where: covers, select });
  return {
    conflictingLeave: Boolean(leave),
    conflictingOnDuty: Boolean(onDuty),
  };
}

export const attendanceSelect = {
  id: true,
  employeeId: true,
  date: true,
  checkIn: true,
  checkOut: true,
  status: true,
  source: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
  employee: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      departmentId: true,
      department: { select: { id: true, code: true, name: true } },
    },
  },
} satisfies Prisma.AttendanceSelect;

export type AttendanceRecord = Prisma.AttendanceGetPayload<{
  select: typeof attendanceSelect;
}>;

/** A stored row, or a day worked out from the calendar, which has no id. */
export type AttendanceDay = Omit<
  AttendanceRecord,
  'id' | 'status' | 'source' | 'createdAt' | 'updatedAt'
> & {
  id: string | null;
  status: DayStatus;
  source: AttendanceSource | null;
  createdAt: Date | null;
  updatedAt: Date | null;
};

/** One person's day as the machine or an imported file states it. */
export interface MachineDay {
  employeeId: string;
  date: Date;
  checkIn: Date | null;
  checkOut: Date | null;
  status: AttendanceStatus;
  notes: string;
}

export type StoredDay = Pick<
  AttendanceRecord,
  'employeeId' | 'date' | 'checkIn' | 'checkOut' | 'status' | 'source' | 'notes'
>;

type PersonDay = Pick<StoredDay, 'employeeId' | 'date'>;

export const correctionSelect = {
  id: true,
  attendanceId: true,
  employeeId: true,
  date: true,
  requestedCheckIn: true,
  requestedCheckOut: true,
  requestedStatus: true,
  reason: true,
  status: true,
  reviewedByUserId: true,
  reviewedAt: true,
  reviewNote: true,
  createdAt: true,
  updatedAt: true,
  employee: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      departmentId: true,
      department: { select: { id: true, code: true, name: true } },
    },
  },
  reviewedByUser: {
    select: {
      id: true,
      email: true,
      employee: { select: { firstName: true, lastName: true } },
    },
  },
} satisfies Prisma.AttendanceCorrectionSelect;

export type CorrectionRecord = Prisma.AttendanceCorrectionGetPayload<{
  select: typeof correctionSelect;
}>;

export interface AttendanceSettingsData {
  workDayStart: string;
  workDayEnd: string;
  gracePeriodMinutes: number;
  halfDayHours: number;
  fullDayHours: number;
  /** The first day attendance is counted, `YYYY-MM-DD`; null until HR sets it. */
  attendanceStartDate: string | null;
}

export interface AttendanceRepository {
  getSettings(): Promise<AttendanceSettingsData>;
  /** Without a start date in `data`, the saved one stays. */
  updateSettings(
    data: Omit<AttendanceSettingsData, 'attendanceStartDate'> &
      Partial<AttendanceSettingsData>,
    actor: Actor,
  ): Promise<AttendanceSettingsData>;
  findByEmployeeAndDate(
    employeeId: string,
    date: Date,
  ): Promise<AttendanceRecord | null>;
  findById(id: string): Promise<AttendanceRecord | null>;
  /**
   * Saves what `next` makes of the stored day. No other punch, scan or import
   * can change the day in between.
   */
  punch(
    day: PersonDay,
    next: (stored: StoredDay | null) => Omit<StoredDay, keyof PersonDay>,
  ): Promise<AttendanceRecord>;
  recordPunch(params: {
    /** Set when someone else enters the day by hand; it is then audited. */
    actor?: Actor;
    employeeId: string;
    date: Date;
    checkIn?: Date;
    checkOut?: Date;
    status: AttendanceStatus;
    source: AttendanceSource;
    notes?: string | null;
  }): Promise<AttendanceRecord>;
  list(params: {
    date?: Date;
    startDate?: Date;
    endDate?: Date;
    departmentId?: number;
    employeeId?: string;
    status?: DayStatus;
    /** Adds the working days nobody recorded, in a range of dates. */
    workedOut?: boolean;
    skip: number;
    take: number;
  }): Promise<{ items: AttendanceDay[]; total: number }>;
  createCorrection(data: {
    attendanceId?: string | null;
    employeeId: string;
    date: Date;
    requestedCheckIn?: Date | null;
    requestedCheckOut?: Date | null;
    requestedStatus: AttendanceStatus;
    reason: string;
  }): Promise<CorrectionRecord>;
  findCorrectionById(id: string): Promise<CorrectionRecord | null>;
  findPendingCorrection(
    employeeId: string,
    date: Date,
  ): Promise<CorrectionRecord | null>;
  hasConflictingLeaveOrOnDuty(
    employeeId: string,
    date: Date,
  ): Promise<{ conflictingLeave: boolean; conflictingOnDuty: boolean }>;
  listCorrections(params: {
    employeeId?: string;
    exceptEmployeeIds?: string[];
    departmentId?: number;
    status?: CorrectionStatus;
    skip: number;
    take: number;
  }): Promise<{ items: CorrectionRecord[]; total: number }>;
  /** HODs and Acting HODs of a department who can decide requests today. */
  hodReviewers(departmentId: number): Promise<HodReviewer[]>;
  /** The department's HODs, whose own requests it may not decide. */
  headIds(departmentId: number): Promise<string[]>;
  /** Null when the request was no longer pending. */
  cancelCorrection(id: string): Promise<CorrectionRecord | null>;
  /** Decides a pending request and applies it if approved; null if already decided. */
  decideCorrection(
    id: string,
    decision: { status: 'APPROVED' | 'REJECTED'; reviewNote?: string | null },
    actor: Actor & { actorUserId: string },
  ): Promise<CorrectionRecord | null>;
  findEmployeesByCodes(codes: string[]): Promise<
    Array<{
      id: string;
      employeeCode: string;
      firstName: string;
      lastName: string;
      status: string;
      departmentId: number;
    }>
  >;
  /**
   * Saves the days `merge` makes from the stored ones (by `dayKey`), except
   * days that are on duty, on leave or entered by hand. Nothing else can change
   * these people's days in between. Returns how many were saved.
   */
  saveMachineDays(
    days: PersonDay[],
    merge: (stored: Map<string, StoredDay>) => MachineDay[],
    actor?: Actor,
  ): Promise<number>;
  /** When each machine last reached the server, for those that have. */
  machineContacts(
    serialNumbers: string[],
  ): Promise<{ serialNumber: string; lastContactAt: Date }[]>;
  getBiometricStats(today: Date): Promise<{
    todayCount: number;
    totalSyncedToday: number;
    recentPunches: AttendanceRecord[];
  }>;
}

const storedSelect = {
  employeeId: true,
  date: true,
  checkIn: true,
  checkOut: true,
  status: true,
  source: true,
  notes: true,
} satisfies Prisma.AttendanceSelect;

const stored = ({
  employeeId,
  date,
  checkIn,
  checkOut,
  status,
  source,
  notes,
}: StoredDay): StoredDay => ({
  employeeId,
  date,
  checkIn,
  checkOut,
  status,
  source,
  notes,
});

export const dayKey = (row: PersonDay) =>
  `${row.employeeId}:${row.date.toISOString().slice(0, 10)}`;

// A big upload may hold the lock for a while, and a punch then waits for it,
// up to the time limit in database/prisma.ts.
const LOCKED_CHANGE = { timeout: TRANSACTION_TIMEOUT_MS, maxWait: 10_000 };

const toSettings = (row: {
  workDayStart: string;
  workDayEnd: string;
  gracePeriodMinutes: number;
  halfDayHours: number;
  fullDayHours: number;
  attendanceStartDate: Date | null;
}): AttendanceSettingsData => ({
  workDayStart: row.workDayStart,
  workDayEnd: row.workDayEnd,
  gracePeriodMinutes: row.gracePeriodMinutes,
  halfDayHours: row.halfDayHours,
  fullDayHours: row.fullDayHours,
  attendanceStartDate:
    row.attendanceStartDate?.toISOString().slice(0, 10) ?? null,
});

/** Everyone's days in a range: stored rows, then the working days without one. */
async function listDays(
  prisma: PrismaClient,
  params: {
    from: Date;
    to: Date;
    departmentId?: number;
    employeeId?: string;
    status?: DayStatus;
    skip: number;
    take: number;
  },
): Promise<{ items: AttendanceDay[]; total: number }> {
  const { from, to, departmentId, employeeId, status } = params;
  const [rows, people] = await Promise.all([
    prisma.attendance.findMany({
      where: {
        date: { gte: from, lte: to },
        employeeId,
        ...(departmentId ? { employee: { departmentId } } : {}),
      },
      select: attendanceSelect,
    }),
    prisma.employee.findMany({
      where: { id: employeeId, departmentId, status: 'ACTIVE' },
      select: {
        ...attendanceSelect.employee.select,
        joiningDate: true,
        designation: { select: { category: true } },
      },
    }),
  ]);
  const missing = await findMissingDays(prisma, {
    from,
    to,
    people,
    recorded: rows,
  });
  const employees = new Map(
    people.map(({ joiningDate, designation, ...employee }) => {
      void joiningDate;
      void designation;
      return [employee.id, employee];
    }),
  );
  const days: AttendanceDay[] = [
    ...rows,
    ...missing.map((day) => ({
      ...day,
      id: null,
      checkIn: null,
      checkOut: null,
      source: null,
      notes: null,
      createdAt: null,
      updatedAt: null,
      employee: employees.get(day.employeeId)!,
    })),
  ].filter((day) => !status || day.status === status);
  // A fixed order, so a punch between two pages does not move anyone.
  days.sort(
    (a, b) =>
      b.date.getTime() - a.date.getTime() ||
      a.employee.employeeCode.localeCompare(b.employee.employeeCode),
  );
  return {
    items: days.slice(params.skip, params.skip + params.take),
    total: days.length,
  };
}

export function createAttendanceRepository(
  prisma: PrismaClient,
): AttendanceRepository {
  return {
    async getSettings() {
      const existing = await prisma.attendanceSettings.findFirst();
      if (existing) return toSettings(existing);
      return {
        workDayStart: '09:00',
        workDayEnd: '17:00',
        gracePeriodMinutes: 15,
        halfDayHours: 4.0,
        fullDayHours: 7.0,
        attendanceStartDate: null,
      };
    },

    async updateSettings({ attendanceStartDate: start, ...timings }, actor) {
      const data = {
        ...timings,
        ...(start === undefined
          ? {}
          : { attendanceStartDate: start && new Date(`${start}T00:00:00Z`) }),
      };
      return prisma.$transaction(async (tx) => {
        const existing = await tx.attendanceSettings.findFirst();
        const saved = existing
          ? await tx.attendanceSettings.update({
              where: { id: existing.id },
              data,
            })
          : await tx.attendanceSettings.create({ data });
        await writeAudit(tx, {
          ...actor,
          action: 'attendance.settings.update',
          resource: 'attendance_settings',
          resourceId: String(saved.id),
          before: existing ?? undefined,
          after: saved,
        });
        return toSettings(saved);
      });
    },

    async findByEmployeeAndDate(employeeId: string, date: Date) {
      return prisma.attendance.findUnique({
        where: {
          employeeId_date: {
            employeeId,
            date,
          },
        },
        select: attendanceSelect,
      });
    },

    async findById(id: string) {
      return prisma.attendance.findUnique({
        where: { id },
        select: attendanceSelect,
      });
    },

    async punch(day, next) {
      const where = {
        employeeId_date: { employeeId: day.employeeId, date: day.date },
      };
      return prisma.$transaction(async (tx) => {
        await lockAttendance(tx, [day.employeeId]);
        const data = next(
          await tx.attendance.findUnique({ where, select: storedSelect }),
        );
        return tx.attendance.upsert({
          where,
          update: data,
          create: { employeeId: day.employeeId, date: day.date, ...data },
          select: attendanceSelect,
        });
      }, LOCKED_CHANGE);
    },

    async recordPunch(params) {
      const where = {
        employeeId_date: { employeeId: params.employeeId, date: params.date },
      };
      return prisma
        .$transaction(async (tx) => {
          await lockAttendance(tx, [params.employeeId]);
          const before = await tx.attendance.findUnique({
            where,
            select: storedSelect,
          });
          const saved = await tx.attendance.upsert({
            where,
            update: {
              ...(params.checkIn ? { checkIn: params.checkIn } : {}),
              ...(params.checkOut ? { checkOut: params.checkOut } : {}),
              status: params.status,
              source: params.source,
              ...(params.notes !== undefined ? { notes: params.notes } : {}),
            },
            create: {
              employeeId: params.employeeId,
              date: params.date,
              checkIn: params.checkIn,
              checkOut: params.checkOut,
              status: params.status,
              source: params.source,
              notes: params.notes,
            },
            select: attendanceSelect,
          });
          // Only one time may have been given, so compare what is now stored.
          if (saved.checkIn && saved.checkOut && saved.checkOut < saved.checkIn)
            throw new HttpError(
              400,
              'VALIDATION_ERROR',
              'Check-out is before the check-in already recorded for this day.',
            );
          if (params.actor)
            await writeAudit(tx, {
              ...params.actor,
              action: 'attendance.manual_entry',
              resource: 'attendance',
              resourceId: saved.id,
              before: before ?? undefined,
              after: stored(saved),
            });
          return saved;
        }, LOCKED_CHANGE)
        .catch((error: unknown) => {
          // The foreign key: nobody has this employee id.
          if ((error as { code?: string }).code === 'P2003')
            throw new HttpError(404, 'NOT_FOUND', 'Employee not found.');
          throw error;
        });
    },

    async list(params) {
      const from = params.date ?? params.startDate;
      const to = params.date ?? params.endDate;
      if (params.workedOut && from && to) {
        return listDays(prisma, { ...params, from, to });
      }

      const where: Prisma.AttendanceWhereInput = {};
      if (from || to) {
        where.date = {};
        if (from) where.date.gte = from;
        if (to) where.date.lte = to;
      }
      if (params.employeeId) {
        where.employeeId = params.employeeId;
      }
      if (params.status === 'NOT_PUNCHED') return { items: [], total: 0 };
      if (params.status)
        where.status =
          // Clients that do not ask for every status get duty as present.
          params.status === 'PRESENT' && !params.workedOut
            ? { in: ['PRESENT', 'ON_DUTY'] }
            : params.status;
      if (params.departmentId) {
        where.employee = { departmentId: params.departmentId };
      }

      const [items, total] = await Promise.all([
        prisma.attendance.findMany({
          where,
          select: attendanceSelect,
          orderBy: [{ date: 'desc' }, { checkIn: 'desc' }, { id: 'asc' }],
          skip: params.skip,
          take: params.take,
        }),
        prisma.attendance.count({ where }),
      ]);

      return { items, total };
    },

    async createCorrection(data) {
      return prisma.attendanceCorrection.create({
        data: {
          attendanceId: data.attendanceId,
          employeeId: data.employeeId,
          date: data.date,
          requestedCheckIn: data.requestedCheckIn,
          requestedCheckOut: data.requestedCheckOut,
          requestedStatus: data.requestedStatus,
          reason: data.reason,
        },
        select: correctionSelect,
      });
    },

    async findCorrectionById(id: string) {
      return prisma.attendanceCorrection.findUnique({
        where: { id },
        select: correctionSelect,
      });
    },

    async findPendingCorrection(employeeId: string, date: Date) {
      return prisma.attendanceCorrection.findFirst({
        where: {
          employeeId,
          date,
          status: 'PENDING',
        },
        select: correctionSelect,
      });
    },

    hasConflictingLeaveOrOnDuty: (employeeId, date) =>
      conflictsOn(prisma, employeeId, date),

    async listCorrections(params) {
      const where: Prisma.AttendanceCorrectionWhereInput = {};
      if (params.exceptEmployeeIds)
        where.NOT = { employeeId: { in: params.exceptEmployeeIds } };
      if (params.employeeId) where.employeeId = params.employeeId;
      if (params.status) where.status = params.status;
      if (params.departmentId)
        where.employee = { departmentId: params.departmentId };

      const [items, total] = await Promise.all([
        prisma.attendanceCorrection.findMany({
          where,
          select: correctionSelect,
          orderBy: { createdAt: 'desc' },
          skip: params.skip,
          take: params.take,
        }),
        prisma.attendanceCorrection.count({ where }),
      ]);

      return { items, total };
    },

    hodReviewers: (departmentId) => findHodReviewers(prisma, departmentId),

    headIds: (departmentId) => findHeadIds(prisma, departmentId),

    async cancelCorrection(id) {
      const { count } = await prisma.attendanceCorrection.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      return count ? this.findCorrectionById(id) : null;
    },

    async decideCorrection(id, { status, reviewNote }, actor) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.attendanceCorrection.updateMany({
          where: { id, status: 'PENDING' },
          data: {
            status,
            reviewNote,
            reviewedByUserId: actor.actorUserId,
            reviewedAt: new Date(),
          },
        });
        if (count === 0) return null;
        const decided = await tx.attendanceCorrection.findUniqueOrThrow({
          where: { id },
          select: correctionSelect,
        });
        await lockAttendance(tx, [decided.employeeId]);
        const where = {
          employeeId_date: {
            employeeId: decided.employeeId,
            date: decided.date,
          },
        };
        const before = await tx.attendance.findUnique({
          where,
          select: storedSelect,
        });
        let after = before;
        if (status === 'APPROVED') {
          // Either may have been approved since the correction was asked for.
          const conflicts = await conflictsOn(
            tx,
            decided.employeeId,
            decided.date,
          );
          if (conflicts.conflictingLeave || conflicts.conflictingOnDuty) {
            throw new HttpError(
              409,
              'CONFLICTING_SCHEDULE',
              `This person now has approved ${conflicts.conflictingLeave ? 'leave' : 'On-Duty'} on this date. Reject the correction instead.`,
            );
          }
          const data = {
            checkIn: decided.requestedCheckIn,
            checkOut: decided.requestedCheckOut,
            status: decided.requestedStatus,
            source: 'MANUAL' as const,
            notes: 'Approved attendance correction',
          };
          after = await tx.attendance.upsert({
            where,
            update: data,
            create: {
              employeeId: decided.employeeId,
              date: decided.date,
              ...data,
            },
            select: storedSelect,
          });
        }
        await writeAudit(tx, {
          ...actor,
          action:
            status === 'APPROVED'
              ? 'attendance.correction.approve'
              : 'attendance.correction.reject',
          resource: 'attendance_correction',
          resourceId: id,
          before: { status: 'PENDING', attendance: before },
          after: { status, reviewNote, attendance: after },
        });
        return decided;
      }, LOCKED_CHANGE);
    },

    async findEmployeesByCodes(codes: string[]) {
      const upperCodes = [...new Set(codes.map((c) => c.trim().toUpperCase()))];
      return prisma.employee.findMany({
        where: {
          employeeCode: { in: upperCodes },
          status: 'ACTIVE',
        },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          status: true,
          departmentId: true,
        },
      });
    },

    async saveMachineDays(wanted, merge, actor) {
      if (wanted.length === 0) return 0;
      const employeeIds = [...new Set(wanted.map((day) => day.employeeId))];
      const dates = [...new Set(wanted.map((day) => day.date.getTime()))].map(
        (time) => new Date(time),
      );
      return prisma.$transaction(async (tx) => {
        await lockAttendance(tx, employeeIds);
        const read = () =>
          tx.attendance.findMany({
            where: { employeeId: { in: employeeIds }, date: { in: dates } },
            select: storedSelect,
          });
        const before = await read();
        const days = merge(new Map(before.map((row) => [dayKey(row), row])));
        if (days.length === 0) return 0;
        const keys = new Set(days.map(dayKey));
        const saving = (row: StoredDay) => keys.has(dayKey(row));
        // The guard is repeated here, so that no `merge` can replace a day
        // that HR entered.
        const saved = await tx.$executeRaw`
            INSERT INTO "attendance"
              ("id", "employee_id", "date", "check_in", "check_out", "status",
               "source", "notes", "updated_at")
            SELECT gen_random_uuid(), d."employeeId", d."date", d."checkIn",
              d."checkOut", d."status"::"attendance_status",
              'BIOMETRIC'::"attendance_source",
              d."notes", (now() AT TIME ZONE 'UTC')
            FROM jsonb_to_recordset(${JSON.stringify(
              days.map((day) => ({
                ...day,
                date: day.date.toISOString().slice(0, 10),
              })),
            )}::jsonb) AS d("employeeId" uuid, "date" date,
              "checkIn" timestamp(3), "checkOut" timestamp(3),
              "status" text, "notes" text)
            ON CONFLICT ("employee_id", "date") DO UPDATE SET
              "check_in" = EXCLUDED."check_in",
              "check_out" = EXCLUDED."check_out",
              "status" = EXCLUDED."status",
              "source" = EXCLUDED."source",
              "notes" = EXCLUDED."notes",
              "updated_at" = EXCLUDED."updated_at"
            WHERE "attendance"."source" <> 'MANUAL'
              AND "attendance"."status" NOT IN ('ON_DUTY', 'ON_LEAVE')`;
        if (actor)
          await writeAudit(tx, {
            ...actor,
            action: 'attendance.import',
            resource: 'attendance',
            resourceId: randomUUID(),
            before: before.filter(saving),
            after: (await read()).filter(saving),
          });
        return saved;
      }, LOCKED_CHANGE);
    },

    async machineContacts(serialNumbers) {
      return prisma.biometricDevice.findMany({
        where: { serialNumber: { in: serialNumbers } },
        select: { serialNumber: true, lastContactAt: true },
      });
    },

    async getBiometricStats(today: Date) {
      const [todayCount, totalSyncedToday, recentPunches] = await Promise.all([
        prisma.attendance.count({
          where: { date: today, source: 'BIOMETRIC' },
        }),
        prisma.attendance.count({
          where: { date: today },
        }),
        prisma.attendance.findMany({
          where: { date: today, source: 'BIOMETRIC' },
          select: attendanceSelect,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: 10,
        }),
      ]);
      return { todayCount, totalSyncedToday, recentPunches };
    },
  };
}
