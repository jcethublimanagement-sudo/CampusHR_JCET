import {
  UserRoundPlus,
  CalendarCheck2,
  CalendarDays,
  CheckCheck,
  CalendarRange,
  ChartNoAxesCombined,
  Repeat2,
  ChartColumn,
  LifeBuoy,
  Award,
  Send,
  ArrowUpRight,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Card, CardHeader, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SectionHeader } from '@/components/shared/PageHeader';
import { useCan } from '@/features/auth/hooks/useCan';

// Each action opens its module; actions the user cannot use are hidden.
const actions = [
  {
    label: 'Add New Hire',
    icon: UserRoundPlus,
    path: '/onboarding',
    permission: 'recruitment.manage',
  },
  {
    label: 'Mark Attendance',
    icon: CalendarCheck2,
    path: '/attendance',
    permission: 'attendance.read',
  },
  {
    label: 'Apply Leave',
    icon: CalendarDays,
    path: '/leave?tab=mine&apply=1',
    permission: 'leave.apply',
  },
  {
    label: 'Approve Leave',
    icon: CheckCheck,
    path: '/leave',
    permission: 'leave.approve',
  },
  {
    label: 'View Timetable',
    icon: CalendarRange,
    path: '/timetable',
    permission: 'timetable.read',
  },
  {
    label: 'Smart Substitution',
    icon: Repeat2,
    path: '/substitution',
    permission: 'substitution.read',
  },
  {
    label: 'Faculty Workload',
    icon: ChartNoAxesCombined,
    path: '/workload',
    permission: 'workload.read',
  },
  {
    label: 'Reports',
    icon: ChartColumn,
    path: '/reports',
    permission: 'report.read',
  },
  {
    label: 'NAAC / NBA Reports',
    icon: Award,
    path: '/accreditation',
    permission: 'report.read',
  },
  {
    label: 'HR Helpdesk',
    icon: LifeBuoy,
    path: '/helpdesk',
    permission: 'helpdesk.create',
  },
  {
    label: 'Send Notification',
    icon: Send,
    path: '/notifications',
    permission: 'announcement.send',
  },
];

export function QuickActions() {
  const navigate = useNavigate();
  const can = useCan();

  return (
    <Card className="quick-actions">
      <CardHeader>
        <SectionHeader
          title="Quick actions"
          description="Your everyday campus tasks"
        />
      </CardHeader>
      <CardContent>
        <div className="quick-action-grid">
          {actions
            .filter((action) => can(action.permission))
            .map(({ label, icon: Icon, path }) => (
              <Button
                key={label}
                variant="ghost"
                onClick={() => navigate(path)}
              >
                <Icon data-icon="inline-start" />
                <span>{label}</span>
                <ArrowUpRight data-icon="inline-end" />
              </Button>
            ))}
        </div>
      </CardContent>
    </Card>
  );
}
