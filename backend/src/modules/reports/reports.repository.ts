import { countCalendarDays, countLeaveDays } from '../leave/leave.rules.js';
import { lostCover } from '../substitution/lost-cover.js';
import {
  inHalf,
  isoDate,
  leaveDates,
  toDate,
  weekdayOf,
} from '../substitution/substitution.rules.js';
import { weeklyHours } from '../workload/workload.calc.js';
import type {
  EmployeeStatus,
  Prisma,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { campusDay } from '../../common/campus-time.js';
import { hasPhd } from '../accreditation/phd.js';
import {
  countDays,
  findMissingDays,
  loadCalendar,
  loadWorkingDates,
  type CalendarPerson,
  type DayStatus,
} from '../attendance/attendance-days.js';

export interface LeaveColumn {
  code: string;
  name: string;
}

export interface ReportsRepository {
  getExecutiveSummary(departmentId?: number): Promise<{
    headcount: {
      total: number;
      teaching: number;
      nonTeaching: number;
      doctorates: number;
      cadre: {
        professors: number;
        associateProfessors: number;
        assistantProfessors: number;
        others: number;
      };
    };
    attendance: {
      todayRate: number;
      present: number;
      absent: number;
      late: number;
      onLeave: number;
      onDuty: number;
      /** Working today with no punch, leave or duty yet; not in the rate. */
      notPunched: number;
      totalToday: number;
      departmentAverages: { department: string; rate: number }[];
    };
    leave: {
      monthlyLeaveDays: number;
      activeLeavesToday: number;
      /** The leave types taken in these months. */
      types: LeaveColumn[];
      /** Days per leave type code; types not taken are left out. */
      monthlyTrends: { month: string; days: Record<string, number> }[];
    };
    continuity: {
      affectedClasses: number;
      classesCovered: number;
      coverageRate: number;
      uncoveredClasses: number;
    };
    workload: {
      normalLoadPercentage: number;
      totalAudited: number;
    };
  }>;

  getAttendanceReport(params: {
    from?: string;
    to?: string;
    departmentId?: number;
  }): Promise<{
    summary: { totalEmployees: number; averageRate: number };
    records: {
      employeeId: string;
      employeeCode: string;
      name: string;
      department: string;
      designation: string;
      status: EmployeeStatus;
      present: number;
      late: number;
      halfDay: number;
      absent: number;
      onLeave: number;
      onDuty: number;
      totalRecorded: number;
      attendanceRate: number;
    }[];
  }>;

  getLeaveReport(params: {
    from?: string;
    to?: string;
    departmentId?: number;
  }): Promise<{
    summary: { totalDays: number; totalRequests: number };
    /** Current leave types, and retired ones with days in the range. */
    byType: (LeaveColumn & { days: number })[];
    records: {
      employeeId: string;
      employeeCode: string;
      name: string;
      department: string;
      designation: string;
      status: EmployeeStatus;
      totalRequests: number;
      totalApprovedDays: number;
      /** Days per leave type code; types not taken are left out. */
      days: Record<string, number>;
    }[];
  }>;

  getWorkloadReport(params: { departmentId?: number }): Promise<{
    summary: { normal: number; overload: number; underload: number };
    records: {
      facultyId: string;
      employeeCode: string;
      name: string;
      department: string;
      designation: string;
      theoryHours: number;
      labHours: number;
      totalHours: number;
      minThreshold: number | null;
      maxThreshold: number | null;
      status: 'NORMAL' | 'OVERLOAD' | 'UNDERLOAD' | 'UNCONFIGURED';
    }[];
  }>;

  getContinuityReport(params: {
    from?: string;
    to?: string;
    departmentId?: number;
  }): Promise<{
    summary: {
      totalImpacted: number;
      covered: number;
      uncovered: number;
      coverageRate: number;
    };
    records: {
      id: string;
      date: string;
      originalFaculty: string;
      department: string;
      subject: string;
      period: string;
      kind: string;
      substituteFaculty: string | null;
      status: 'COVERED' | 'UNCOVERED';
    }[];
  }>;
}

interface LeaveSpan {
  startDate: Date;
  endDate: Date;
  halfDay: string | null;
  days: number;
  policySnapshot: unknown;
  leaveType: { code: string };
}

/**
 * Counts the days of one leave that fall between two dates; either may be
 * open. Days are counted as the request was: by the academic calendar, unless
 * the leave type counts every date.
 */
type CountDays = (
  leave: LeaveSpan,
  person: CalendarPerson,
  from?: Date,
  to?: Date,
) => Promise<number>;

async function leaveDayCounter(
  prisma: PrismaClient,
  leaves: LeaveSpan[],
  people: CalendarPerson[],
): Promise<CountDays> {
  if (leaves.length === 0) return async () => 0;
  const min = leaves.reduce(
    (date, leave) => (leave.startDate < date ? leave.startDate : date),
    leaves[0]!.startDate,
  );
  const max = leaves.reduce(
    (date, leave) => (leave.endDate > date ? leave.endDate : date),
    leaves[0]!.endDate,
  );
  const [workingDates, calendar] = await Promise.all([
    loadWorkingDates(prisma, min, max, people),
    loadCalendar(prisma, min, max),
  ]);

  return async (leave, person, from, to) => {
    const startsBefore = from !== undefined && leave.startDate < from;
    const endsAfter = to !== undefined && leave.endDate > to;
    if (!startsBefore && !endsAfter) return leave.days;
    const first = startsBefore ? from : leave.startDate;
    const last = endsAfter ? to : leave.endDate;
    if (first > last) return 0;
    const snapshot = leave.policySnapshot as {
      entitlementUnit?: string;
    } | null;
    if (snapshot?.entitlementUnit === 'CALENDAR_DAYS')
      return countCalendarDays(first, last);
    if (leave.leaveType.code !== 'VL')
      return workingDates(person).filter(
        (date) => date >= first && date <= last,
      ).length;
    const vacationDays = async (start: Date, end: Date) =>
      (
        await calendar.countVacationDays(start, end, {
          departmentId: person.departmentId,
          employeeType: person.designation.category,
        })
      ).days;
    // Older requests were taken when HR had declared no vacation.
    return (await vacationDays(leave.startDate, leave.endDate)) > 0
      ? vacationDays(first, last)
      : countLeaveDays(first, last, false);
  };
}

/** Days of these leaves between `from` and `to`, by leave type code. */
async function daysByType<T extends LeaveSpan>(
  leaves: T[],
  countDaysOf: CountDays,
  personOf: (leave: T) => CalendarPerson,
  from?: Date,
  to?: Date,
) {
  const totals: Record<string, number> = {};
  for (const leave of leaves) {
    const days = await countDaysOf(leave, personOf(leave), from, to);
    if (days)
      totals[leave.leaveType.code] = (totals[leave.leaveType.code] ?? 0) + days;
  }
  return totals;
}

export function createReportsRepository(
  prisma: PrismaClient,
): ReportsRepository {
  return {
    async getExecutiveSummary(departmentId) {
      const empWhere = {
        status: 'ACTIVE' as const,
        ...(departmentId ? { departmentId } : {}),
      };

      const [employees, departments] = await Promise.all([
        prisma.employee.findMany({
          where: empWhere,
          include: {
            designation: true,
            department: true,
            qualifications: { select: { degree: true } },
          },
        }),
        prisma.department.findMany(),
      ]);

      const total = employees.length;
      let teaching = 0;
      let nonTeaching = 0;
      let doctorates = 0;
      let professors = 0;
      let associateProfessors = 0;
      let assistantProfessors = 0;
      let otherCadre = 0;

      for (const emp of employees) {
        if (emp.designation.category === 'TEACHING') {
          teaching++;
        } else {
          nonTeaching++;
        }

        if (emp.designation.category === 'TEACHING' && hasPhd(emp)) {
          doctorates++;
        }

        const desName = emp.designation.name.toLowerCase();
        if (desName.includes('associate professor')) {
          associateProfessors++;
        } else if (desName.includes('assistant professor')) {
          assistantProfessors++;
        } else if (desName.includes('professor')) {
          professors++;
        } else {
          otherCadre++;
        }
      }

      // Today's attendance
      const todayStart = campusDay();

      const recorded = await prisma.attendance.findMany({
        where: {
          date: todayStart,
          employee: {
            status: 'ACTIVE',
            ...(departmentId ? { departmentId } : {}),
          },
        },
        select: { employeeId: true, date: true, status: true },
      });
      const days = [
        ...recorded,
        ...(await findMissingDays(prisma, {
          from: todayStart,
          to: todayStart,
          people: employees,
          recorded,
        })),
      ];
      const today = countDays(days);

      const departmentOf = new Map(
        employees.map((employee) => [employee.id, employee.departmentId]),
      );
      const departmentAverages = departments
        .map((dept) => ({
          department: dept.code,
          ...countDays(
            days.filter((day) => departmentOf.get(day.employeeId) === dept.id),
          ),
        }))
        .filter((dept) => dept.total > 0)
        .map(({ department, rate }) => ({ department, rate }));

      // Monthly leave metrics
      const now = todayStart;
      const firstDayOfMonth = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
      );
      const nextMonth = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
      );
      const trendStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 1),
      );
      const monthlyLeaves = await prisma.leaveRequest.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lt: nextMonth },
          endDate: { gte: trendStart },
          ...(departmentId ? { departmentId } : {}),
        },
        include: {
          leaveType: true,
          employee: {
            select: {
              departmentId: true,
              designation: { select: { category: true } },
            },
          },
        },
      });
      const countLeave = await leaveDayCounter(
        prisma,
        monthlyLeaves,
        monthlyLeaves.map((leave) => leave.employee),
      );
      const monthlyTrends = await Promise.all(
        Array.from({ length: 4 }, async (_, index) => {
          const start = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3 + index, 1),
          );
          const end = new Date(
            Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
          );
          return {
            month: start.toLocaleDateString('en-GB', {
              month: 'short',
              year: 'numeric',
              timeZone: 'UTC',
            }),
            days: await daysByType(
              monthlyLeaves,
              countLeave,
              (leave) => leave.employee,
              start,
              end,
            ),
          };
        }),
      );
      const monthlyLeaveDays = Object.values(monthlyTrends[3]!.days).reduce(
        (sum, count) => sum + count,
        0,
      );
      const types = [
        ...new Map(
          monthlyLeaves.map(({ leaveType: { code, name } }) => [
            code,
            { code, name },
          ]),
        ).values(),
      ]
        .filter(({ code }) => monthlyTrends.some((month) => month.days[code]))
        .sort((a, b) => a.code.localeCompare(b.code));

      const activeLeavesToday = await prisma.leaveRequest.count({
        where: {
          status: 'APPROVED',
          startDate: { lte: todayStart },
          endDate: { gte: todayStart },
          ...(departmentId ? { departmentId } : {}),
        },
      });

      const [continuity, workload] = await Promise.all([
        this.getContinuityReport({
          from: isoDate(firstDayOfMonth),
          to: isoDate(new Date(nextMonth.getTime() - 86400000)),
          departmentId,
        }),
        this.getWorkloadReport({ departmentId }),
      ]);
      const {
        totalImpacted: affectedClasses,
        covered: classesCovered,
        uncovered: uncoveredClasses,
        coverageRate,
      } = continuity.summary;
      const totalAudited = workload.records.filter(
        (row) => row.status !== 'UNCONFIGURED',
      ).length;

      return {
        headcount: {
          total,
          teaching,
          nonTeaching,
          doctorates,
          cadre: {
            professors,
            associateProfessors,
            assistantProfessors,
            others: otherCadre,
          },
        },
        attendance: {
          todayRate: today.rate,
          present: today.present + today.late,
          absent: today.absent,
          late: today.late,
          onLeave: today.onLeave,
          onDuty: today.onDuty,
          notPunched: today.notPunched,
          totalToday: today.total,
          departmentAverages,
        },
        leave: {
          monthlyLeaveDays,
          activeLeavesToday,
          types,
          monthlyTrends,
        },
        continuity: {
          affectedClasses,
          classesCovered,
          coverageRate,
          uncoveredClasses,
        },
        workload: {
          normalLoadPercentage: totalAudited
            ? Math.round((workload.summary.normal / totalAudited) * 1000) / 10
            : 0,
          totalAudited,
        },
      };
    },

    // shortcut: a year for the whole college reads one small row per person
    // per day; count in SQL if that becomes slow.
    async getAttendanceReport({ from, to, departmentId }) {
      const today = campusDay();
      const last = to && toDate(to) < today ? toDate(to) : today;
      const inRange = {
        ...(from ? { gte: toDate(from) } : {}),
        lte: last,
      };
      const employees = await prisma.employee.findMany({
        where: {
          // Someone who has left stays in the report of the days they worked.
          OR: [
            { status: 'ACTIVE' },
            { attendance: { some: { date: inRange } } },
          ],
          ...(departmentId ? { departmentId } : {}),
        },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          status: true,
          departmentId: true,
          joiningDate: true,
          serviceEvents: {
            where: { kind: 'LEFT' },
            select: { effectiveDate: true },
          },
          department: { select: { code: true } },
          designation: { select: { name: true, category: true } },
        },
        orderBy: [{ department: { name: 'asc' } }, { employeeCode: 'asc' }],
      });
      const recorded = await prisma.attendance.findMany({
        where: {
          employeeId: { in: employees.map((emp) => emp.id) },
          date: inRange,
        },
        select: { employeeId: true, date: true, status: true },
      });
      const missing = await findMissingDays(prisma, {
        from: from ? toDate(from) : new Date(0),
        to: last,
        people: employees,
        recorded,
      });
      const daysOf = new Map<string, { status: DayStatus }[]>(
        employees.map((emp) => [emp.id, []]),
      );
      // Nobody is absent after they left; with no leaving date on record,
      // only the recorded days count.
      const lastDayOf = new Map(
        employees
          .filter((emp) => emp.status !== 'ACTIVE')
          .map((emp) => [
            emp.id,
            emp.serviceEvents[0]?.effectiveDate ?? new Date(0),
          ]),
      );
      const expected = missing.filter(({ employeeId, date }) => {
        const lastDay = lastDayOf.get(employeeId);
        return !lastDay || date <= lastDay;
      });
      for (const day of [...recorded, ...expected])
        daysOf.get(day.employeeId)?.push(day);

      let totalRateSum = 0;
      let employeesRecorded = 0;
      const records = employees.map((emp) => {
        const { notPunched, total, rate, ...counts } = countDays(
          daysOf.get(emp.id)!,
        );
        void notPunched;
        if (total > 0) {
          totalRateSum += rate;
          employeesRecorded++;
        }
        return {
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          name: `${emp.firstName} ${emp.lastName}`.trim(),
          department: emp.department.code,
          designation: emp.designation.name,
          status: emp.status,
          ...counts,
          totalRecorded: total,
          attendanceRate: rate,
        };
      });

      const averageRate = employeesRecorded
        ? Math.round((totalRateSum / employeesRecorded) * 10) / 10
        : 0;

      return {
        summary: {
          totalEmployees: records.length,
          averageRate,
        },
        records,
      };
    },

    async getLeaveReport({ from, to, departmentId }) {
      const dateFilter: { gte?: Date; lte?: Date } = {};
      if (from) dateFilter.gte = new Date(`${from}T00:00:00.000Z`);
      if (to) dateFilter.lte = new Date(`${to}T23:59:59.999Z`);

      const hasRange = Object.keys(dateFilter).length > 0;
      const approvedInRange = {
        status: 'APPROVED',
        ...(dateFilter.lte ? { startDate: { lte: dateFilter.lte } } : {}),
        ...(dateFilter.gte ? { endDate: { gte: dateFilter.gte } } : {}),
      } satisfies Prisma.LeaveRequestWhereInput;

      const [employees, leaveTypes] = await Promise.all([
        prisma.employee.findMany({
          where: {
            // Someone who has left keeps the leave they took in these dates.
            OR: [
              { status: 'ACTIVE' },
              ...(hasRange
                ? [{ leaveRequests: { some: approvedInRange } }]
                : []),
            ],
            ...(departmentId ? { departmentId } : {}),
          },
          include: {
            department: true,
            designation: true,
            leaveRequests: {
              where: approvedInRange,
              include: { leaveType: true },
            },
          },
          orderBy: [{ department: { name: 'asc' } }, { employeeCode: 'asc' }],
        }),
        prisma.leaveType.findMany({ orderBy: { id: 'asc' } }),
      ]);

      const countLeave = await leaveDayCounter(
        prisma,
        employees.flatMap((emp) => emp.leaveRequests),
        employees,
      );
      const records = await Promise.all(
        employees.map(async (emp) => {
          const days = await daysByType(
            emp.leaveRequests,
            countLeave,
            () => emp,
            dateFilter.gte,
            dateFilter.lte,
          );
          return {
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            name: `${emp.firstName} ${emp.lastName}`.trim(),
            department: emp.department.code,
            designation: emp.designation.name,
            status: emp.status,
            totalRequests: emp.leaveRequests.length,
            totalApprovedDays: Object.values(days).reduce(
              (sum, count) => sum + count,
              0,
            ),
            days,
          };
        }),
      );

      const byType = leaveTypes
        .map(({ code, name, active }) => ({
          code,
          name,
          active,
          days: records.reduce((sum, row) => sum + (row.days[code] ?? 0), 0),
        }))
        .filter((type) => type.active || type.days > 0)
        .map(({ code, name, days }) => ({ code, name, days }));

      return {
        summary: {
          totalDays: byType.reduce((sum, type) => sum + type.days, 0),
          totalRequests: records.reduce(
            (sum, row) => sum + row.totalRequests,
            0,
          ),
        },
        byType,
        records,
      };
    },

    async getWorkloadReport({ departmentId }) {
      const faculty = await prisma.employee.findMany({
        where: {
          status: 'ACTIVE',
          designation: { category: 'TEACHING' },
          ...(departmentId ? { departmentId } : {}),
        },
        include: {
          department: true,
          designation: { include: { workload: true } },
          timetable: { include: { subject: true } },
        },
        orderBy: [{ department: { name: 'asc' } }, { employeeCode: 'asc' }],
      });

      let normal = 0;
      let overload = 0;
      let underload = 0;

      const records = faculty.map((emp) => {
        const { theoryHours, labHours, totalHours } = weeklyHours(
          emp.timetable.map((entry) => ({
            ...entry,
            kind: entry.subject.kind,
          })),
        );
        const minThreshold = emp.designation.workload?.minHours ?? null;
        const maxThreshold = emp.designation.workload?.maxHours ?? null;
        let status: 'NORMAL' | 'OVERLOAD' | 'UNDERLOAD' | 'UNCONFIGURED' =
          'UNCONFIGURED';
        if (minThreshold !== null && maxThreshold !== null) {
          if (totalHours > maxThreshold) {
            status = 'OVERLOAD';
            overload++;
          } else if (totalHours < minThreshold) {
            status = 'UNDERLOAD';
            underload++;
          } else {
            status = 'NORMAL';
            normal++;
          }
        }

        return {
          facultyId: emp.id,
          employeeCode: emp.employeeCode,
          name: `${emp.firstName} ${emp.lastName}`.trim(),
          department: emp.department.code,
          designation: emp.designation.name,
          theoryHours,
          labHours,
          totalHours,
          minThreshold,
          maxThreshold,
          status,
        };
      });

      return {
        summary: { normal, overload, underload },
        records,
      };
    },

    // shortcut: history uses the current timetable; snapshot classes when edited schedules must be retained.
    async getContinuityReport({ from, to, departmentId }) {
      const start = from ? toDate(from) : undefined;
      const end = to ? toDate(to) : undefined;
      const leaves = await prisma.leaveRequest.findMany({
        where: {
          status: 'APPROVED',
          ...(end ? { startDate: { lte: end } } : {}),
          ...(start ? { endDate: { gte: start } } : {}),
          employee: {
            timetable: { some: departmentId ? { departmentId } : {} },
          },
        },
        include: {
          employee: {
            include: {
              designation: { select: { category: true } },
              timetable: {
                where: departmentId ? { departmentId } : {},
                include: { subject: true, department: true },
              },
            },
          },
          substitutions: {
            include: {
              substitute: true,
              timetableEntry: {
                select: { startPeriod: true, endPeriod: true },
              },
            },
          },
        },
      });
      const lost = await lostCover(
        prisma,
        leaves.flatMap((leave) => leave.substitutions),
      );
      const periods = await prisma.period.findMany();
      const starts = new Map(
        periods.map((period) => [period.number, period.startTime]),
      );
      const spans = leaves.map((leave) => ({
        leave,
        first: start && start > leave.startDate ? start : leave.startDate,
        last: end && end < leave.endDate ? end : leave.endDate,
      }));
      const workingDates = spans.length
        ? await loadWorkingDates(
            prisma,
            new Date(Math.min(...spans.map((span) => span.first.getTime()))),
            new Date(Math.max(...spans.map((span) => span.last.getTime()))),
            leaves.map((leave) => leave.employee),
          )
        : () => [];
      const records = spans
        .flatMap(({ leave, first, last }) => {
          const working = new Set(workingDates(leave.employee).map(isoDate));
          const dates = leaveDates(first, last).filter((date) =>
            working.has(date),
          );
          return dates.flatMap((date) =>
            leave.employee.timetable
              .filter(
                (entry) =>
                  entry.day === weekdayOf(toDate(date)) &&
                  inHalf(leave.halfDay, entry, starts),
              )
              .map((entry) => {
                const sub = leave.substitutions.find(
                  (row) =>
                    row.timetableEntryId === entry.id &&
                    isoDate(row.date) === date &&
                    !lost.has(row.id),
                );
                const covered =
                  !!sub &&
                  (sub.substituteId !== null || sub.kind === 'NOT_NEEDED');
                return {
                  id: `${leave.id}:${entry.id}:${date}`,
                  date,
                  originalFaculty:
                    `${leave.employee.firstName} ${leave.employee.lastName}`.trim(),
                  department: entry.department.code,
                  subject: entry.subject.name,
                  period:
                    entry.startPeriod === entry.endPeriod
                      ? `Period ${entry.startPeriod}`
                      : `Periods ${entry.startPeriod}-${entry.endPeriod}`,
                  kind: sub?.kind ?? 'UNASSIGNED',
                  substituteFaculty: sub?.substitute
                    ? `${sub.substitute.firstName} ${sub.substitute.lastName}`.trim()
                    : null,
                  status: covered
                    ? ('COVERED' as const)
                    : ('UNCOVERED' as const),
                };
              }),
          );
        })
        .sort(
          (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
        );
      const totalImpacted = records.length;
      const covered = records.filter((row) => row.status === 'COVERED').length;
      return {
        summary: {
          totalImpacted,
          covered,
          uncovered: totalImpacted - covered,
          coverageRate: totalImpacted
            ? Math.round((covered / totalImpacted) * 100)
            : 0,
        },
        records,
      };
    },
  };
}
