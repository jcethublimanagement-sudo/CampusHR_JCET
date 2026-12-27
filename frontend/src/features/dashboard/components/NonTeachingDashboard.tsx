import { Link } from 'react-router-dom';
import {
  CalendarDays,
  Clock,
  Wrench,
  FlaskConical,
  ArrowUpRight,
} from 'lucide-react';

import {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PunchCard } from '@/features/attendance/components/PunchCard';
import { TodayAtJcet } from './TodayAtJcet';
import { queueDetail } from './queueDetail';
import { useAssignedWorkSummary } from './useAssignedWorkSummary';
import { useLeaveWaiting } from '@/features/leave/hooks/useLeaveWaiting';
import { useCan } from '@/features/auth/hooks/useCan';
import { NotificationsPreview } from './NotificationsPreview';

export function NonTeachingDashboard() {
  const can = useCan();
  const work = useAssignedWorkSummary();
  const waiting = useLeaveWaiting();

  return (
    <div className="space-y-6">
      <TodayAtJcet
        context="Staff services · JCET Hubballi"
        items={[
          {
            label: 'Assigned responsibilities',
            detail: queueDetail(
              work.count,
              work.isPending,
              work.isError,
              'to complete',
            ),
            href: '/work-assignments',
            permission: 'work_assignment.read',
            primary: true,
          },
          {
            label: 'Leave to decide as Acting HOD',
            detail: queueDetail(
              waiting.data?.length,
              waiting.isPending,
              waiting.isError,
              'waiting',
            ),
            href: '/leave',
            permission: 'leave.approve',
          },
          {
            label: 'Your attendance',
            detail: 'Record or review your attendance',
            href: '/attendance',
            permission: 'attendance.read',
          },
          {
            label: 'Campus announcements',
            detail: 'Read published circulars and notices',
            href: '/circulars',
            permission: 'circular.read',
          },
          {
            label: 'Your leave',
            detail: 'Review balances and requests',
            href: '/leave?tab=mine',
            permission: 'leave.read',
          },
        ]}
      />

      {/* 2. Web Attendance Punch Card */}
      <PunchCard />

      {/* 4. Lab duty schedule */}
      <Card className="flex flex-col h-full shadow-xs">
        <CardHeader className="pb-3 border-b border-border/40">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-foreground text-base">
                  Lab duty schedule
                </h3>
              </div>
              <p className="text-xs text-muted-foreground">
                Laboratory practical sessions, machine setup & faculty support
                allocations
              </p>
            </div>
            <Badge variant="outline" className="font-medium text-xs">
              Schedule unavailable
            </Badge>
          </div>
        </CardHeader>

        <CardContent>
          <p className="text-sm text-muted-foreground">
            Lab schedules are unavailable in CampusHR.
          </p>
          {can('work_assignment.read') && (
            <Button asChild variant="link" className="px-0">
              <Link to="/work-assignments">Open assigned responsibilities</Link>
            </Button>
          )}
        </CardContent>

        <CardFooter className="mt-auto pt-3 border-t border-border/40 flex items-center justify-between">
          <Button asChild variant="link" className="px-0 text-xs">
            <Link to="/attendance">
              Verify Attendance Logs
              <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
            </Link>
          </Button>
        </CardFooter>
      </Card>

      {/* 5. Lower Section: Quick Services & Notifications */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <Card className="h-full shadow-xs">
            <CardHeader className="pb-3 border-b border-border/40">
              <h3 className="font-semibold text-foreground text-sm">
                Staff Quick Actions & Self-Service
              </h3>
              <p className="text-xs text-muted-foreground">
                Direct shortcuts for leave requests and campus services
              </p>
            </CardHeader>
            <CardContent className="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Button
                asChild
                variant="outline"
                className="h-auto p-3 flex-col items-start gap-1 whitespace-normal text-left"
              >
                <Link to="/leave">
                  <div className="flex items-center gap-2 font-semibold text-xs text-foreground">
                    <CalendarDays className="h-4 w-4 text-primary" />
                    Apply for Leave
                  </div>
                  <span className="text-[11px] text-muted-foreground font-normal">
                    Send casual or medical leave to HR Admin
                  </span>
                </Link>
              </Button>

              <Button
                asChild
                variant="outline"
                className="h-auto p-3 flex-col items-start gap-1 whitespace-normal text-left"
              >
                <Link to="/attendance">
                  <div className="flex items-center gap-2 font-semibold text-xs text-foreground">
                    <Clock className="h-4 w-4 text-emerald-600" />
                    Attendance Correction
                  </div>
                  <span className="text-[11px] text-muted-foreground font-normal">
                    Ask for a missed punch to be corrected
                  </span>
                </Link>
              </Button>

              {can('helpdesk.create') && (
                <Button
                  asChild
                  variant="outline"
                  className="h-auto p-3 flex-col items-start gap-1 whitespace-normal text-left"
                >
                  <Link to="/helpdesk">
                    <div className="flex items-center gap-2 font-semibold text-xs text-foreground">
                      <Wrench className="h-4 w-4 text-amber-600" />
                      Report Equipment Fault
                    </div>
                    <span className="text-[11px] text-muted-foreground font-normal">
                      Send a helpdesk ticket
                    </span>
                  </Link>
                </Button>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-6">
          <NotificationsPreview />
        </div>
      </div>
    </div>
  );
}
