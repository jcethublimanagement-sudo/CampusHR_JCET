import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import bcrypt from 'bcrypt';
import { createApp } from '../src/app.js';
import { envSchema } from '../src/config/env.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import type { NotificationRepository } from '../src/modules/notifications/notifications.repository.js';
import type { EmailService } from '../src/modules/email/email.service.js';
import { createNotificationService } from '../src/modules/notifications/notifications.service.js';
import { createOnDutyService } from '../src/modules/on-duty/on-duty.service.js';
import type {
  OnDutyRecord,
  OnDutyRepository,
} from '../src/modules/on-duty/on-duty.repository.js';
import { DEFAULT_INSTITUTION_SETTINGS } from '../src/modules/settings/settings.schema.js';
import { createMemoryAuthRepository } from './fakes.js';

test('notification service obeys live emailAlerts and inAppNotifications toggles from settings', async () => {
  const createdInApp: string[][] = [];
  const sentEmails: string[] = [];
  const deferred: Array<Promise<unknown>> = [];
  let prefs = { emailAlerts: false, inAppNotifications: true };

  const service = createNotificationService(
    {
      async createEach(alerts: Array<{ userId: string }>) {
        createdInApp.push(alerts.map(({ userId }) => userId));
      },
      async emailsOfUsers(userIds: string[]) {
        return userIds.map((id: string) => ({ id, email: `${id}@jcet.test` }));
      },
      async usersWithRole() {
        return [];
      },
      async userOfEmployee() {
        return 'u-1';
      },
      async list() {
        return [];
      },
      async find() {
        return null;
      },
      async unread() {
        return 0;
      },
      async exists() {
        return true;
      },
      async markRead() {},
      async markAllRead() {},
      async activeUsers() {
        return [];
      },
      async findDepartment() {
        return null;
      },
      async audit() {},
    } as unknown as NotificationRepository,
    {
      isConfigured: () => true,
      async send() {
        return { id: '1' };
      },
      async sendPasswordReset() {
        return { id: '1' };
      },
      async sendCode() {
        return { id: '1' };
      },
      async sendNotification(to) {
        sentEmails.push(to);
        return { id: '1' };
      },
      async sendNotifications() {},
    },
    async () => prefs,
    (work) => deferred.push(work),
  );

  await service.sendDirect('u-1', {
    kind: 'leave.approved',
    title: 'Hello',
    body: 'World',
  });
  assert.equal(createdInApp.length, 1);
  assert.equal(sentEmails.length, 0, 'emailAlerts=false must suppress emails');

  prefs = { emailAlerts: true, inAppNotifications: false };
  await service.sendDirect('u-2', {
    kind: 'leave.approved',
    title: 'Hello',
    body: 'World',
  });
  assert.equal(
    createdInApp.length,
    1,
    'inAppNotifications=false must suppress in-app row',
  );
  await Promise.all(deferred);
  assert.deepEqual(sentEmails, ['u-2@jcet.test']);

  await service.sendDirect('u-3', {
    kind: 'circular.published',
    title: 'Hello',
    body: 'World',
  });
  await Promise.all(deferred);
  assert.equal(sentEmails.length, 1, 'ordinary notices stay in the app');
});

test('a large group is emailed in batches, not one by one', async () => {
  const deferred: Array<Promise<unknown>> = [];
  const batches: number[] = [];
  const ids = Array.from({ length: 250 }, (_, index) => `u${index}`);
  const { notifier } = createNotificationService(
    {
      async userIdsWhere() {
        return ids;
      },
      async createEach() {},
      async emailsOfUsers() {
        return ids.map((id) => ({ id, email: `${id}@jcet.test` }));
      },
    } as unknown as NotificationRepository,
    {
      isConfigured: () => true,
      async sendNotifications(alerts: unknown[]) {
        batches.push(alerts.length);
      },
    } as unknown as EmailService,
    undefined,
    (work) => deferred.push(work),
  );
  await notifier.notifyUsers(
    {},
    { kind: 'circular.published', title: 'Hello', body: 'World' },
    { email: true },
  );
  await Promise.all(deferred);
  assert.deepEqual(batches, [250]);
});

