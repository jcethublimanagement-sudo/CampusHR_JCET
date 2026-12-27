import { useState } from 'react';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { NumberOrSkeleton } from '@/components/shared/MetricCard';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { ReportPreviewModal } from '../components/ReportPreviewModal';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
} from 'recharts';
import { useReportsSummary } from '../api/reports';
import { Repeat2, ArrowRight } from 'lucide-react';

export interface ReportCategory {
  id: string;
  title: string;
  category: string;
  description: string;
  metricLabel: string;
  metricValue: string;
  updatedAt: string;
}

const LEAVE_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--muted-foreground)',
];

export default function ReportsPage() {
  const { data: summary, isLoading, isError, refetch } = useReportsSummary();
  const [selectedReport, setSelectedReport] = useState<ReportCategory | null>(
    null,
  );
  const [previewOpen, setPreviewOpen] = useState(false);

  const continuityRate = summary?.continuity.affectedClasses
    ? `${summary.continuity.coverageRate}%`
    : '—';
  const affectedLectures = summary?.continuity.affectedClasses ?? '—';
  const coveredLectures = summary?.continuity.classesCovered ?? '—';

  const dynamicCategories: ReportCategory[] = [
    {
      id: 'academic-continuity',
      title: 'Academic Continuity Report',
      category: 'Academics & Operations',
      description:
        'Classes affected by approved leave, substitute assignments, and uncovered periods.',
      metricLabel: 'Coverage Rate',
      metricValue: continuityRate,
      updatedAt: 'Current month',
    },
    {
      id: 'attendance-analytics',
      title: 'Attendance Report',
      category: 'Workforce & Compliance',
      description:
        'Present, late, half days, on duty, leave and absence by department.',
      metricLabel: 'Campus Attendance',
      metricValue: summary?.attendance.totalToday
        ? `${summary.attendance.todayRate}%`
        : '—',
      updatedAt: 'Today',
    },
    {
      id: 'leave-analytics',
      title: 'Leave Analytics & Trends',
      category: 'HR Management',
      description: 'Monthly leave days and trends by leave type.',
      metricLabel: 'Monthly Leave Days',
      metricValue: summary ? `${summary.leave.monthlyLeaveDays} days` : '—',
      updatedAt: 'Current month',
    },
    {
      id: 'faculty-workload',
      title: 'Faculty Workload Distribution',
      category: 'Academics & Accreditation',
      description: 'Weekly teaching hours against configured workload bands.',
      metricLabel: 'Faculty at Normal Load',
      metricValue: summary?.workload.totalAudited
        ? `${summary.workload.normalLoadPercentage}%`
        : '—',
      updatedAt: 'Weekly audit',
    },
  ];

  function handleOpenReport(report: ReportCategory) {
    setSelectedReport(report);
    setPreviewOpen(true);
  }

  const deptAttendanceData = summary?.attendance.departmentAverages ?? [];
  const leaveTrendsData = summary?.leave.monthlyTrends ?? [];

  return (
    <PageTransition>
      <PageHeader
        title="Reports & Institutional Analytics"
        description="Preview and export class coverage, attendance, leave and workload reports."
      />

      {isError && (
        <div role="alert">
          {summary
            ? 'Showing the last loaded summary. Refresh failed.'
            : 'Reports could not be loaded.'}{' '}
          <Button onClick={() => void refetch()}>Retry</Button>
        </div>
      )}
      {/* Featured KPI: Academic Continuity Banner */}
      <div className="mb-6 rounded-lg border bg-card p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <h2 className="workspace-section-title">Class coverage</h2>
            <div className="font-semibold tabular-nums">
              <NumberOrSkeleton loading={isLoading}>
                {continuityRate}
              </NumberOrSkeleton>
            </div>
            <p className="text-sm text-muted-foreground">
              Share of affected classes with an assigned substitute.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="rounded-lg border bg-card px-4 py-2 text-center shadow-xs">
              <span className="text-[11px] text-muted-foreground">
                Affected Lectures
              </span>
              <div className="text-xl font-bold text-foreground">
                <NumberOrSkeleton loading={isLoading}>
                  {affectedLectures}
                </NumberOrSkeleton>
              </div>
            </div>
            <div className="rounded-lg border bg-card px-4 py-2 text-center shadow-xs">
              <span className="text-[11px] text-muted-foreground">
                Covered / Not Needed
              </span>
              <div className="text-xl font-bold text-positive-ink">
                <NumberOrSkeleton loading={isLoading}>
                  {coveredLectures}
                </NumberOrSkeleton>
              </div>
            </div>
            <Button
              className="gap-2"
              onClick={() => handleOpenReport(dynamicCategories[0])}
            >
              <Repeat2 className="h-4 w-4" />
              View Continuity Dossier
            </Button>
          </div>
        </div>
      </div>

      <section aria-labelledby="report-index">
        <h2 id="report-index" className="workspace-section-title mb-3">
          Reports
        </h2>
        <ul className="divide-y rounded-lg border bg-card">
          {dynamicCategories.map((report) => (
            <li
              key={report.id}
              className="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4"
            >
              <div>
                <h3 className="font-semibold">{report.title}</h3>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {report.description}
                </p>
              </div>
              <Button
                variant="outline"
                className="justify-self-start"
                onClick={() => handleOpenReport(report)}
                aria-label={`Preview ${report.title}`}
              >
                Preview <ArrowRight aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      </section>

      {/* Analytics Charts Grid */}
      <div className="grid gap-6 lg:grid-cols-2 mb-6">
        {/* Department-wise Attendance Rate */}
        <div className="min-w-0 rounded-xl border bg-card p-5 shadow-xs">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="workspace-section-title">
                Attendance Rate by Department
              </h2>
              <p className="text-xs text-muted-foreground">
                Today’s attendance rate for departments with records
              </p>
            </div>
            <Badge variant="outline">Today</Badge>
          </div>
          {deptAttendanceData.length > 0 ? (
            <div className="h-[250px] w-full min-w-0 overflow-hidden">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={deptAttendanceData}
                  margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    opacity={0.3}
                  />
                  <XAxis dataKey="department" tick={{ fontSize: 12 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} unit="%" />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      backgroundColor: 'var(--popover)',
                      borderColor: 'var(--border)',
                      fontSize: '12px',
                    }}
                    formatter={(value: unknown) => [
                      `${Number(value)}%`,
                      'Attendance Rate',
                    ]}
                  />
                  <Bar
                    dataKey="rate"
                    fill="#0284c7"
                    radius={[4, 4, 0, 0]}
                    name="Attendance Rate"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-[250px] flex-col justify-center text-sm text-muted-foreground">
              {isLoading ? (
                <LoadingRows
                  label="Loading attendance summary…"
                  rows={1}
                  className="h-[250px]"
                />
              ) : summary ? (
                'No department attendance recorded today.'
              ) : (
                'Attendance summary unavailable.'
              )}
            </div>
          )}
        </div>

        {/* Monthly Leave Trend */}
        <div className="min-w-0 rounded-xl border bg-card p-5 shadow-xs">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="workspace-section-title">
                Leave Trend by Leave Type
              </h2>
              <p className="text-xs text-muted-foreground">
                Approved leave days each month
              </p>
            </div>
            <Badge variant="outline">Last 4 months</Badge>
          </div>
          {leaveTrendsData.length > 0 ? (
            <div className="h-[250px] w-full min-w-0 overflow-hidden">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={leaveTrendsData}
                  margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    opacity={0.3}
                  />
                  <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      backgroundColor: 'var(--popover)',
                      borderColor: 'var(--border)',
                      fontSize: '12px',
                    }}
                  />
                  <Legend
                    iconType="circle"
                    wrapperStyle={{ fontSize: '12px' }}
                  />
                  {summary?.leave.types.map(({ code, name }, index) => (
                    <Bar
                      key={code}
                      dataKey={(month: { days: Record<string, number> }) =>
                        month.days[code] ?? 0
                      }
                      stackId="a"
                      fill={LEAVE_COLORS[index % LEAVE_COLORS.length]}
                      name={name}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-[250px] flex-col justify-center text-sm text-muted-foreground">
              {isLoading ? (
                <LoadingRows
                  label="Loading leave summary…"
                  rows={1}
                  className="h-[250px]"
                />
              ) : (
                'Leave summary unavailable.'
              )}
            </div>
          )}
        </div>
      </div>

      {/* Preview Modal */}
      <ReportPreviewModal
        report={selectedReport}
        open={previewOpen}
        onOpenChange={setPreviewOpen}
      />
    </PageTransition>
  );
}
