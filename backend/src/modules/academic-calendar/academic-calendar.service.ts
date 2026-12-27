import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import type { Access } from '../auth/auth.service.js';
import {
  type BulkHolidaysInput,
  type CalendarDayType,
  type CreateAcademicYearInput,
  type CreateCalendarDayInput,
  type CreateCalendarRangeInput,
  type CreateRestrictedHolidayInput,
  type CreateSemesterInput,
  type QueryCalendarInput,
  type UpdateAcademicYearInput,
  type UpdateCalendarDayInput,
  type UpdateRestrictedHolidayInput,
  type UpdateSemesterInput,
  type UpdateWeeklyPatternInput,
  queryCalendarSchema,
} from './academic-calendar.schema.js';
import type {
  AcademicCalendarRepository,
  AcademicYearRecord,
  CalendarDayRecord,
  RestrictedHolidayRecord,
  SemesterRecord,
  WeeklyWorkingPatternRecord,
} from './academic-calendar.repository.js';
import {
  createCalendarChanges,
  periodAround,
  type CalendarPeriod,
  type HolidayImportResult,
} from './calendar-changes.js';
import {
  eachDay,
  groupPeriods,
  isoDay,
  resolveDay,
  worksOn,
} from './calendar-rules.js';
import { createYearChanges } from './year-changes.js';

export interface CalendarOverview {
  currentAcademicYear: AcademicYearRecord | null;
  currentSemester: SemesterRecord | null;
  semesterWorkingDays: number;
  upcomingHolidays: CalendarDayRecord[];
  upcomingAcademicEvents: CalendarDayRecord[];
  restrictedHolidaysCount: number;
}

export function getEmployeeCategoryFromRole(
  role?: string,
): 'TEACHING' | 'NON_TEACHING' | undefined {
  if (!role) return undefined;
  const normalized = role.toLowerCase().replace(/[-_\s]/g, '');
  if (normalized.includes('nonteaching')) return 'NON_TEACHING';
  if (
    normalized.includes('faculty') ||
    normalized.includes('hod') ||
    normalized.includes('teaching')
  )
    return 'TEACHING';
  return undefined;
}

export interface DayClassification {
  date: string;
  dayOfWeek: number;
  dayName: string;
  dayType: CalendarDayType;
  isWorkingDay: boolean;
  title: string | null;
  description: string | null;
  calendarDayId: string | null;
  source: string;
}

export interface CalendarContext {
  employeeId?: string | null;
  departmentId?: number | null;
  employeeType?: string | null;
}

export interface AcademicCalendarService {
  // Academic Years
  listAcademicYears(access: Access): Promise<AcademicYearRecord[]>;
  getAcademicYearById(access: Access, id: string): Promise<AcademicYearRecord>;
  getCurrentAcademicYear(): Promise<AcademicYearRecord | null>;
  createAcademicYear(
    access: Access,
    rawInput: CreateAcademicYearInput,
    ip?: string,
  ): Promise<AcademicYearRecord>;
  updateAcademicYear(
    access: Access,
    id: string,
    rawInput: UpdateAcademicYearInput,
    ip?: string,
  ): Promise<AcademicYearRecord>;
  setCurrentAcademicYear(
    access: Access,
    id: string,
    ip?: string,
  ): Promise<AcademicYearRecord>;
  deleteAcademicYear(access: Access, id: string, ip?: string): Promise<void>;

  // Semesters
  listSemesters(
    access: Access,
    academicYearId?: string,
  ): Promise<SemesterRecord[]>;
  getSemesterById(access: Access, id: string): Promise<SemesterRecord>;
  getCurrentSemester(): Promise<SemesterRecord | null>;
  createSemester(
    access: Access,
    rawInput: CreateSemesterInput,
    ip?: string,
  ): Promise<SemesterRecord>;
  updateSemester(
    access: Access,
    id: string,
    rawInput: UpdateSemesterInput,
    ip?: string,
  ): Promise<SemesterRecord>;
  setCurrentSemester(
    access: Access,
    id: string,
    ip?: string,
  ): Promise<SemesterRecord>;
  deleteSemester(access: Access, id: string, ip?: string): Promise<void>;

