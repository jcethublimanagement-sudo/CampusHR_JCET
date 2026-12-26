import { createBrowserRouter, Navigate } from 'react-router-dom';
import NotFoundPage from '@/pages/NotFoundPage';
import RouteErrorPage from '@/pages/RouteErrorPage';
import { SessionGate } from '@/features/auth/components/SessionGate';

// Each workspace page is a separate chunk, loaded on first visit.
const page =
  (load: () => Promise<{ default: React.ComponentType }>) => async () => ({
    Component: (await load()).default,
  });

export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/', element: <Navigate to="/login" replace /> },
      {
        path: '/forgot-password',
        element: <Navigate to="/reset-password" replace />,
      },
      {
        path: '/reset-password',
        lazy: page(() => import('@/features/auth/pages/ResetPasswordPage')),
      },
      {
        path: '/create-account',
        lazy: page(() => import('@/features/auth/pages/CreateAccountPage')),
      },
      {
        element: <SessionGate />,
        children: [
          {
            path: '/login',
            lazy: page(() => import('@/features/auth/pages/LoginPage')),
          },
          {
            lazy: page(() => import('@/layouts/AppShell')),
            children: [
              {
                path: '/dashboard',
                lazy: page(
                  () => import('@/features/dashboard/pages/DashboardPage'),
                ),
              },
              {
                path: '/employees',
                lazy: page(
                  () => import('@/features/employees/pages/EmployeesPage'),
                ),
              },
              {
                path: '/departments',
                lazy: page(
                  () => import('@/features/departments/pages/DepartmentsPage'),
                ),
              },
              {
                path: '/attendance',
                lazy: page(
                  () => import('@/features/attendance/pages/AttendancePage'),
                ),
              },
              {
                path: '/leave',
                lazy: page(() => import('@/features/leave/pages/LeavePage')),
              },
              {
                path: '/on-duty',
                lazy: page(() => import('@/features/on-duty/pages/OnDutyPage')),
              },
              {
                path: '/academic-calendar',
                lazy: page(
                  () =>
                    import('@/features/academic-calendar/pages/AcademicCalendarPage'),
                ),
              },
              {
                path: '/timetable',
                lazy: page(
                  () => import('@/features/timetable/pages/TimetablePage'),
                ),
              },
              {
                path: '/workload',
                lazy: page(
                  () => import('@/features/workload/pages/WorkloadPage'),
                ),
              },
              {
                path: '/substitution',
                lazy: page(
                  () =>
                    import('@/features/substitution/pages/SubstitutionPage'),
                ),
              },
              {
                path: '/exam-duty',
                lazy: page(
                  () => import('@/features/exam-duty/pages/ExamDutyPage'),
                ),
              },
              {
                path: '/circulars',
                lazy: page(
                  () => import('@/features/circulars/pages/CircularsPage'),
                ),
              },
              {
                path: '/work-assignments',
                lazy: page(
                  () =>
                    import('@/features/work-assignments/pages/WorkAssignmentsPage'),
                ),
              },
              {
                path: '/onboarding',
                lazy: page(
                  () => import('@/features/onboarding/pages/OnboardingPage'),
                ),
              },
              {
                path: '/exits',
                lazy: page(() => import('@/features/exits/pages/ExitsPage')),
              },
              {
                path: '/training',
                lazy: page(
                  () => import('@/features/training/pages/TrainingPage'),
                ),
              },
              {
                path: '/appraisals',
                lazy: page(
                  () => import('@/features/appraisals/pages/AppraisalsPage'),
                ),
              },
              {
                path: '/reports',
                lazy: page(
                  () => import('@/features/reports/pages/ReportsPage'),
                ),
              },
              {
                path: '/accreditation',
                lazy: page(
                  () =>
                    import('@/features/accreditation/pages/AccreditationPage'),
                ),
              },
              {
                path: '/notifications',
                lazy: page(
                  () =>
                    import('@/features/notifications/pages/NotificationsPage'),
                ),
              },
              {
                path: '/helpdesk',
                lazy: page(
                  () => import('@/features/helpdesk/pages/HelpdeskPage'),
                ),
              },
              {
                path: '/audit-logs',
                lazy: page(
                  () => import('@/features/audit-logs/pages/AuditLogsPage'),
                ),
              },
              {
                path: '/settings',
                lazy: page(
                  () => import('@/features/settings/pages/SettingsPage'),
                ),
              },
            ],
          },
        ],
      },
      { path: '*', Component: NotFoundPage },
    ],
  },
]);