test('group emails go out one at a time after the reply, past a failure', async () => {
  const deferred: Array<Promise<unknown>> = [];
  const sent: string[] = [];
  let open = 0;
  let mostOpen = 0;
  const { notifier } = createNotificationService(
    {
      async userIdsWhere() {
        return ['a', 'b', 'c'];
      },
      async createEach() {},
      async emailsOfUsers(ids: string[]) {
        return ids.map((id) => ({ id, email: `${id}@jcet.test` }));
      },
    } as unknown as NotificationRepository,
    {
      isConfigured: () => true,
      async sendNotification(to: string) {
        mostOpen = Math.max(mostOpen, ++open);
        await new Promise((resolve) => setTimeout(resolve, 5));
        open -= 1;
        if (to.startsWith('b')) throw new Error('mailbox full');
        sent.push(to);
        return { id: to };
      },
    } as unknown as EmailService,
    undefined,
    (work) => deferred.push(work),
  );
  await notifier.notifyUsers(
    {},
    { kind: 'circular.published', title: 'Hello', body: 'World' },
    { email: true },
  );
  assert.equal(deferred.length, 1);
  assert.deepEqual(sent, [], 'the reply does not wait for email');
  await Promise.all(deferred);
  assert.deepEqual(sent, ['a@jcet.test', 'c@jcet.test']);
  assert.equal(mostOpen, 1);
});

test('on-duty apply and approval exclude calendar holidays when AcademicCalendarService is wired', async () => {
  const empId = randomUUID();
  const hodId = randomUUID();
  const reqId = randomUUID();
  let stored: OnDutyRecord | null = null;
  let creditedDates: string[] = [];

  const repo: OnDutyRepository = {
    async list() {
      return { rows: [], total: 0 };
    },
    async getMetrics() {
      return {
        total: 0,
        pending: 0,
        recommended: 0,
        approved: 0,
        rejected: 0,
        valuation: 0,
      };
    },
    async update() {
      return stored!;
    },
    async findEmployee() {
      return {
        id: empId,
        employeeCode: 'JCET-CSE-010',
        firstName: 'Kiran',
        lastName: 'Rao',
        departmentId: 1,
        department: { id: 1, code: 'CSE', name: 'CSE' },
        designation: {
          id: 1,
          name: 'Assistant Professor',
          category: 'TEACHING' as const,
        },
      };
    },
    async hodReviewers() {
      return []; // Goes straight to RECOMMENDED for Principal approval
    },
    async headIds() {
      return [];
    },
    async create(data) {
      const record: OnDutyRecord = {
        id: reqId,
        employeeId: empId,
        category: data.category ?? 'FDP_WORKSHOP',
        title: data.title,
        description: data.description,
        venue: data.venue,
        startDate: data.startDate as Date,
        endDate: data.endDate as Date,
        totalDays: data.totalDays,
        status: (data.status as OnDutyRecord['status']) ?? 'RECOMMENDED',
        hodReviewedById: null,
        hodReviewedAt: null,
        hodReviewedBy: null,
        hodNote: null,
        finalApprovedById: null,
        finalApprovedAt: null,
        finalApprovedBy: null,
        finalNote: null,
        attachmentUrl: null,
        attachmentName: null,
        attendanceCertificateUrl: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        employee: {
          id: empId,
          employeeCode: 'JCET-CSE-010',
          firstName: 'Kiran',
          lastName: 'Rao',
          departmentId: 1,
          department: { id: 1, code: 'CSE', name: 'CSE' },
          designation: {
            id: 1,
            name: 'Assistant Professor',
            category: 'TEACHING',
          },
        },
      };
      stored = record;
      return record;
    },
    async findById() {
      return stored;
    },
    async transition(_id, _fromStatus, update, attendance) {
      if (!stored) return null;
      if (attendance) {
        creditedDates = attendance.dates.map((d) =>
          d.toISOString().slice(0, 10),
        );
      }
      stored = {
        ...stored,
        status: (update.status as OnDutyRecord['status']) ?? stored.status,
      };
      return stored;
    },
  };

  // Tuesday 2026-11-17 is a Public Holiday in the Academic Calendar
  let calendarLookups = 0;
  const calendar = {
    async getWorkingDatesBetween() {
      calendarLookups += 1;
      return ['2026-11-16', '2026-11-18'].map(
        (day) => new Date(`${day}T00:00:00Z`),
      );
    },
  };

  const service = createOnDutyService(repo, undefined, calendar);
  const created = await service.apply(
    { scope: 'own', userId: randomUUID(), employeeId: empId, departmentId: 1 },
    {
      category: 'FDP_WORKSHOP',
      title: 'IEEE Workshop',
      description: 'Presenting research paper at IEEE workshop',
      venue: 'Bengaluru',
      startDate: '2026-11-16', // Mon
      endDate: '2026-11-18', // Wed (Tue is holiday)
    },
  );
  assert.equal(created.totalDays, 2, 'Holiday on 2026-11-17 must be excluded');
  assert.equal(calendarLookups, 1, 'one lookup per range, not one per day');

  await assert.rejects(
    service.apply(
      {
        scope: 'own',
        userId: randomUUID(),
        employeeId: empId,
        departmentId: 1,
      },
      {
        category: 'FDP_WORKSHOP',
        title: 'Endless workshop',
        description: 'A range far beyond any real duty',
        venue: 'Bengaluru',
        startDate: '0001-01-01',
        endDate: '9999-12-31',
      },
    ),
    /cannot exceed 366 days/,
  );
  assert.equal(calendarLookups, 1, 'oversized ranges never reach the database');

  await service.review(
    {
      scope: 'all',
      userId: hodId,
      employeeId: null,
      departmentId: null,
    },
    created.id,
    { decision: 'APPROVE' },
  );
  assert.deepEqual(creditedDates, ['2026-11-16', '2026-11-18']);
});

