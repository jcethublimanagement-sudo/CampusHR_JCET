import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { SectionHeader } from '@/components/shared/PageHeader';
import type { Department } from '@/features/departments/api/departments';
import type { ExecutiveSummaryDto } from '@/features/reports/api/reports';

export function DashboardCharts({
  loading,
  departments,
  attendance,
}: {
  loading: boolean;
  departments?: Department[];
  attendance?: ExecutiveSummaryDto['attendance'];
}) {
  const data =
    departments?.map(({ code, staff }) => ({ code, staff: staff.total })) ?? [];

  return (
    <div className="dashboard-charts">
      <Card>
        <CardHeader>
          <SectionHeader
            title="Employees by department"
            description="Directory staff counts by department"
          />
        </CardHeader>
        <CardContent>
          {loading ? (
            <Skeleton className="chart-canvas" />
          ) : data.length > 0 ? (
            <figure aria-label="Employees by department">
              <div className="chart-canvas">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={data} accessibilityLayer>
                    <CartesianGrid stroke="var(--border)" vertical={false} />
                    <XAxis
                      dataKey="code"
                      tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
                    />
                    <Tooltip />
                    <Bar
                      dataKey="staff"
                      name="Employees"
                      fill="var(--brand-blue)"
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <figcaption className="sr-only">
                {data.map(({ code, staff }) => `${code}: ${staff}`).join(', ')}
              </figcaption>
            </figure>
          ) : (
            <p className="text-sm text-muted-foreground">
              {departments
                ? 'No departments in the directory.'
                : 'Department counts unavailable.'}
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <SectionHeader
            title="Attendance overview"
            description="Working staff today"
          />
        </CardHeader>
        <CardContent>
          {loading ? (
            <Skeleton className="chart-canvas" />
          ) : attendance?.totalToday ? (
            <dl className="space-y-2 text-sm">
              <div>
                <dt>Attendance rate</dt>
                <dd className="text-xl font-semibold tabular-nums">
                  {attendance.todayRate}%
                </dd>
              </div>
              <div>
                <dt>Staff counted</dt>
                <dd className="tabular-nums">{attendance.totalToday}</dd>
              </div>
              <div>
                <dt>On duty</dt>
                <dd className="tabular-nums">{attendance.onDuty}</dd>
              </div>
              <div>
                <dt>Not punched yet</dt>
                <dd className="tabular-nums">{attendance.notPunched}</dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">
              {attendance
                ? 'No attendance recorded today.'
                : 'Attendance figures unavailable.'}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
