import { createPasswordResetService } from './modules/auth/password-reset.service.js';
import { createPasswordResetRouter } from './modules/auth/password-reset.routes.js';
import { createRelaySignupMailer } from './modules/signup/signup.mail.js';
import { createSignupService } from './modules/signup/signup.service.js';
import {
  createAccountRequestRouter,
  createSignupRouter,
} from './modules/signup/signup.routes.js';
import { createEmailService } from './modules/email/email.service.js';
import {
  createLoginEmailNotice,
  createPasswordNotice,
} from './modules/email/password-notice.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { Env } from './config/env.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { errorHandler } from './middleware/error.js';
import { limitRequests } from './middleware/rate-limit.js';
import type { AuthRepository } from './modules/auth/auth.repository.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createCronCleanupRouter } from './modules/auth/cleanup.routes.js';
import { createAttendanceRepository } from './modules/attendance/attendance.repository.js';
import { createFirstHalfLeaveLookup } from './modules/attendance/first-half-leave.js';
import { createAttendanceRouter } from './modules/attendance/attendance.routes.js';
import { createAttendanceService } from './modules/attendance/attendance.service.js';
import { createEsslAdmsRouter } from './modules/attendance/essl-adms.routes.js';
import { createDepartmentRepository } from './modules/departments/department.repository.js';
import {
  createDepartmentRouter,
  createDesignationRouter,
} from './modules/departments/department.routes.js';
import { createDepartmentService } from './modules/departments/department.service.js';
import { createAisheRouter } from './modules/employees/aishe.routes.js';
import { createEmployeeRepository } from './modules/employees/employee.repository.js';
import { createEmployeeRouter } from './modules/employees/employee.routes.js';
import { createEmployeeService } from './modules/employees/employee.service.js';
import { createLeaveRepository } from './modules/leave/leave.repository.js';
import { createLeaveRouter } from './modules/leave/leave.routes.js';
import { createLeaveService } from './modules/leave/leave.service.js';
import { createLeavePolicyRepository } from './modules/leave/leave-policy.repository.js';
import { createLeavePolicyService } from './modules/leave/leave-policy.service.js';
import {
  createLeavePolicyRouter,
  createLeaveBalancesRouter,
  createLeaveAdjustmentsRouter,
} from './modules/leave/leave-policy.routes.js';
import {
  createPushRepository,
  createPushRouter,
} from './modules/notifications/notifications.push.js';
import { createNotificationRepository } from './modules/notifications/notifications.repository.js';
import { createNotificationRouter } from './modules/notifications/notifications.routes.js';
import { createNotificationService } from './modules/notifications/notifications.service.js';
import { createReportsRepository } from './modules/reports/reports.repository.js';
import { createReportsRouter } from './modules/reports/reports.routes.js';
import { createReportsService } from './modules/reports/reports.service.js';
import { createSubstitutionRepository } from './modules/substitution/substitution.repository.js';
import { createSubstitutionRouter } from './modules/substitution/substitution.routes.js';
import { createSubstitutionService } from './modules/substitution/substitution.service.js';
import { createSubstitutionV2Router } from './modules/substitution/substitution-v2.routes.js';
import { createActingHodRouter } from './modules/departments/acting-hod.routes.js';
import { createTimetableRepository } from './modules/timetable/timetable.repository.js';
import { createTimetableRouter } from './modules/timetable/timetable.routes.js';
import { createTimetableService } from './modules/timetable/timetable.service.js';
import { createUserRepository } from './modules/users/users.repository.js';
import { createUserRouter } from './modules/users/users.routes.js';
import { createUserService } from './modules/users/users.service.js';
import { createWorkloadRepository } from './modules/workload/workload.repository.js';
import { createWorkloadRouter } from './modules/workload/workload.routes.js';
import { createWorkloadService } from './modules/workload/workload.service.js';
import { createExamDutyRepository } from './modules/exam-duty/exam-duty.repository.js';
import { createExamDutyService } from './modules/exam-duty/exam-duty.service.js';
import { createExamDutyRouter } from './modules/exam-duty/exam-duty.routes.js';
import { createCircularRepository } from './modules/circulars/circulars.repository.js';
import { createCircularService } from './modules/circulars/circulars.service.js';
import { createCircularRouter } from './modules/circulars/circulars.routes.js';
import { createWorkAssignmentRepository } from './modules/work-assignments/work-assignments.repository.js';
import { createWorkAssignmentService } from './modules/work-assignments/work-assignments.service.js';
import { createWorkAssignmentRouter } from './modules/work-assignments/work-assignments.routes.js';
import { createOnboardingRepository } from './modules/onboarding/onboarding.repository.js';
import { createOnboardingService } from './modules/onboarding/onboarding.service.js';
import { createOnboardingRouter } from './modules/onboarding/onboarding.routes.js';
import { createAppraisalRepository } from './modules/appraisals/appraisal.repository.js';
import { createAppraisalRouter } from './modules/appraisals/appraisal.routes.js';
import { createAppraisalService } from './modules/appraisals/appraisal.service.js';
import { createExitRepository } from './modules/exits/exits.repository.js';
import { createExitRouter } from './modules/exits/exits.routes.js';
import { createExitService } from './modules/exits/exits.service.js';
import { createOnDutyRepository } from './modules/on-duty/on-duty.repository.js';
import { createOnDutyService } from './modules/on-duty/on-duty.service.js';
import { createOnDutyRouter } from './modules/on-duty/on-duty.routes.js';
import { createAcademicRecordsRepository } from './modules/academic-records/academic-records.repository.js';
import { createAcademicRecordsRouter } from './modules/academic-records/academic-records.routes.js';
import { createAcademicRecordsService } from './modules/academic-records/academic-records.service.js';
import { createHelpdeskRepository } from './modules/helpdesk/helpdesk.repository.js';
import { createHelpdeskRouter } from './modules/helpdesk/helpdesk.routes.js';
import { createHelpdeskService } from './modules/helpdesk/helpdesk.service.js';
import {
  createSettingsRouter,
  readNotificationPrefs,
} from './modules/settings/settings.routes.js';
import { createAuditLogsRouter } from './modules/audit-logs/audit-logs.routes.js';
import { createAccreditationRouter } from './modules/accreditation/accreditation.routes.js';
import { createAcademicCalendarRepository } from './modules/academic-calendar/academic-calendar.repository.js';
import { createAcademicCalendarService } from './modules/academic-calendar/academic-calendar.service.js';
import {
  createAcademicCalendarRouter,
  createAcademicYearsRouter,
  createSemestersRouter,
  createHolidaysRouter,
  createRestrictedHolidaysRouter,
} from './modules/academic-calendar/academic-calendar.routes.js';