  // Calendar Days
  listCalendarDays(
    access: Access,
    rawQuery: QueryCalendarInput,
  ): Promise<{
    data: CalendarDayRecord[];
    meta: { page: number; pageSize: number; total: number };
  }>;
  /** The entry, with the dates of the whole period it belongs to. */
  getCalendarDayById(
    access: Access,
    id: string,
  ): Promise<CalendarDayRecord & { period: CalendarPeriod }>;
  createCalendarDay(
    access: Access,
    rawInput: CreateCalendarDayInput,
    ip?: string,
  ): Promise<CalendarDayRecord>;
  createCalendarRange(
    access: Access,
    rawInput: CreateCalendarRangeInput,
    ip?: string,
  ): Promise<{ count: number }>;
  updateCalendarDay(
    access: Access,
    id: string,
    rawInput: UpdateCalendarDayInput,
    ip?: string,
  ): Promise<CalendarDayRecord>;
  deleteCalendarDay(
    access: Access,
    id: string,
    ip?: string,
  ): Promise<CalendarDayRecord>;
  /** Deletes every date of the period an entry belongs to. */
  deleteCalendarPeriod(
    access: Access,
    id: string,
    ip?: string,
  ): Promise<CalendarPeriod>;
  /** Checks many holidays, or saves them all or none. */
  importHolidays(
    access: Access,
    rawInput: BulkHolidaysInput,
    ip?: string,
  ): Promise<HolidayImportResult>;

  // Holidays
  listHolidays(
    access: Access,
    academicYearId?: string,
  ): Promise<CalendarDayRecord[]>;
  listRestrictedHolidays(
    access: Access,
    annualYear?: string,
  ): Promise<RestrictedHolidayRecord[]>;
  createRestrictedHoliday(
    access: Access,
    rawInput: CreateRestrictedHolidayInput,
    ip?: string,
  ): Promise<RestrictedHolidayRecord>;
  updateRestrictedHoliday(
    access: Access,
    id: string,
    rawInput: UpdateRestrictedHolidayInput,
    ip?: string,
  ): Promise<RestrictedHolidayRecord>;

  // Weekly Working Pattern
  getWeeklyWorkingPatterns(
    access?: Access,
  ): Promise<WeeklyWorkingPatternRecord[]>;
  updateWeeklyWorkingPatterns(
    access: Access,
    rawInput: UpdateWeeklyPatternInput,
    ip?: string,
  ): Promise<WeeklyWorkingPatternRecord[]>;

  // Overview
  getOverview(access: Access): Promise<CalendarOverview>;

  // Reusable Integration Service methods
  isWorkingDay(
    date: Date | string,
    context?: CalendarContext,
  ): Promise<boolean>;
  getDayClassification(
    date: Date | string,
    context?: CalendarContext,
  ): Promise<DayClassification>;
  getWorkingDatesBetween(
    startDate: Date | string,
    endDate: Date | string,
    context?: CalendarContext,
  ): Promise<Date[]>;
  getWorkingDaysBetween(
    startDate: Date | string,
    endDate: Date | string,
    context?: CalendarContext,
  ): Promise<number>;
  getNonWorkingDaysBetween(
    startDate: Date | string,
    endDate: Date | string,
    context?: CalendarContext,
  ): Promise<number>;
  /** Restricted holidays by date, whatever academic year they were saved in. */
  getRestrictedHolidays(
    startDate: Date | string,
    endDate: Date | string,
    context?: { employeeType?: string | null },
  ): Promise<RestrictedHolidayRecord[]>;
  /** Declared vacations, cut at 31 December as leave requests must be. */
  getVacationPeriods(
    startDate: Date | string,
    endDate: Date | string,
    context?: CalendarContext,
  ): Promise<VacationPeriod[]>;
  /**
   * Days of Vacation Leave in a range, without weekly offs and holidays.
   * `outside` lists working days that no vacation covers.
   */
  countVacationDays(
    startDate: Date | string,
    endDate: Date | string,
    context?: CalendarContext,
  ): Promise<{ days: number; outside: string[] }>;
}

