import { useQuery } from '@tanstack/react-query';
import { campusDayFromNow } from '@/lib/campusDate';
import { apiRequest } from '@/services/api';

export interface LeaveColumnDto {
  code: string;
  name: string;
}

export interface ExecutiveSummaryDto {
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
    notPunched: number;
    totalToday: number;
    departmentAverages: { department: string; rate: number }[];
  };
  leave: {
    monthlyLeaveDays: number;
    activeLeavesToday: number;
    types: LeaveColumnDto[];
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
}

export interface AttendanceReportDto {
  summary: { totalEmployees: number; averageRate: number };
  records: {
    employeeId: string;
    employeeCode: string;
    name: string;
    department: string;
    designation: string;
    /** ARCHIVED for someone who has left. */
    status: 'ACTIVE' | 'ARCHIVED';
    present: number;
    late: number;
    halfDay: number;
    absent: number;
    onLeave: number;
    onDuty: number;
    totalRecorded: number;
    attendanceRate: number;
  }[];
}

export interface LeaveReportDto {
  summary: { totalDays: number; totalRequests: number };
  byType: (LeaveColumnDto & { days: number })[];
  records: {
    employeeId: string;
    employeeCode: string;
    name: string;
    department: string;
    designation: string;
    /** ARCHIVED for someone who has left. */
    status: 'ACTIVE' | 'ARCHIVED';
    totalRequests: number;
    totalApprovedDays: number;
    /** Days per leave type code; types not taken are left out. */
    days: Record<string, number>;
  }[];
}

export interface WorkloadReportDto {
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
}

export interface ContinuityReportDto {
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
}

export function useReportsSummary(enabled = true) {
  return useQuery({
    queryKey: ['reports', 'summary'],
    enabled,
    queryFn: async () => {
      const res = (await apiRequest('/reports/summary')) as {
        data: ExecutiveSummaryDto;
      };
      return res.data;
    },
  });
}

export function useAttendanceReport(params?: {
  from?: string;
  to?: string;
  departmentId?: number;
}) {
  return useQuery({
    queryKey: ['reports', 'attendance', params],
    queryFn: async () => {
      const query = new URLSearchParams();
      if (params?.from) query.set('from', params.from);
      if (params?.to) query.set('to', params.to);
      if (params?.departmentId)
        query.set('departmentId', String(params.departmentId));
      const res = (await apiRequest(
        `/reports/attendance?${query.toString()}`,
      )) as { data: AttendanceReportDto };
      return res.data;
    },
  });
}

export function useLeaveReport(params?: {
  from?: string;
  to?: string;
  departmentId?: number;
}) {
  return useQuery({
    queryKey: ['reports', 'leave', params],
    queryFn: async () => {
      const query = new URLSearchParams();
      if (params?.from) query.set('from', params.from);
      if (params?.to) query.set('to', params.to);
      if (params?.departmentId)
        query.set('departmentId', String(params.departmentId));
      const res = (await apiRequest(`/reports/leave?${query.toString()}`)) as {
        data: LeaveReportDto;
      };
      return res.data;
    },
  });
}

export function useWorkloadReport(params?: { departmentId?: number }) {
  return useQuery({
    queryKey: ['reports', 'workload', params],
    queryFn: async () => {
      const query = new URLSearchParams();
      if (params?.departmentId)
        query.set('departmentId', String(params.departmentId));
      const res = (await apiRequest(
        `/reports/workload?${query.toString()}`,
      )) as { data: WorkloadReportDto };
      return res.data;
    },
  });
}

export function useContinuityReport(params?: {
  from?: string;
  to?: string;
  departmentId?: number;
}) {
  return useQuery({
    queryKey: ['reports', 'continuity', params],
    queryFn: async () => {
      const query = new URLSearchParams();
      if (params?.from) query.set('from', params.from);
      if (params?.to) query.set('to', params.to);
      if (params?.departmentId)
        query.set('departmentId', String(params.departmentId));
      const res = (await apiRequest(
        `/reports/continuity?${query.toString()}`,
      )) as { data: ContinuityReportDto };
      return res.data;
    },
  });
}

export async function downloadReportCsv(
  reportType: 'attendance' | 'leave' | 'workload' | 'continuity',
  params?: { from?: string; to?: string; departmentId?: number },
) {
  const query = new URLSearchParams();
  query.set('format', 'csv');
  if (params?.from) query.set('from', params.from);
  if (params?.to) query.set('to', params.to);
  if (params?.departmentId)
    query.set('departmentId', String(params.departmentId));

  const blob = (await apiRequest(`/reports/${reportType}?${query.toString()}`, {
    responseType: 'blob',
  })) as Blob;
  const downloadUrl = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = `JCET-${reportType}-report-${campusDayFromNow()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(downloadUrl);
}
