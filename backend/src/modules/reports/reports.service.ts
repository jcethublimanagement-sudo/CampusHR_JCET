import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import type { Access } from '../auth/auth.service.js';
import type { ReportsRepository } from './reports.repository.js';
import {
  MAX_REPORT_RANGE_DAYS,
  reportRangeDays,
  type ReportQuery,
} from './reports.schema.js';

const DEFAULT_ATTENDANCE_REPORT_DAYS = 90;
const DAY_MS = 86_400_000;

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function shiftUtcDate(isoDate: string, deltaDays: number): string {
  return formatUtcDate(
    new Date(Date.parse(`${isoDate}T00:00:00.000Z`) + deltaDays * DAY_MS),
  );
}

function resolveBoundedAttendanceRange(
  from?: string,
  to?: string,
): { from: string; to: string } {
  const today = formatUtcDate(campusDay());
  if (!from && !to) {
    return {
      from: shiftUtcDate(today, -(DEFAULT_ATTENDANCE_REPORT_DAYS - 1)),
      to: today,
    };
  }
  if (from && !to) {
    const maxEnd = shiftUtcDate(from, MAX_REPORT_RANGE_DAYS - 1);
    const boundedTo = today >= from && today <= maxEnd ? today : maxEnd;
    return { from, to: boundedTo };
  }
  if (!from && to) {
    return {
      from: shiftUtcDate(to, -(DEFAULT_ATTENDANCE_REPORT_DAYS - 1)),
      to,
    };
  }
  if (from! > to!) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'To date must be on or after from date.',
    );
  }
  if (reportRangeDays(from!, to!) > MAX_REPORT_RANGE_DAYS) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      `Date range cannot exceed ${MAX_REPORT_RANGE_DAYS} days.`,
    );
  }
  return { from: from!, to: to! };
}

export interface ReportsService {
  getExecutiveSummary(
    access: Access,
  ): Promise<Awaited<ReturnType<ReportsRepository['getExecutiveSummary']>>>;
  getAttendanceReport(
    access: Access,
    query: ReportQuery,
  ): Promise<{
    data: Awaited<ReturnType<ReportsRepository['getAttendanceReport']>>;
    csv?: string;
  }>;
  getLeaveReport(
    access: Access,
    query: ReportQuery,
  ): Promise<{
    data: Awaited<ReturnType<ReportsRepository['getLeaveReport']>>;
    csv?: string;
  }>;
  getWorkloadReport(
    access: Access,
    query: ReportQuery,
  ): Promise<{
    data: Awaited<ReturnType<ReportsRepository['getWorkloadReport']>>;
    csv?: string;
  }>;
  getContinuityReport(
    access: Access,
    query: ReportQuery,
  ): Promise<{
    data: Awaited<ReturnType<ReportsRepository['getContinuityReport']>>;
    csv?: string;
  }>;
}

function resolveScopeDepartment(
  access: Access,
  requestedDeptId?: number,
): number | undefined {
  if (access.scope === 'own') {
    throw new HttpError(
      403,
      'FORBIDDEN',
      'Access denied. You do not have permission to view reports.',
    );
  }

  if (access.scope === 'department') {
    if (!access.departmentId) {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'User is not assigned to a department.',
      );
    }
    return access.departmentId;
  }

  return requestedDeptId;
}