export interface VacationPeriod {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
}

const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function normalizeDate(d: Date | string): { dateObj: Date; dateStr: string } {
  if (typeof d === 'string') {
    const clean = d.split('T')[0]!;
    return { dateObj: new Date(`${clean}T00:00:00.000Z`), dateStr: clean };
  }
  const clean = d.toISOString().split('T')[0]!;
  return { dateObj: new Date(`${clean}T00:00:00.000Z`), dateStr: clean };
}

export function createAcademicCalendarService(
  repository: AcademicCalendarRepository,
): AcademicCalendarService {
  // Ensure default weekly working patterns if none exist
  async function ensureDefaultWorkingPatterns(): Promise<
    WeeklyWorkingPatternRecord[]
  > {
    const existing = await repository.getWeeklyWorkingPatterns();
    if (existing.length === 7) return existing;

    const defaults = [
      {
        dayOfWeek: 0,
        dayName: 'Sunday',
        isWorkingDay: false,
        description: 'Institutional Weekly Off',
      },
      {
        dayOfWeek: 1,
        dayName: 'Monday',
        isWorkingDay: true,
        description: 'Standard Working Day',
      },
      {
        dayOfWeek: 2,
        dayName: 'Tuesday',
        isWorkingDay: true,
        description: 'Standard Working Day',
      },
      {
        dayOfWeek: 3,
        dayName: 'Wednesday',
        isWorkingDay: true,
        description: 'Standard Working Day',
      },
      {
        dayOfWeek: 4,
        dayName: 'Thursday',
        isWorkingDay: true,
        description: 'Standard Working Day',
      },
      {
        dayOfWeek: 5,
        dayName: 'Friday',
        isWorkingDay: true,
        description: 'Standard Working Day',
      },
      {
        dayOfWeek: 6,
        dayName: 'Saturday',
        isWorkingDay: true,
        description: 'Standard Working Day',
      },
    ];

    const results: WeeklyWorkingPatternRecord[] = [];
    for (const d of defaults) {
      const row = await repository.upsertWeeklyWorkingPattern(d.dayOfWeek, d);
      results.push(row);
    }
    return results;
  }

  /** Each date of a range with what it is for the people in `context`. */
  async function resolveRange(
    startInput: Date | string,
    endInput: Date | string,
    context: CalendarContext = {},
  ) {
    const { dateObj: start } = normalizeDate(startInput);
    const { dateObj: end } = normalizeDate(endInput);
    if (start > end) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        'Start date cannot be after end date.',
      );
    }
    const entries = await repository.findCalendarDaysByDateRange(start, end, {
      departmentId: context.departmentId,
      appliesToEmployeeType: context.employeeType,
    });
    const byDate = new Map<string, CalendarDayRecord[]>();
    for (const entry of entries) {
      const day = isoDay(entry.date);
      byDate.set(day, [...(byDate.get(day) ?? []), entry]);
    }
    const works = await weekdayWorks();
    return eachDay(start, end).map((date) => ({
      date,
      ...resolveDay(byDate.get(isoDay(date)) ?? [], works(date), context),
    }));
  }

  /** Whether a date's weekday is normally worked. */
  async function weekdayWorks() {
    const patterns = new Map(
      (await ensureDefaultWorkingPatterns()).map((pattern) => [
        pattern.dayOfWeek,
        pattern.isWorkingDay,
      ]),
    );
    return (date: Date) =>
      patterns.get(date.getUTCDay()) ?? date.getUTCDay() !== 0;
  }

  /** Shows a weekly off inside a period as off, as it is counted. */
  async function withWorkingFlag<T extends CalendarDayRecord>(days: T[]) {
    const works = await weekdayWorks();
    return days.map((day) => ({
      ...day,
      isWorkingDay: worksOn(day, works(day.date)),
    }));
  }

  return {
    ...createYearChanges(repository),
    ...createCalendarChanges(repository),

    async listAcademicYears(access) {
      void access;
      return repository.findAcademicYears();
    },

    async getAcademicYearById(access, id) {
      void access;
      const year = await repository.findAcademicYearById(id);
      if (!year)
        throw new HttpError(404, 'NOT_FOUND', 'Academic year not found.');
      return year;
    },

    async getCurrentAcademicYear() {
      return repository.findCurrentAcademicYear();
    },

    async listSemesters(access, academicYearId) {
      void access;
      return repository.findSemesters(academicYearId);
    },

    async getSemesterById(access, id) {
      void access;
      const sem = await repository.findSemesterById(id);
      if (!sem) throw new HttpError(404, 'NOT_FOUND', 'Semester not found.');
      return sem;
    },

    async getCurrentSemester() {
      return repository.findCurrentSemester();
    },

    async listCalendarDays(access, rawQuery) {
      const query = parse(queryCalendarSchema, rawQuery);

      let effectiveDepartmentId: number | null | undefined = query.departmentId;
      let effectiveEmployeeType = query.appliesToEmployeeType;

      const userCategory = getEmployeeCategoryFromRole(access.role);

      if (access.scope === 'department') {
        // Enforce department access
        if (query.departmentId !== undefined && query.departmentId !== null) {
          if (
            access.departmentId === null ||
            query.departmentId !== access.departmentId
          ) {
            throw new HttpError(
              403,
              'FORBIDDEN',
              'You do not have permission to view calendar records for another department.',
            );
          }
        }
        effectiveDepartmentId =
          access.departmentId !== null ? access.departmentId : null;

        // Enforce employee category access
        if (userCategory === 'NON_TEACHING') {
          if (query.appliesToEmployeeType === 'TEACHING') {
            throw new HttpError(
              403,
              'FORBIDDEN',
              'You do not have permission to view teaching-only calendar records.',
            );
          }
          effectiveEmployeeType = 'NON_TEACHING';
        } else if (userCategory === 'TEACHING') {
          if (query.appliesToEmployeeType === 'NON_TEACHING') {
            throw new HttpError(
              403,
              'FORBIDDEN',
              'You do not have permission to view non-teaching calendar records.',
            );
          }
          effectiveEmployeeType = 'TEACHING';
        }
      }

      let startDate: Date | undefined;
      let endDate: Date | undefined;

      if (query.month) {
        const [yearStr, monthStr] = query.month.split('-');
        const y = parseInt(yearStr!, 10);
        const m = parseInt(monthStr!, 10);
        startDate = new Date(Date.UTC(y, m - 1, 1));
        endDate = new Date(Date.UTC(y, m, 0));
      } else {
        if (query.startDate)
          startDate = new Date(`${query.startDate}T00:00:00.000Z`);
        if (query.endDate) endDate = new Date(`${query.endDate}T00:00:00.000Z`);
      }

      const { days, total } = await repository.findCalendarDays({
        academicYearId: query.academicYearId,
        semesterId: query.semesterId,
        startDate,
        endDate,
        dayType: query.dayType,
        isWorkingDay: query.isWorkingDay,
        departmentId: effectiveDepartmentId,
        appliesToEmployeeType: effectiveEmployeeType,
        page: query.page,
        pageSize: query.pageSize,
      });

      return {
        data: await withWorkingFlag(days),
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total,
        },
      };
    },

    async getCalendarDayById(access, id) {
      const day = await repository.findCalendarDayById(id);
      if (!day)
        throw new HttpError(404, 'NOT_FOUND', 'Calendar day entry not found.');

      if (access.scope === 'department') {
        if (
          day.departmentId !== null &&
          day.departmentId !== access.departmentId
        ) {
          throw new HttpError(
            403,
            'FORBIDDEN',
            'You do not have permission to view this department calendar record.',
          );
        }
        const userCategory = getEmployeeCategoryFromRole(access.role);
        if (
          userCategory === 'NON_TEACHING' &&
          day.appliesToEmployeeType === 'TEACHING'
        ) {
          throw new HttpError(
            403,
            'FORBIDDEN',
            'You do not have permission to view teaching-only calendar records.',
          );
        }
        if (
          userCategory === 'TEACHING' &&
          day.appliesToEmployeeType === 'NON_TEACHING'
        ) {
          throw new HttpError(
            403,
            'FORBIDDEN',
            'You do not have permission to view non-teaching calendar records.',
          );
        }
      }

      const [shown] = await withWorkingFlag([day]);
      const { period } = await periodAround(repository, day);
      return { ...shown!, period };
    },

    async listHolidays(access, academicYearId) {
      let deptId: number | null | undefined = undefined;
      let empType: string | undefined = undefined;

      if (access.scope === 'department') {
        deptId = access.departmentId !== null ? access.departmentId : null;
        empType = getEmployeeCategoryFromRole(access.role);
      }

      const { days } = await repository.findCalendarDays({
        academicYearId,
        departmentId: deptId,
        appliesToEmployeeType: empType,
        pageSize: 366,
      });

      return days.filter(
        (d) =>
          d.dayType === 'PUBLIC_HOLIDAY' ||
          d.dayType === 'RESTRICTED_HOLIDAY' ||
          d.dayType === 'WEEKLY_OFF' ||
          d.dayType === 'SPECIAL_WORKING_DAY' ||
          !d.isWorkingDay,
      );
    },

    async listRestrictedHolidays(access, annualYear) {
      return eligibleFor(
        await repository.findRestrictedHolidays({ annualYear }),
        access.scope === 'department'
          ? getEmployeeCategoryFromRole(access.role)
          : undefined,
      );
    },

    async getWeeklyWorkingPatterns() {
      return ensureDefaultWorkingPatterns();
    },

    async getOverview(access) {
      const currentAcademicYear = await repository.findCurrentAcademicYear();
      const currentSemester = await repository.findCurrentSemester();

      const today = campusDay();

      const deptId =
        access.scope === 'department'
          ? access.departmentId !== null
            ? access.departmentId
            : null
          : undefined;
      const empType =
        access.scope === 'department'
          ? getEmployeeCategoryFromRole(access.role)
          : undefined;

      let semesterWorkingDays = 0;
      if (currentSemester) {
        semesterWorkingDays = await this.getWorkingDaysBetween(
          currentSemester.startDate,
          currentSemester.endDate,
          { departmentId: deptId ?? undefined, employeeType: empType },
        );
      }

      // Fetch upcoming calendar entries
      const upcoming = await repository.findCalendarDays({
        startDate: today,
        departmentId: deptId,
        appliesToEmployeeType: empType,
        pageSize: 100,
      });
      const days = await withWorkingFlag(upcoming.days);

      const upcomingHolidays = days
        .filter(
          (d) =>
            d.dayType === 'PUBLIC_HOLIDAY' ||
            d.dayType === 'RESTRICTED_HOLIDAY',
        )
        .slice(0, 5);

      const upcomingAcademicEvents = days
        .filter(
          (d) =>
            d.dayType === 'ACADEMIC_EVENT' ||
            d.dayType === 'INSTITUTIONAL_EVENT' ||
            d.dayType === 'EXAMINATION' ||
            d.dayType === 'VACATION',
        )
        .slice(0, 5);

      const rhList = currentAcademicYear
        ? await this.getRestrictedHolidays(
            currentAcademicYear.startDate,
            currentAcademicYear.endDate,
            { employeeType: empType },
          )
        : [];

      return {
        currentAcademicYear,
        currentSemester,
        semesterWorkingDays,
        upcomingHolidays,
        upcomingAcademicEvents,
        restrictedHolidaysCount: rhList.length,
      };
    },

    // ==========================================
    // REUSABLE INTEGRATION SERVICE IMPLEMENTATION
    // ==========================================

    async isWorkingDay(dateInput, context) {
      const classification = await this.getDayClassification(
        dateInput,
        context,
      );
      return classification.isWorkingDay;
    },

    async getDayClassification(dateInput, context) {
      const { dateObj, dateStr } = normalizeDate(dateInput);
      const dayOfWeek = dateObj.getUTCDay();
      const [resolved] = await resolveRange(dateObj, dateObj, context);
      const { entry, isWorkingDay } = resolved!;
      return {
        date: dateStr,
        dayOfWeek,
        dayName: DAY_NAMES[dayOfWeek] ?? 'Day',
        dayType:
          entry?.dayType ?? (isWorkingDay ? 'WORKING_DAY' : 'WEEKLY_OFF'),
        isWorkingDay,
        title: entry
          ? entry.title
          : isWorkingDay
            ? 'Regular Working Day'
            : 'Weekly Off',
        description: entry?.description ?? null,
        calendarDayId: entry?.id ?? null,
        source: entry
          ? (entry.source ?? 'CALENDAR_ENTRY')
          : 'WEEKLY_WORKING_PATTERN',
      };
    },

    async getWorkingDatesBetween(startDate, endDate, context) {
      return (await resolveRange(startDate, endDate, context))
        .filter(({ isWorkingDay }) => isWorkingDay)
        .map(({ date }) => date);
    },

    async countVacationDays(startDate, endDate, context) {
      const days = await resolveRange(startDate, endDate, context);
      return {
        days: days.filter(({ isVacationDay }) => isVacationDay).length,
        outside: days
          .filter((day) => day.isWorkingDay && !day.isVacationDay)
          .map(({ date }) => isoDay(date)),
      };
    },

    async getVacationPeriods(startDate, endDate, context) {
      const days = await repository.findCalendarDaysByDateRange(
        normalizeDate(startDate).dateObj,
        normalizeDate(endDate).dateObj,
        {
          departmentId: context?.departmentId,
          appliesToEmployeeType: context?.employeeType,
        },
      );
      return groupPeriods(
        days.filter(({ dayType }) => dayType === 'VACATION'),
        { splitYears: true },
      ).map(({ entries, title, startDate, endDate }) => ({
        id: entries[0]!.id,
        name: title ?? 'Vacation',
        startDate,
        endDate,
      }));
    },

    async getWorkingDaysBetween(startDateInput, endDateInput, context) {
      const dates = await this.getWorkingDatesBetween(
        startDateInput,
        endDateInput,
        context,
      );
      return dates.length;
    },

    async getNonWorkingDaysBetween(startDateInput, endDateInput, context) {
      const { dateObj: start } = normalizeDate(startDateInput);
      const { dateObj: end } = normalizeDate(endDateInput);

      if (start > end) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Start date cannot be after end date.',
        );
      }

      const totalDays =
        Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) +
        1;
      const workingDays = await this.getWorkingDaysBetween(
        startDateInput,
        endDateInput,
        context,
      );
      return totalDays - workingDays;
    },

    async getRestrictedHolidays(startDate, endDate, context) {
      return eligibleFor(
        await repository.findRestrictedHolidays({
          startDate: normalizeDate(startDate).dateObj,
          endDate: normalizeDate(endDate).dateObj,
        }),
        context?.employeeType,
      );
    },
  };
}

const eligibleFor = (
  holidays: RestrictedHolidayRecord[],
  employeeType?: string | null,
) =>
  holidays.filter(({ eligibleEmployeeTypes }) => {
    const eligible = (eligibleEmployeeTypes || 'ALL')
      .split(',')
      .map((type) => type.trim().toUpperCase());
    return (
      !employeeType ||
      eligible.includes('ALL') ||
      eligible.includes(employeeType.toUpperCase())
    );
  });