test('settings GET overlays live workload thresholds & academic year, PATCH syncs WorkloadThreshold, and /api/v1/cron/cleanup purges stale auth rows', async (t) => {
  const upsertedThresholds: Array<{
    designationId: number;
    maxHours: number;
  }> = [];
  let deletedSessions = 0;
  let deletedChallenges = 0;
  let deletedThrottles = 0;
  let policyCopyFails = false;
  let remindersFail = false;
  let policyCopies = 0;
  let reminderRuns = 0;

  const adminId = randomUUID();
  const { repo: authRepo } = createMemoryAuthRepository([
    {
      id: adminId,
      email: 'admin@jcet.test',
      passwordHash: await bcrypt.hash('test-password-123', 4),
      status: 'ACTIVE',
      authVersion: 0,
      role: 'Super Admin',
      permissions: ['settings.manage.all'],
    },
  ]);

  const prisma = {
    institutionConfig: {
      async findUnique() {
        return null;
      },
      async upsert(args: { create: { settings: unknown } }) {
        return {
          id: 'default',
          settings: args.create.settings,
          updatedAt: new Date('2026-12-23T00:00:00Z'),
        };
      },
    },
    designation: {
      async findMany() {
        return [
          {
            id: 1,
            name: 'Assistant Professor',
            workload: { minHours: 14, maxHours: 19 },
          },
          {
            id: 2,
            name: 'Associate Professor',
            workload: { minHours: 12, maxHours: 15 },
          },
          {
            id: 3,
            name: 'Professor',
            workload: { minHours: 10, maxHours: 13 },
          },
        ];
      },
    },
    workloadThreshold: {
      async upsert(args: {
        where: { designationId: number };
        update: { maxHours: number };
      }) {
        upsertedThresholds.push({
          designationId: args.where.designationId,
          maxHours: args.update.maxHours,
        });
        return {};
      },
    },
    academicYear: {
      async findFirst() {
        return {
          name: '2026-27',
          // Latest start first, as the query orders them.
          semesters: [
            { name: 'Even Semester 2027', isCurrent: false },
            { name: 'Odd Semester 2026', isCurrent: true },
          ],
        };
      },
    },
    auditLog: {
      async create() {
        return {};
      },
    },
    async $transaction(work: (tx: unknown) => Promise<unknown>) {
      return work({
        async $executeRaw() {
          if (policyCopyFails) throw new Error('copy failed');
          policyCopies += 1;
          return 12;
        },
        auditLog: {
          async create() {
            return {};
          },
        },
      });
    },
    user: {
      // The reminders look for HR Admins first; with none they send nothing.
      async findMany() {
        reminderRuns += 1;
        if (remindersFail) throw new Error('reminders failed');
        return [];
      },
    },
    refreshSession: {
      async deleteMany() {
        deletedSessions = 14;
        return { count: 14 };
      },
    },
    passwordResetChallenge: {
      async deleteMany() {
        deletedChallenges = 5;
        return { count: 5 };
      },
    },
    passwordResetThrottle: {
      async deleteMany() {
        deletedThrottles = 3;
        return { count: 3 };
      },
    },
    accountRequest: {
      async deleteMany() {
        return { count: 2 };
      },
    },
  } as unknown as PrismaClient;

  const env = envSchema.parse({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://localhost/test',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
    CORS_ORIGIN: 'http://localhost:5173',
    CRON_SECRET: 'cron-secret-at-least-16-chars',
  });

  const server = createApp(env, {
    prisma,
    authRepository: authRepo,
  }).listen(0, '127.0.0.1');

  try {
    await once(server, 'listening');
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}/api/v1`;
    const loginRes = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@jcet.test',
        password: 'test-password-123',
      }),
    });
    assert.equal(loginRes.status, 200);
    const { accessToken: adminToken } = (await loginRes.json()) as {
      accessToken: string;
    };

    // GET /settings overlays live DB thresholds & active academic year/semester
    const getRes = await fetch(`${base}/settings`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(getRes.status, 200);
    const getBody = (await getRes.json()) as {
      data: typeof DEFAULT_INSTITUTION_SETTINGS;
    };
    assert.equal(getBody.data.hrRules.workloadAssistantProf, 19);
    assert.equal(getBody.data.hrRules.workloadAssociateProf, 15);
    assert.equal(getBody.data.hrRules.workloadProfessor, 13);
    assert.equal(getBody.data.general.academicYear, '2026-27');
    assert.equal(getBody.data.general.currentSemester, 'Odd Semester 2026');

    // PATCH /settings syncs only the WorkloadThreshold rows that changed
    const patchRes = await fetch(`${base}/settings`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...DEFAULT_INSTITUTION_SETTINGS,
        hrRules: {
          ...DEFAULT_INSTITUTION_SETTINGS.hrRules,
          workloadAssistantProf: 20,
          workloadAssociateProf: 16,
          workloadProfessor: 13, // unchanged
        },
      }),
    });
    assert.equal(patchRes.status, 200);
    assert.deepEqual(upsertedThresholds, [
      { designationId: 1, maxHours: 20 },
      { designationId: 2, maxHours: 16 },
    ]);

    // Cron cleanup rejects bad auth and purges stale auth rows on valid CRON_SECRET
    const unauthCron = await fetch(`${base}/cron/cleanup`);
    assert.equal(unauthCron.status, 401);

    const wrongCron = await fetch(`${base}/cron/cleanup`, {
      headers: { Authorization: 'Bearer wrong-secret' },
    });
    assert.equal(wrongCron.status, 401);

    const okCron = await fetch(`${base}/cron/cleanup`, {
      headers: { Authorization: 'Bearer cron-secret-at-least-16-chars' },
    });
    assert.equal(okCron.status, 200);
    const cronBody = (await okCron.json()) as {
      status: string;
      purged: Record<string, number>;
      policiesCreated: number;
      remindersSent: number;
    };
    assert.equal(cronBody.status, 'ok');
    assert.equal(cronBody.policiesCreated, 12);
    assert.equal(cronBody.remindersSent, 0);
    assert.deepEqual(cronBody.purged, {
      refreshSessions: 14,
      passwordResetChallenges: 5,
      passwordResetThrottles: 3,
      unverifiedAccountRequests: 2,
    });
    assert.equal(deletedSessions + deletedChallenges + deletedThrottles, 22);

    // A failed policy copy is reported, but the purge has already run.
    policyCopyFails = true;
    deletedSessions = 0;
    t.mock.method(console, 'error', () => {});
    const failedCron = await fetch(`${base}/cron/cleanup`, {
      headers: { Authorization: 'Bearer cron-secret-at-least-16-chars' },
    });
    assert.equal(failedCron.status, 500);
    assert.equal(deletedSessions, 14);
    assert.equal(reminderRuns, 2, 'reminders still go out');

    // Failed reminders are reported too, and the policies are still copied.
    policyCopyFails = false;
    remindersFail = true;
    const failedReminders = await fetch(`${base}/cron/cleanup`, {
      headers: { Authorization: 'Bearer cron-secret-at-least-16-chars' },
    });
    assert.equal(failedReminders.status, 500);
    assert.equal(policyCopies, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('GET /api/v1/app-version exposes minimum mobile version and optional HTTPS APK download URL', async () => {
  const env = envSchema.parse({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://localhost/test',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
    CORS_ORIGIN: 'http://localhost:5173',
    MIN_MOBILE_VERSION: '1.1.0',
    MOBILE_APK_URL: 'https://campushr-jcet.vercel.app/downloads/campushr.apk',
  });
  const server = createApp(env, {
    prisma: {} as PrismaClient,
    authRepository: createMemoryAuthRepository().repo,
  }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/v1/app-version`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      data: {
        minMobileVersion: '1.1.0',
        downloadUrl: 'https://campushr-jcet.vercel.app/downloads/campushr.apk',
      },
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('the daily job answers 503 and does nothing without CRON_SECRET', async () => {
  const env = envSchema.parse({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://localhost/test',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
    CORS_ORIGIN: 'http://localhost:5173',
  });
  // Any database call on this empty client would answer 500 instead.
  const server = createApp(env, {
    prisma: {} as PrismaClient,
    authRepository: createMemoryAuthRepository().repo,
  }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const res = await fetch(
      `http://127.0.0.1:${addr.port}/api/v1/cron/cleanup`,
      { headers: { Authorization: 'Bearer cron-secret-at-least-16-chars' } },
    );
    assert.equal(res.status, 503);
    const body = (await res.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'CRON_DISABLED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