function toCsv(
  headers: string[],
  rows: (string | number | null | undefined)[][],
): string {
  const escapeCell = (val: string | number | null | undefined): string => {
    if (val === null || val === undefined) return '';
    // Spreadsheet exports must treat user-supplied names as text, never formulas.
    const str =
      typeof val === 'string' && /^[\s]*[=+\-@\t\r\n]/.test(val)
        ? `'${val}`
        : String(val);
    if (/[,"\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headerLine = headers.map(escapeCell).join(',');
  const rowLines = rows.map((r) => r.map(escapeCell).join(','));
  return [headerLine, ...rowLines].join('\r\n');
}

export function createReportsService(repo: ReportsRepository): ReportsService {
  return {
    async getExecutiveSummary(access) {
      const deptId = resolveScopeDepartment(access);
      return repo.getExecutiveSummary(deptId);
    },

    async getAttendanceReport(access, query) {
      const deptId = resolveScopeDepartment(access, query.departmentId);
      const { from, to } = resolveBoundedAttendanceRange(query.from, query.to);
      const data = await repo.getAttendanceReport({
        from,
        to,
        departmentId: deptId,
      });

      if (query.format === 'csv') {
        const headers = [
          'Employee Code',
          'Name',
          'Department',
          'Designation',
          'Status',
          'Days Present',
          'Days Late',
          'Days Half-Day',
          'Days Absent',
          'Days On Leave',
          'Days On Duty',
          'Total Recorded',
          'Attendance Rate (%)',
        ];
        const rows = data.records.map((r) => [
          r.employeeCode,
          r.name,
          r.department,
          r.designation,
          r.status === 'ACTIVE' ? 'Active' : 'Left',
          r.present,
          r.late,
          r.halfDay,
          r.absent,
          r.onLeave,
          r.onDuty,
          r.totalRecorded,
          r.totalRecorded ? r.attendanceRate : null,
        ]);
        return { data, csv: toCsv(headers, rows) };
      }

      return { data };
    },

    async getLeaveReport(access, query) {
      const deptId = resolveScopeDepartment(access, query.departmentId);
      const data = await repo.getLeaveReport({
        from: query.from,
        to: query.to,
        departmentId: deptId,
      });

      if (query.format === 'csv') {
        const headers = [
          'Employee Code',
          'Name',
          'Department',
          'Designation',
          'Status',
          'Total Requests',
          'Total Approved Days',
          ...data.byType.map((type) => `${type.name} (${type.code})`),
        ];
        const rows = data.records.map((r) => [
          r.employeeCode,
          r.name,
          r.department,
          r.designation,
          r.status === 'ACTIVE' ? 'Active' : 'Left',
          r.totalRequests,
          r.totalApprovedDays,
          ...data.byType.map((type) => r.days[type.code] ?? 0),
        ]);
        return { data, csv: toCsv(headers, rows) };
      }

      return { data };
    },

    async getWorkloadReport(access, query) {
      const deptId = resolveScopeDepartment(access, query.departmentId);
      const data = await repo.getWorkloadReport({ departmentId: deptId });

      if (query.format === 'csv') {
        const headers = [
          'Employee Code',
          'Faculty Name',
          'Department',
          'Designation',
          'Theory Hours/Wk',
          'Lab Hours/Wk',
          'Total Teaching Hours',
          'Min AICTE Hours',
          'Max AICTE Hours',
          'Workload Status',
        ];
        const rows = data.records.map((r) => [
          r.employeeCode,
          r.name,
          r.department,
          r.designation,
          r.theoryHours,
          r.labHours,
          r.totalHours,
          r.minThreshold,
          r.maxThreshold,
          r.status,
        ]);
        return { data, csv: toCsv(headers, rows) };
      }

      return { data };
    },

    async getContinuityReport(access, query) {
      const deptId = resolveScopeDepartment(access, query.departmentId);
      const data = await repo.getContinuityReport({
        from: query.from,
        to: query.to,
        departmentId: deptId,
      });

      if (query.format === 'csv') {
        const headers = [
          'Date',
          'Original Faculty',
          'Department',
          'Subject',
          'Period',
          'Substitution Type',
          'Substitute Faculty',
          'Coverage Status',
        ];
        const rows = data.records.map((r) => [
          r.date,
          r.originalFaculty,
          r.department,
          r.subject,
          r.period,
          r.kind,
          r.substituteFaculty || 'N/A',
          r.status,
        ]);
        return { data, csv: toCsv(headers, rows) };
      }

      return { data };
    },
  };
}
