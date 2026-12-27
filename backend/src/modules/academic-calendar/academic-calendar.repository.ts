import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { TRANSACTION_TIMEOUT_MS } from '../../common/transaction.js';
import {
  Prisma,
  type AcademicYear,
  type CalendarDay,
  type CalendarDayType,
  type PrismaClient,
  type RestrictedHoliday,
  type Semester,
  type WeeklyWorkingPattern,
} from '../../generated/prisma/client.js';
import { recountLeave } from './leave-recount.js';

export type AcademicYearRecord = AcademicYear & {
  semesters?: Semester[];
  _count?: {
    calendarDays: number;
    semesters: number;
  };
};

export type SemesterRecord = Semester & {
  academicYear?: AcademicYear;
  _count?: {
    calendarDays: number;
  };
};

export type CalendarDayRecord = CalendarDay & {
  academicYear?: AcademicYear;
  semester?: Semester | null;
  department?: { id: number; code: string; name: string } | null;
  createdBy?: { id: string; email: string } | null;
  restrictedHoliday?: RestrictedHoliday | null;
};

export type RestrictedHolidayRecord = RestrictedHoliday & {
  calendarDay?: CalendarDay | null;
};

export type WeeklyWorkingPatternRecord = WeeklyWorkingPattern;

export interface CalendarDayFilter {
  academicYearId?: string;
  semesterId?: string;
  startDate?: Date;
  endDate?: Date;
  dayType?: CalendarDayType;
  isWorkingDay?: boolean;
  departmentId?: number | null;
  appliesToEmployeeType?: string;
  page?: number;
  pageSize?: number;
}

export interface AcademicCalendarRepository {
  /**
   * Runs checks and writes in one serializable transaction, so two changes at
   * once cannot both pass a check.
   */
  atomically<T>(
    work: (repository: AcademicCalendarRepository) => Promise<T>,
  ): Promise<T>;
  audit(entry: AuditEntry): Promise<void>;
  /** Counts leave on these dates again, never above what was first charged. */
  recountLeave(
    dates: Date[],
    by: Pick<AuditEntry, 'actorUserId' | 'ip'>,
  ): Promise<void>;

  // Academic Years
  findAcademicYears(): Promise<AcademicYearRecord[]>;
  findAcademicYearById(id: string): Promise<AcademicYearRecord | null>;
  findAcademicYearByName(name: string): Promise<AcademicYearRecord | null>;
  findCurrentAcademicYear(): Promise<AcademicYearRecord | null>;
  createAcademicYear(
    data: Prisma.AcademicYearCreateInput,
  ): Promise<AcademicYearRecord>;
  updateAcademicYear(
    id: string,
    data: Prisma.AcademicYearUpdateInput,
  ): Promise<AcademicYearRecord>;
  setCurrentAcademicYear(id: string): Promise<AcademicYearRecord>;
  countAppraisals(academicYearId: string): Promise<number>;
  deleteAcademicYear(id: string): Promise<void>;

  // Semesters
  findSemesters(academicYearId?: string): Promise<SemesterRecord[]>;
  findSemesterById(id: string): Promise<SemesterRecord | null>;
  findCurrentSemester(): Promise<SemesterRecord | null>;
  createSemester(data: Prisma.SemesterCreateInput): Promise<SemesterRecord>;
  updateSemester(
    id: string,
    data: Prisma.SemesterUpdateInput,
  ): Promise<SemesterRecord>;
  setCurrentSemester(id: string): Promise<SemesterRecord>;
  /** Live OOD, ODE and On Duty requests, which count towards a semester. */
  countOfficialDuty(startDate: Date, endDate: Date): Promise<number>;
  deleteSemester(id: string): Promise<void>;

  // Calendar Days
  findCalendarDays(filter: CalendarDayFilter): Promise<{
    days: CalendarDayRecord[];
    total: number;
  }>;
  findCalendarDayById(id: string): Promise<CalendarDayRecord | null>;
  findCalendarDaysByDateRange(
    startDate: Date,
    endDate: Date,
    options?: {
      departmentId?: number | null;
      appliesToEmployeeType?: string | null;
    },
  ): Promise<CalendarDayRecord[]>;
  createCalendarDays(data: Prisma.CalendarDayCreateManyInput[]): Promise<void>;
  updateCalendarDay(
    id: string,
    data: Prisma.CalendarDayUpdateInput,
  ): Promise<CalendarDayRecord>;
  /** Deletes entries together with their restricted holidays. */
  deleteCalendarDays(ids: string[]): Promise<void>;

