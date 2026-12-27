import type { ComponentType } from 'react';

export type LoadPage = () => Promise<{ default: ComponentType }>;

/** Workspace pages by address. Each is a separate download. */
export const pages: Record<string, LoadPage> = {
  '/dashboard': () => import('@/features/dashboard/pages/DashboardPage'),
  '/employees': () => import('@/features/employees/pages/EmployeesPage'),
  '/departments': () => import('@/features/departments/pages/DepartmentsPage'),
  '/attendance': () => import('@/features/attendance/pages/AttendancePage'),
  '/leave': () => import('@/features/leave/pages/LeavePage'),
  '/on-duty': () => import('@/features/on-duty/pages/OnDutyPage'),
  '/academic-calendar': () =>
    import('@/features/academic-calendar/pages/AcademicCalendarPage'),
  '/timetable': () => import('@/features/timetable/pages/TimetablePage'),
  '/workload': () => import('@/features/workload/pages/WorkloadPage'),
  '/substitution': () =>
    import('@/features/substitution/pages/SubstitutionPage'),
  '/exam-duty': () => import('@/features/exam-duty/pages/ExamDutyPage'),
  '/circulars': () => import('@/features/circulars/pages/CircularsPage'),
  '/work-assignments': () =>
    import('@/features/work-assignments/pages/WorkAssignmentsPage'),
  '/onboarding': () => import('@/features/onboarding/pages/OnboardingPage'),
  '/exits': () => import('@/features/exits/pages/ExitsPage'),
  '/training': () => import('@/features/training/pages/TrainingPage'),
  '/appraisals': () => import('@/features/appraisals/pages/AppraisalsPage'),
  '/reports': () => import('@/features/reports/pages/ReportsPage'),
  '/accreditation': () =>
    import('@/features/accreditation/pages/AccreditationPage'),
  '/notifications': () =>
    import('@/features/notifications/pages/NotificationsPage'),
  '/helpdesk': () => import('@/features/helpdesk/pages/HelpdeskPage'),
  '/audit-logs': () => import('@/features/audit-logs/pages/AuditLogsPage'),
  '/settings': () => import('@/features/settings/pages/SettingsPage'),
};

/** Starts a page's download early. A failure is reported if it is opened. */
export function preloadPage(path: string) {
  pages[path]?.().catch(() => undefined);
}