// The built web app (`npm run build --workspace @campushr/web`). In production
// the API serves it from the same address, so the SameSite=Strict refresh
// cookie reaches /api/v1/auth without a shared custom domain (SETUP.md).
const WEB_DIST = fileURLToPath(new URL('../../frontend/dist', import.meta.url));

export const REGISTERED_SPA_ROUTES = new Set([
  '/',
  '/login',
  '/forgot-password',
  '/reset-password',
  '/create-account',
  '/privacy',
  '/delete-account',
  '/dashboard',
  '/employees',
  '/departments',
  '/attendance',
  '/leave',
  '/on-duty',
  '/academic-calendar',
  '/timetable',
  '/workload',
  '/substitution',
  '/exam-duty',
  '/circulars',
  '/work-assignments',
  '/onboarding',
  '/exits',
  '/training',
  '/appraisals',
  '/reports',
  '/accreditation',
  '/notifications',
  '/helpdesk',
  '/audit-logs',
  '/settings',
]);

export function isRegisteredSpaRoute(pathname: string): boolean {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/')
      ? pathname.slice(0, -1)
      : pathname;
  return REGISTERED_SPA_ROUTES.has(normalized);
}

export function createApp(
  env: Env,
  {
    authRepository,
    prisma,
    webDir = WEB_DIST,
    defer,
    limits,
  }: {
    authRepository: AuthRepository;
    prisma: PrismaClient;
    webDir?: string;
    /** Keeps background work alive past the response (waitUntil on Vercel). */
    defer?: (work: Promise<unknown>) => void;
    /** Requests a minute; tests set their own. */
    limits?: Parameters<typeof limitRequests>[1];
  },
) {
  const emailService = createEmailService(
    env.RESEND_API_KEY,
    env.RESEND_FROM,
    env.CORS_ORIGIN,
  );
  const tellPasswordChanged = createPasswordNotice(emailService, defer);
  const auth = createAuthService(
    authRepository,
    env.JWT_ACCESS_SECRET,
    undefined,
    tellPasswordChanged,
  );
  const notifications = createNotificationService(
    createNotificationRepository(prisma, env.PUSH_ENABLED),
    emailService,
    () => readNotificationPrefs(prisma),
    defer,
  );
  const departments = createDepartmentService(
    createDepartmentRepository(prisma),
  );
  const app = express();
  app.locals.notifier = notifications.notifier;
  app.disable('x-powered-by');
  // Behind Vercel's proxy: take the client address from X-Forwarded-For, so
  // sign-in rate limits count people, not the proxy.
  if (env.NODE_ENV === 'production') app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.NODE_ENV === 'development' ? true : env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  // Before the body is read, so a flood costs as little as possible.
  app.use('/api/v1', limitRequests(auth, limits));
  // On their own, so nothing on the campus network can use up their share.
  app.use('/iclock', limitRequests(auth, limits));
  app.use(express.json({ limit: '1mb' }));
  // Staff data must not stay on a shared computer's disk after sign-out.
  app.use('/api/v1', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  // Liveness stays independent from database readiness.
  app.get('/api/v1/health', (_req, res) => {
    res.json({ status: 'ok', service: 'campushr-api' });
  });
  app.get('/api/v1/app-version', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      data: {
        minMobileVersion: env.MIN_MOBILE_VERSION,
        downloadUrl: env.MOBILE_APK_URL ?? null,
      },
    });
  });
  app.get('/api/v1/ready', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        prisma.$queryRaw`SELECT 1`,
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(
            () => reject(new Error('Readiness timeout')),
            3000,
          );
        }),
      ]);
      res.json({ status: 'ready', service: 'campushr-api' });
    } catch {
      res.status(503).json({ status: 'unavailable', service: 'campushr-api' });
    } finally {
      clearTimeout(timeout);
    }
  });
  app.use(
    '/api/v1/auth/password-reset',
    createPasswordResetRouter(
      createPasswordResetService(prisma, env, defer, tellPasswordChanged),
      env.CORS_ORIGIN,
    ),
  );
  const signup = createSignupService(
    prisma,
    env,
    emailService.isConfigured()
      ? emailService
      : createRelaySignupMailer(
          env.PASSWORD_RESET_SCRIPT_URL,
          env.PASSWORD_RESET_SCRIPT_SECRET,
          env.CORS_ORIGIN,
        ),
    notifications.notifier,
    defer,
  );
  app.use('/api/v1/auth/signup', createSignupRouter(signup, env.CORS_ORIGIN));
  app.use('/api/v1/account-requests', createAccountRequestRouter(auth, signup));
  app.use(
    '/api/v1/auth',
    createAuthRouter(auth, {
      secureCookies: env.NODE_ENV === 'production',
      allowedOrigin: env.CORS_ORIGIN,
    }),
  );
  app.use(
    '/api/v1/employees',
    createEmployeeRouter(
      auth,
      createEmployeeService(
        createEmployeeRepository(prisma),
        createLoginEmailNotice(emailService, defer),
      ),
      prisma,
    ),
  );
  const attendanceService = createAttendanceService(
    createAttendanceRepository(prisma),
    notifications.notifier,
    createFirstHalfLeaveLookup(prisma),
  );
  app.use(
    '/api/v1/attendance',
    createAttendanceRouter(
      auth,
      attendanceService,
      env.BIOMETRIC_SYNC_SECRET,
      env.ESSL_ALLOWED_SNS,
    ),
  );
  app.use(
    '/iclock',
    createEsslAdmsRouter(
      attendanceService,
      prisma,
      env.ESSL_ALLOWED_SNS,
      env.ESSL_RELAY_SECRET,
    ),
  );
  app.use('/api/v1/departments', createDepartmentRouter(auth, departments));
  app.use('/api/v1/designations', createDesignationRouter(auth, departments));

  const academicCalendarRepo = createAcademicCalendarRepository(prisma);
  const academicCalendarService =
    createAcademicCalendarService(academicCalendarRepo);
  const leaveRepo = createLeaveRepository(prisma);
  const leavePolicyRepo = createLeavePolicyRepository(prisma);
  const leavePolicyService = createLeavePolicyService(
    leavePolicyRepo,
    leaveRepo,
    academicCalendarService,
  );
  const leaveService = createLeaveService(
    leaveRepo,
    notifications.notifier,
    academicCalendarService,
    leavePolicyService,
  );

  app.use('/api/v1/leave', createLeaveRouter(auth, leaveService));
  app.use(
    '/api/v1/leave-policies',
    createLeavePolicyRouter(auth, leavePolicyService),
  );
  app.use(
    '/api/v1/leave-balances',
    createLeaveBalancesRouter(auth, leavePolicyService),
  );
  app.use(
    '/api/v1/leave-adjustments',
    createLeaveAdjustmentsRouter(auth, leavePolicyService),
  );
  app.use(
    '/api/v1/notifications/push',
    createPushRouter(auth, createPushRepository(prisma), {
      enabled: env.PUSH_ENABLED,
      projectId: env.EXPO_PROJECT_ID,
    }),
  );
  app.use(
    '/api/v1/notifications',
    createNotificationRouter(auth, notifications),
  );
  app.use(
    '/api/v1/reports',
    createReportsRouter(
      auth,
      createReportsService(createReportsRepository(prisma)),
    ),
  );
  app.use(
    '/api/v1/substitution',
    createSubstitutionRouter(
      auth,
      createSubstitutionService(
        createSubstitutionRepository(prisma),
        notifications.notifier,
        academicCalendarService,
      ),
    ),
  );
  app.use(
    '/api/v1/substitution',
    createSubstitutionV2Router(
      auth,
      prisma,
      academicCalendarService,
      notifications.notifier,
    ),
  );
  app.use(
    '/api/v1/acting-hod',
    createActingHodRouter(auth, prisma, notifications.notifier),
  );
  app.use(
    '/api/v1/timetable',
    createTimetableRouter(
      auth,
      createTimetableService(
        createTimetableRepository(prisma),
        academicCalendarService,
      ),
    ),
  );
  app.use(
    '/api/v1/users',
    createUserRouter(
      auth,
      createUserService(createUserRepository(prisma), tellPasswordChanged),
    ),
  );
  app.use(
    '/api/v1/workload',
    createWorkloadRouter(
      auth,
      createWorkloadService(createWorkloadRepository(prisma)),
    ),
  );
  app.use(
    '/api/v1/exam-duty',
    createExamDutyRouter(
      auth,
      createExamDutyService(
        createExamDutyRepository(prisma),
        notifications.notifier,
      ),
    ),
  );
  app.use(
    '/api/v1/circulars',
    createCircularRouter(
      auth,
      createCircularService(
        createCircularRepository(prisma),
        notifications.notifier,
      ),
    ),
  );
  app.use(
    '/api/v1/work-assignments',
    createWorkAssignmentRouter(
      auth,
      createWorkAssignmentService(
        createWorkAssignmentRepository(prisma),
        notifications.notifier,
      ),
    ),
  );
  app.use(
    '/api/v1/onboarding',
    createOnboardingRouter(
      auth,
      createOnboardingService(
        createOnboardingRepository(prisma),
        notifications.notifier,
      ),
    ),
  );
  app.use(
    '/api/v1/exits',
    createExitRouter(
      auth,
      createExitService(createExitRepository(prisma), notifications.notifier),
    ),
  );
  app.use(
    '/api/v1/appraisals',
    createAppraisalRouter(
      auth,
      createAppraisalService(
        createAppraisalRepository(prisma),
        notifications.notifier,
      ),
    ),
  );
  app.use(
    '/api/v1/on-duty',
    createOnDutyRouter(
      auth,
      createOnDutyService(
        createOnDutyRepository(prisma),
        notifications.notifier,
        academicCalendarService,
      ),
    ),
  );
  app.use(
    '/api/v1/academic-records',
    createAcademicRecordsRouter(
      auth,
      createAcademicRecordsService(createAcademicRecordsRepository(prisma)),
    ),
  );
  app.use(
    '/api/v1/academic-calendar',
    createAcademicCalendarRouter(auth, academicCalendarService),
  );
  app.use(
    '/api/v1/academic-years',
    createAcademicYearsRouter(auth, academicCalendarService),
  );
  app.use(
    '/api/v1/semesters',
    createSemestersRouter(auth, academicCalendarService),
  );
  app.use(
    '/api/v1/holidays',
    createHolidaysRouter(auth, academicCalendarService),
  );
  app.use(
    '/api/v1/restricted-holidays',
    createRestrictedHolidaysRouter(auth, academicCalendarService),
  );
  app.use(
    '/api/v1/helpdesk',
    createHelpdeskRouter(
      auth,
      createHelpdeskService(
        createHelpdeskRepository(prisma),
        notifications.notifier,
      ),
    ),
  );
  app.use('/api/v1/settings', createSettingsRouter(auth, prisma));
  app.use('/api/v1/audit-logs', createAuditLogsRouter(auth, prisma));
  app.use('/api/v1/accreditation', createAccreditationRouter(auth, prisma));
  app.use('/api/v1/aishe', createAisheRouter(auth, prisma));
  app.use('/api/v1/cron', createCronCleanupRouter(prisma, env.CRON_SECRET));
  if (env.NODE_ENV === 'production' && existsSync(webDir)) {
    app.use(express.static(webDir, { index: false, maxAge: '1h' }));
    // Only registered SPA shell routes receive index.html (both GET and HEAD);
    // unknown paths and missing static/discovery files fall through to 404.
    app.use((req, res, next) => {
      if (
        (req.method !== 'GET' && req.method !== 'HEAD') ||
        req.path.startsWith('/api/') ||
        !isRegisteredSpaRoute(req.path)
      ) {
        return next();
      }
      res
        .set('Cache-Control', 'no-cache')
        .set('X-Robots-Tag', 'noindex, nofollow')
        .sendFile(join(webDir, 'index.html'));
    });
  }
  app.use((_req, res) => {
    res
      .status(404)
      .json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
  });
  app.use(errorHandler);
  return app;
}