  // Restricted Holidays
  findRestrictedHolidays(filter?: {
    annualYear?: string;
    startDate?: Date;
    endDate?: Date;
  }): Promise<RestrictedHolidayRecord[]>;
  findRestrictedHolidayById(
    id: string,
  ): Promise<RestrictedHolidayRecord | null>;
  createRestrictedHolidays(
    data: Prisma.RestrictedHolidayCreateManyInput[],
  ): Promise<void>;
  /** Restricted holidays carry the name of their academic year. */
  renameRestrictedHolidayYear(from: string, to: string): Promise<void>;
  updateRestrictedHoliday(
    id: string,
    data: Prisma.RestrictedHolidayUpdateInput,
  ): Promise<RestrictedHolidayRecord>;
  deleteRestrictedHoliday(id: string): Promise<void>;

  // Weekly Working Patterns
  getWeeklyWorkingPatterns(): Promise<WeeklyWorkingPatternRecord[]>;
  upsertWeeklyWorkingPattern(
    dayOfWeek: number,
    data: {
      dayName: string;
      isWorkingDay: boolean;
      description?: string | null;
    },
  ): Promise<WeeklyWorkingPatternRecord>;
}

export function createAcademicCalendarRepository(
  prisma: PrismaClient,
): AcademicCalendarRepository {
  return bindRepository(prisma, (work) =>
    prisma.$transaction(
      (tx) => {
        const inside = bindRepository(tx, (nested) => nested(inside));
        return work(inside);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        // A long holiday can change the leave of many people.
        timeout: TRANSACTION_TIMEOUT_MS,
      },
    ),
  );
}

function bindRepository(
  prisma: Prisma.TransactionClient,
  atomically: AcademicCalendarRepository['atomically'],
): AcademicCalendarRepository {
  return {
    atomically,

    audit(entry) {
      return writeAudit(prisma, entry);
    },

    recountLeave(dates, by) {
      return recountLeave(prisma, this, dates, by);
    },

    async findAcademicYears() {
      return prisma.academicYear.findMany({
        orderBy: { startDate: 'desc' },
        include: {
          semesters: {
            orderBy: { startDate: 'asc' },
          },
          _count: {
            select: {
              calendarDays: true,
              semesters: true,
            },
          },
        },
      });
    },

    async findAcademicYearById(id: string) {
      return prisma.academicYear.findUnique({
        where: { id },
        include: {
          semesters: {
            orderBy: { startDate: 'asc' },
          },
          _count: {
            select: {
              calendarDays: true,
              semesters: true,
            },
          },
        },
      });
    },

    async findAcademicYearByName(name: string) {
      return prisma.academicYear.findUnique({
        where: { name },
        include: {
          semesters: {
            orderBy: { startDate: 'asc' },
          },
        },
      });
    },

    async findCurrentAcademicYear() {
      return prisma.academicYear.findFirst({
        where: { isCurrent: true },
        include: {
          semesters: {
            orderBy: { startDate: 'asc' },
          },
        },
      });
    },

    async createAcademicYear(data) {
      if (data.isCurrent) {
        await prisma.academicYear.updateMany({
          where: { isCurrent: true },
          data: { isCurrent: false },
        });
      }
      return prisma.academicYear.create({
        data,
        include: {
          semesters: true,
        },
      });
    },

    async updateAcademicYear(id, data) {
      if (data.isCurrent) {
        await prisma.academicYear.updateMany({
          where: { isCurrent: true, NOT: { id } },
          data: { isCurrent: false },
        });
      }
      return prisma.academicYear.update({
        where: { id },
        data,
        include: {
          semesters: true,
        },
      });
    },

    async setCurrentAcademicYear(id: string) {
      await prisma.academicYear.updateMany({
        where: { isCurrent: true },
        data: { isCurrent: false },
      });
      return prisma.academicYear.update({
        where: { id },
        data: { isCurrent: true },
        include: { semesters: true },
      });
    },

    async countAppraisals(academicYearId) {
      return prisma.appraisal.count({ where: { academicYearId } });
    },

    async deleteAcademicYear(id) {
      await prisma.academicYear.delete({ where: { id } });
    },

    async findSemesters(academicYearId?: string) {
      return prisma.semester.findMany({
        where: academicYearId ? { academicYearId } : undefined,
        orderBy: { startDate: 'asc' },
        include: {
          academicYear: true,
          _count: {
            select: { calendarDays: true },
          },
        },
      });
    },

    async findSemesterById(id: string) {
      return prisma.semester.findUnique({
        where: { id },
        include: {
          academicYear: true,
          _count: {
            select: { calendarDays: true },
          },
        },
      });
    },

    async findCurrentSemester() {
      return prisma.semester.findFirst({
        where: { isCurrent: true },
        include: {
          academicYear: true,
        },
      });
    },

    async createSemester(data) {
      if (data.isCurrent) {
        await prisma.semester.updateMany({
          where: { isCurrent: true },
          data: { isCurrent: false },
        });
      }
      return prisma.semester.create({
        data,
        include: {
          academicYear: true,
        },
      });
    },

    async updateSemester(id, data) {
      if (data.isCurrent) {
        await prisma.semester.updateMany({
          where: { isCurrent: true, NOT: { id } },
          data: { isCurrent: false },
        });
      }
      return prisma.semester.update({
        where: { id },
        data,
        include: {
          academicYear: true,
        },
      });
    },

    async setCurrentSemester(id: string) {
      await prisma.semester.updateMany({
        where: { isCurrent: true },
        data: { isCurrent: false },
      });
      return prisma.semester.update({
        where: { id },
        data: { isCurrent: true },
        include: { academicYear: true },
      });
    },

    async countOfficialDuty(startDate, endDate) {
      const date = { gte: startDate, lte: endDate };
      const leave = await prisma.leaveRequest.count({
        where: {
          startDate: date,
          status: { in: ['PENDING', 'APPROVED'] },
          leaveType: { code: { in: ['OOD', 'ODE'] } },
        },
      });
      const onDuty = await prisma.onDutyRequest.count({
        where: {
          startDate: date,
          status: { in: ['PENDING', 'RECOMMENDED', 'APPROVED'] },
        },
      });
      return leave + onDuty;
    },

    async deleteSemester(id) {
      await prisma.semester.delete({ where: { id } });
    },

    async findCalendarDays(filter: CalendarDayFilter) {
      const conditions: Prisma.CalendarDayWhereInput[] = [];

      if (filter.academicYearId) {
        conditions.push({ academicYearId: filter.academicYearId });
      }
      if (filter.semesterId) {
        conditions.push({ semesterId: filter.semesterId });
      }
      if (filter.dayType) {
        conditions.push({ dayType: filter.dayType });
      }
      if (filter.isWorkingDay !== undefined) {
        conditions.push({ isWorkingDay: filter.isWorkingDay });
      }
      if (filter.departmentId !== undefined) {
        if (filter.departmentId === null) {
          conditions.push({ departmentId: null });
        } else {
          conditions.push({
            OR: [{ departmentId: filter.departmentId }, { departmentId: null }],
          });
        }
      }
      if (filter.appliesToEmployeeType) {
        conditions.push({
          OR: [
            { appliesToEmployeeType: filter.appliesToEmployeeType },
            { appliesToEmployeeType: 'ALL' },
            { appliesToEmployeeType: null },
          ],
        });
      }
      if (filter.startDate || filter.endDate) {
        const dateFilter: Prisma.DateTimeFilter = {};
        if (filter.startDate) {
          dateFilter.gte = filter.startDate;
        }
        if (filter.endDate) {
          dateFilter.lte = filter.endDate;
        }
        conditions.push({ date: dateFilter });
      }

      const where: Prisma.CalendarDayWhereInput =
        conditions.length > 0 ? { AND: conditions } : {};

      const page = filter.page ?? 1;
      const pageSize = filter.pageSize ?? 50;

      const [total, days] = await Promise.all([
        prisma.calendarDay.count({ where }),
        prisma.calendarDay.findMany({
          where,
          orderBy: { date: 'asc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: {
            academicYear: true,
            semester: true,
            department: {
              select: { id: true, code: true, name: true },
            },
            createdBy: {
              select: { id: true, email: true },
            },
            restrictedHoliday: true,
          },
        }),
      ]);

      return { total, days };
    },

    async findCalendarDayById(id: string) {
      return prisma.calendarDay.findUnique({
        where: { id },
        include: {
          academicYear: true,
          semester: true,
          department: {
            select: { id: true, code: true, name: true },
          },
          createdBy: {
            select: { id: true, email: true },
          },
          restrictedHoliday: true,
        },
      });
    },

    async findCalendarDaysByDateRange(
      startDate: Date,
      endDate: Date,
      options?: {
        departmentId?: number | null;
        appliesToEmployeeType?: string | null;
      },
    ) {
      const conditions: Prisma.CalendarDayWhereInput[] = [
        {
          date: {
            gte: startDate,
            lte: endDate,
          },
        },
      ];

      if (
        options?.departmentId !== undefined &&
        options?.departmentId !== null
      ) {
        conditions.push({
          OR: [{ departmentId: options.departmentId }, { departmentId: null }],
        });
      }

      if (options?.appliesToEmployeeType) {
        conditions.push({
          OR: [
            { appliesToEmployeeType: options.appliesToEmployeeType },
            { appliesToEmployeeType: 'ALL' },
            { appliesToEmployeeType: null },
          ],
        });
      }

      return prisma.calendarDay.findMany({
        where: { AND: conditions },
        orderBy: { date: 'asc' },
        include: {
          academicYear: true,
          semester: true,
          department: {
            select: { id: true, code: true, name: true },
          },
          restrictedHoliday: true,
        },
      });
    },

    async createCalendarDays(data) {
      await prisma.calendarDay.createMany({ data });
    },

    async updateCalendarDay(id, data) {
      return prisma.calendarDay.update({
        where: { id },
        data,
        include: {
          academicYear: true,
          semester: true,
          department: {
            select: { id: true, code: true, name: true },
          },
          restrictedHoliday: true,
        },
      });
    },

    async deleteCalendarDays(ids) {
      await prisma.restrictedHoliday.deleteMany({
        where: { calendarDayId: { in: ids } },
      });
      await prisma.calendarDay.deleteMany({ where: { id: { in: ids } } });
    },

    async findRestrictedHolidays({ annualYear, startDate, endDate } = {}) {
      return prisma.restrictedHoliday.findMany({
        where: { annualYear, date: { gte: startDate, lte: endDate } },
        orderBy: { date: 'asc' },
        include: {
          calendarDay: true,
        },
      });
    },

    async findRestrictedHolidayById(id: string) {
      return prisma.restrictedHoliday.findUnique({
        where: { id },
        include: {
          calendarDay: true,
        },
      });
    },

    async createRestrictedHolidays(data) {
      await prisma.restrictedHoliday.createMany({ data });
    },

    async renameRestrictedHolidayYear(from, to) {
      await prisma.restrictedHoliday.updateMany({
        where: { annualYear: from },
        data: { annualYear: to },
      });
    },

    async updateRestrictedHoliday(id, data) {
      return prisma.restrictedHoliday.update({
        where: { id },
        data,
        include: {
          calendarDay: true,
        },
      });
    },

    async deleteRestrictedHoliday(id) {
      await prisma.restrictedHoliday.delete({
        where: { id },
      });
    },

    async getWeeklyWorkingPatterns() {
      return prisma.weeklyWorkingPattern.findMany({
        orderBy: { dayOfWeek: 'asc' },
      });
    },

    async upsertWeeklyWorkingPattern(dayOfWeek, data) {
      return prisma.weeklyWorkingPattern.upsert({
        where: { dayOfWeek },
        create: {
          dayOfWeek,
          dayName: data.dayName,
          isWorkingDay: data.isWorkingDay,
          description: data.description,
        },
        update: {
          dayName: data.dayName,
          isWorkingDay: data.isWorkingDay,
          description: data.description,
        },
      });
    },
  };
}
