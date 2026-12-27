// Sessions, notification links, corrections, exam duty and the account menu.
// Start the web app first, then run: node checks/web-session-links.smoke.js
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  apiUrl,
  checkPassword,
  checkUser,
  facultyUser,
  mockAuthApi,
} from './mock-api.js';

const require = createRequire(import.meta.url);
const bundled = join(
  homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright',
);
const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE ||
    (existsSync(bundled) ? bundled : 'playwright'),
);
const base = process.env.PREVIEW_URL || 'http://localhost:5173';
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_EXECUTABLE ||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});

const json = (route, status, body) =>
  route.fulfill({
    status,
    json: body,
    headers: {
      'Access-Control-Allow-Origin': base,
      'Access-Control-Allow-Credentials': 'true',
    },
  });
const failure = (code, message = code) => ({ error: { code, message } });
const meta = (total, limit = 50) => ({ total, page: 1, limit, totalPages: 1 });
const withPermissions = (user, permissions, extra = {}) => ({
  ...user,
  ...extra,
  permissions: [...user.permissions, ...permissions],
});
const reached = (url) => url.pathname + url.search;

async function signIn(page, email) {
  await page
    .locator('#identifier, input[name="identifier"]')
    .first()
    .fill(email);
  await page.locator('input[name="password"]').fill(checkPassword);
  await page.locator('button[type="submit"]').click();
}

async function sessionSurvivesFailures(page) {
  const state = await mockAuthApi(page, base);
  let refresh = 'down';
  let refreshes = 0;
  await page.route(`${apiUrl}/auth/refresh`, (route) => {
    refreshes++;
    if (refresh === 'offline') return route.abort();
    if (refresh === 'down') return json(route, 503, failure('UNAVAILABLE'));
    return route.fallback();
  });
  let expired = false;
  await page.route(`${apiUrl}/notifications**`, (route) =>
    expired ? json(route, 401, failure('UNAUTHENTICATED')) : route.fallback(),
  );

  // First load with the server down: a retry, not the sign-in page.
  await page.goto(`${base}/leave?tab=requests&request=abc`);
  await page.getByText('Your sign-in could not be checked').waitFor();
  refresh = 'up';
  await page.getByRole('button', { name: 'Try again' }).click();

  // Signing in keeps the whole link.
  await page.waitForURL('**/login');
  await signIn(page, checkUser.email);
  await page.waitForURL((url) => url.pathname === '/leave');
  assert.equal(reached(new URL(page.url())), '/leave?tab=requests&request=abc');

  // A renewal that cannot reach the server keeps the person signed in.
  await page.goto(`${base}/dashboard`);
  await page.locator('.profile-trigger').waitFor();
  refresh = 'offline';
  expired = true;
  const before = refreshes;
  const link = page.locator('a[href="/notifications"]').first();
  await link.click();
  await page.waitForURL('**/notifications');
  await page.waitForTimeout(1_500);
  assert.ok(refreshes > before, 'an expired token must try to renew');
  assert.equal(new URL(page.url()).pathname, '/notifications');
  assert.ok(await page.locator('.profile-trigger').isVisible());

  // The server's refusal does end the session.
  refresh = 'up';
  state.user = undefined;
  await page.waitForURL('**/login', { timeout: 15_000 });

  // The next person never sees the previous person's cached rows.
  expired = false;
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(`${apiUrl}/notifications**`, async (route) => {
    await held;
    return route.fallback();
  });
  await signIn(page, facultyUser.email);
  await page.locator('.notification-trigger').waitFor();
  assert.equal(await page.locator('.notification-count').count(), 0);
  release();
}

async function offlineLogout(page) {
  const state = await mockAuthApi(page, base);
  state.user = checkUser;
  let offline = true;
  const calls = [];
  await page.route(`${apiUrl}/auth/*`, (route) => {
    calls.push(route.request().url().split('/').pop());
    return offline && calls.at(-1) === 'logout'
      ? route.abort()
      : route.fallback();
  });
  await page.goto(`${base}/dashboard`);
  await page.locator('.profile-trigger').click();
  await page.getByRole('menuitem', { name: 'Logout' }).click();
  await page.getByText(/server could not be reached/).waitFor();
  await page.waitForURL('**/login');
  assert.ok(state.user, 'the server session is still open');
  // Still offline: stays signed out.
  await page.reload();
  await page.locator('input[name="password"]').waitFor();
  assert.ok(state.user);
  offline = false;
  calls.length = 0;
  await page.goto(`${base}/dashboard`);
  await page.waitForURL('**/login');
  assert.equal(calls[0], 'logout');
  assert.ok(!calls.includes('refresh'));
  assert.equal(state.user, undefined);
}

async function accountMenu(page) {
  const state = await mockAuthApi(page, base);
  state.user = facultyUser;
  await page.goto(`${base}/dashboard`);
  await page.locator('.profile-trigger').click();
  assert.equal(
    await page.getByRole('menuitem', { name: 'Settings' }).count(),
    0,
  );
  await page.getByRole('menuitem', { name: 'Use dark theme' }).click();
  assert.ok(await page.locator('html.dark').count());
  await page.reload();
  await page.locator('.profile-trigger').waitFor();
  assert.ok(await page.locator('html.dark').count(), 'theme is restored');
}

const person = (n) => ({
  id: `20000000-0000-4000-8000-00000000000${n}`,
  employeeCode: `CHECK-${n}`,
  firstName: 'Fixture',
  lastName: `Person ${n}`,
  departmentId: 1,
  department: { id: 1, code: 'CSE', name: 'Computer Science' },
  designation: { id: 1, name: 'Professor', category: 'TEACHING' },
});
const correction = (n, employee, extra = {}) => ({
  id: `30000000-0000-4000-8000-00000000000${n}`,
  employeeId: employee.id,
  date: '2026-12-21T00:00:00.000Z',
  requestedStatus: 'PRESENT',
  requestedCheckIn: '2026-12-21T03:30:00.000Z',
  requestedCheckOut: null,
  reason: `Fixture reason ${n}`,
  status: 'PENDING',
  createdAt: '2026-12-21T05:00:00.000Z',
  updatedAt: '2026-12-21T05:00:00.000Z',
  employee,
  ...extra,
});

async function corrections(page) {
  const state = await mockAuthApi(page, base);
  const me = person(1);
  state.user = withPermissions(
    checkUser,
    ['attendance_correction.approve.all', 'attendance_correction.request.own'],
    { employeeId: me.id },
  );
  let pending = [
    correction(1, me),
    correction(2, person(2), { canDecide: false }),
    correction(3, person(3)),
    correction(4, person(4), { canDecide: true }),
    correction(5, person(5)),
  ];
  let down = true;
  await page.route(`${apiUrl}/attendance?**`, (route) =>
    json(route, 200, { data: [], meta: { ...meta(0), totalPages: 1 } }),
  );
  await page.route(`${apiUrl}/attendance/corrections**`, (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'PATCH') {
      pending = pending.filter(({ id }) => !url.pathname.endsWith(id));
      return json(route, 200, { data: correction(3, person(3)) });
    }
    const employeeId = url.searchParams.get('employeeId');
    const limit = Number(url.searchParams.get('limit'));
    if (employeeId) {
      assert.equal(employeeId, me.id);
      const mine = [
        correction(1, me),
        correction(9, me, { status: 'REJECTED', reviewNote: 'Wrong day' }),
      ];
      return json(route, 200, { data: mine, meta: meta(2) });
    }
    if (down) return json(route, 403, failure('FORBIDDEN'));
    return json(route, 200, {
      data: pending.slice(0, limit),
      meta: meta(pending.length, limit),
    });
  });

  // The notification link opens the drawer, which says when it failed.
  await page.goto(`${base}/attendance?view=corrections`);
  const drawer = page.getByRole('dialog');
  await drawer.getByText('Correction requests could not be loaded.').waitFor();
  assert.equal(await drawer.getByText('All caught up').count(), 0);
  down = false;
  await drawer.getByRole('button', { name: 'Try again' }).click();
  await drawer.getByText('5 Pending').waitFor();
  // Not on one's own request, nor where the server says no.
  const approve = drawer.getByRole('button', { name: 'Approve' });
  assert.equal(await approve.count(), 3);
  await approve.first().click();
  await drawer.getByText('4 Pending').waitFor();
  assert.equal(await approve.count(), 2, 'the queue stays complete');
  await approve.first().click();
  await drawer.getByText('3 Pending').waitFor();
  assert.equal(await approve.count(), 1);
  await page.keyboard.press('Escape');
  await page.waitForURL((url) => url.search === '');

  const mine = page.getByRole('region', { name: 'My correction requests' });
  await mine.getByText('Reviewer’s note: Wrong day').waitFor();
  assert.equal(
    await mine.getByRole('button', { name: /^Cancel request/ }).count(),
    1,
  );
}

const duty = (n, employee, extra = {}) => ({
  id: `40000000-0000-4000-8000-00000000000${n}`,
  employeeId: employee.id,
  employee,
  category: 'OTHER',
  title: `Fixture duty ${n}`,
  description: 'Fixture',
  venue: 'Fixture hall',
  startDate: '2026-12-21T00:00:00.000Z',
  endDate: '2026-12-21T00:00:00.000Z',
  totalDays: 1,
  status: 'PENDING',
  reviewAs: null,
  attachmentUrl: null,
  attendanceCertificateUrl: null,
  ...extra,
});

async function punchTwice(page) {
  const state = await mockAuthApi(page, base);
  const me = person(1);
  state.user = withPermissions(
    checkUser,
    ['attendance.read.own', 'attendance.check_in.own'],
    { employeeId: me.id },
  );
  const day = new Date().toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });
  let today = null;
  const punches = [];
  await page.route(`${apiUrl}/attendance/today**`, (route) =>
    json(route, 200, { data: today }),
  );
  await page.route(`${apiUrl}/attendance/punch**`, (route) => {
    punches.push(route.request().postDataJSON());
    today = {
      id: '80000000-0000-4000-8000-000000000001',
      employeeId: me.id,
      date: `${day}T00:00:00.000Z`,
      checkIn: new Date().toISOString(),
      checkOut: null,
      status: 'PRESENT',
      source: 'WEB',
      notes: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      employee: { ...me, departmentId: me.department.id },
    };
    return json(route, 200, { data: today });
  });
  const questions = [];
  page.on('dialog', (dialog) => {
    questions.push(dialog.message());
    void dialog.dismiss();
  });
  await page.goto(`${base}/attendance`);
  await page.getByRole('button', { name: 'Punch In' }).click();
  await page.getByRole('button', { name: 'Punch Out' }).click();
  assert.equal(questions.length, 1, 'a quick punch out is asked about');
  assert.deepEqual(punches, [{ source: 'WEB', action: 'CHECK_IN', date: day }]);
}

async function onDutyLinks(page) {
  const state = await mockAuthApi(page, base);
  const me = person(1);
  state.user = withPermissions(
    checkUser,
    [
      'on_duty.read.department',
      'on_duty.approve.department',
      'on_duty.apply.own',
    ],
    { employeeId: me.id, role: 'HOD' },
  );
  const mine = duty(1, me, { status: 'RECOMMENDED' });
  const theirs = duty(2, person(2), { reviewAs: 'RECOMMEND' });
  const approved = [
    duty(3, me, { status: 'APPROVED' }),
    duty(4, person(2), { status: 'APPROVED' }),
  ];
  const views = [];
  await page.route(`${apiUrl}/on-duty**`, (route) => {
    const url = new URL(route.request().url());
    const one = [mine, theirs].find(({ id }) => url.pathname.endsWith(id));
    if (one) return json(route, 200, { data: one });
    const view = url.searchParams.get('view');
    views.push(view);
    const rows = { 'my-requests': [], 'approvals-queue': [theirs] }[view];
    return json(route, 200, {
      data: rows ?? [theirs, ...approved],
      metrics: {
        total: 1,
        pending: 1,
        recommended: 0,
        approved: 0,
        rejected: 0,
      },
      meta: { page: 1, pageSize: 50, total: view === 'all' ? 120 : 1 },
    });
  });
  // One's own request, although it is not among the listed rows.
  await page.goto(`${base}/on-duty?request=${mine.id}`);
  const row = page.locator('tr[aria-current="true"]');
  await row.getByText('Fixture duty 1').waitFor();
  assert.deepEqual([...new Set(views)], ['my-requests']);
  // Recommended requests can still be cancelled by their owner only.
  assert.equal(
    await row.getByRole('button', { name: 'Cancel request' }).count(),
    1,
  );
  await page.getByRole('button', { name: /Approvals/ }).click();
  await page.getByText('Fixture duty 2').waitFor();
  assert.equal(views.at(-1), 'approvals-queue');
  assert.equal(
    await page.getByRole('button', { name: 'Cancel request' }).count(),
    0,
  );
  await page.getByRole('button', { name: 'All requests' }).click();
  await page.getByText('Page 1 of 3 (120 requests)').waitFor();
  // A certificate is added by the owner only.
  await page.getByText('Fixture duty 3').waitFor();
  await page.getByText('Fixture duty 4').waitFor();
  const certificate = page.getByRole('button', { name: 'Upload Certificate' });
  assert.equal(await certificate.count(), 1);
  assert.equal(
    await page
      .locator('tr', { hasText: 'Fixture duty 3' })
      .getByRole('button', { name: 'Upload Certificate' })
      .count(),
    1,
  );

  // Deciding a linked request stays on the approvals tab.
  await page.goto(`${base}/on-duty?request=${theirs.id}`);
  await page.getByRole('button', { name: 'Scrutinize' }).click();
  await page.getByRole('dialog').locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.search === '?tab=approvals-queue');
}

async function examDuty(page) {
  const state = await mockAuthApi(page, base);
  const me = person(1);
  state.user = withPermissions(
    checkUser,
    ['exam_duty.read.all', 'exam_duty.manage.all'],
    { employeeId: me.id },
  );
  const examSession = {
    id: '50000000-0000-4000-8000-000000000001',
    name: 'Fixture exam',
    academicYear: '2026-27',
    status: 'ACTIVE',
    startDate: '2027-01-04T00:00:00.000Z',
    endDate: '2027-01-16T00:00:00.000Z',
  };
  const examDuty = (n, faculty, extra) => ({
    id: `60000000-0000-4000-8000-00000000000${n}`,
    sessionId: examSession.id,
    // Far ahead: a duty in the past cannot be swapped.
    date: '2099-01-04T00:00:00.000Z',
    sessionTime: 'MORNING',
    reportingTime: '09:00 AM',
    roomId: 7,
    room: { id: 7, name: 'Room 101' },
    facultyId: faculty.id,
    faculty,
    role: 'INVIGILATOR',
    status: 'ASSIGNED',
    ...extra,
  });
  let allot;
  let swap;
  await page.route(`${apiUrl}/timetable/rooms`, (route) =>
    json(route, 200, {
      data: [
        { id: 7, name: 'Room 101', kind: 'CLASSROOM' },
        { id: 8, name: 'Room 102', kind: 'CLASSROOM' },
      ],
    }),
  );
  await page.route(`${apiUrl}/exam-duty/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/sessions')) {
      return json(route, 200, { data: [examSession] });
    }
    if (path.endsWith('/swap-colleagues')) {
      const { id, employeeCode, department } = person(3);
      return json(route, 200, {
        data: [{ id, employeeCode, name: 'Fixture Person 3', department }],
      });
    }
    if (path.endsWith('/auto-allot')) {
      allot = route.request().postDataJSON();
      return json(route, 200, {
        data: { allottedCount: 1, duties: [], unallocatedRoomIds: [8] },
      });
    }
    if (path.endsWith('/swap-request')) {
      swap = route.request().postDataJSON();
      return json(route, 200, { data: {} });
    }
    return json(route, 200, {
      data: [
        examDuty(1, me),
        examDuty(2, person(2), {
          status: 'SWAP_REQUESTED',
          swapWithFacultyId: person(3).id,
          swapWithFaculty: person(3),
          swapReason: 'Fixture clash',
        }),
      ],
    });
  });
  await page.goto(`${base}/exam-duty`);
  await page.getByText('Reason: Fixture clash').waitFor();
  await page.getByText(/Take over:.*CHECK-3/).waitFor();

  await page.getByRole('button', { name: 'Fair Auto-Allot' }).click();
  // The form starts on the exam's first day and stays inside the exam.
  const examDate = page.getByLabel('Exam Date');
  assert.equal(await examDate.inputValue(), '2027-01-04');
  assert.equal(await examDate.getAttribute('max'), '2027-01-16');
  await page.getByLabel('Session Time').selectOption('AFTERNOON');
  assert.equal(
    await page.getByLabel('Reporting Time').inputValue(),
    '01:30 PM',
  );
  await page.getByRole('checkbox', { name: 'Room 101' }).check();
  await page.getByRole('checkbox', { name: 'Room 102' }).check();
  await page.getByRole('button', { name: 'Run Allotment' }).click();
  await page.getByText(/Rooms still without staff: Room 102/).waitFor();
  assert.deepEqual(allot.roomIds, [7, 8]);

  await page.getByRole('button', { name: 'Request Swap' }).click();
  const submit = page.getByRole('button', { name: 'Submit Swap Request' });
  assert.ok(await submit.isDisabled(), 'a swap needs a colleague');
  await page.getByLabel('Colleague to take this duty').selectOption({
    label: 'Fixture Person 3 (CHECK-3 · CSE)',
  });
  await page.getByLabel('Reason for Swap').fill('Fixture reason');
  await submit.click();
  await page.getByText(/Swap request submitted/).waitFor();
  assert.equal(swap.swapWithFacultyId, person(3).id);
}

async function workAndAudit(page) {
  const state = await mockAuthApi(page, base);
  const me = person(1);
  state.user = withPermissions(
    checkUser,
    [
      'work_assignment.read.all',
      'work_assignment.assign.all',
      'audit_log.read.all',
    ],
    { employeeId: me.id },
  );
  const task = {
    id: '70000000-0000-4000-8000-000000000001',
    title: 'Fixture task',
    description: 'Fixture',
    category: 'OTHER',
    priority: 'NORMAL',
    status: 'ASSIGNED',
    assignedById: 'x',
    assignedToId: me.id,
    dueDate: '2026-12-28T11:30:00.000Z',
  };
  const given = {
    ...task,
    id: '70000000-0000-4000-8000-000000000002',
    title: 'Fixture mistake',
    assignedById: checkUser.id,
    assignedToId: person(2).id,
  };
  await page.route(`${apiUrl}/work-assignments/${given.id}/cancel`, (route) => {
    assert.equal(route.request().method(), 'POST');
    given.status = 'CANCELLED';
    return json(route, 200, { data: given });
  });
  await page.route(
    (url) =>
      url.href.startsWith(`${apiUrl}/work-assignments`) &&
      !url.pathname.endsWith('/cancel'),
    (route) =>
      json(
        route,
        200,
        new URL(route.request().url()).pathname.endsWith(task.id)
          ? { data: task }
          : {
              data: route.request().url().includes('assigned-by-me')
                ? [given]
                : [],
              total: 0,
              metrics: {
                assigned: 0,
                inProgress: 0,
                submitted: 0,
                completed: 0,
              },
            },
      ),
  );
  await page.goto(`${base}/work-assignments?assignment=${task.id}`);
  await page
    .locator('[aria-current="true"]', { hasText: task.title })
    .waitFor();
  await page.getByRole('button', { name: 'Start Work' }).waitFor();
  await page.getByRole('button', { name: 'Assign Work' }).click();
  assert.match(
    await page.getByLabel('Submission Deadline').inputValue(),
    /T17:00$/,
  );
  await page.goto(`${base}/work-assignments?view=assigned-by-me`);
  const cancel = page.getByRole('button', { name: 'Cancel work' });
  await cancel.click();
  const confirm = page.getByRole('dialog');
  await confirm.getByText('This cannot be undone.').waitFor();
  await confirm.getByRole('button', { name: 'Cancel work' }).click();
  await page.getByText('Work cancelled.').waitFor();
  await page.getByText('Cancelled', { exact: true }).waitFor();
  assert.equal(await cancel.count(), 0, 'cancelled work has no Cancel button');

  let refused = 0;
  let query;
  let allowed = false;
  await page.route(`${apiUrl}/audit-logs**`, (route) => {
    query = new URL(route.request().url()).searchParams;
    if (!allowed) {
      refused++;
      return json(route, 403, failure('FORBIDDEN'));
    }
    return json(route, 200, {
      data: [],
      meta: { ...meta(6000, 40), totalPages: 150, resources: [] },
    });
  });
  await page.goto(`${base}/audit-logs`);
  await page.getByText('Could not load audit logs.').waitFor({ timeout: 900 });
  assert.equal(refused, 1, 'a refusal is not retried');
  allowed = true;
  await page.getByLabel('From', { exact: true }).fill('2026-11-01');
  await page.getByText(/saves only the newest 5,000/).waitFor();
  assert.equal(query.get('from'), '2026-11-01');
}

async function missingScript(page) {
  const state = await mockAuthApi(page, base);
  state.user = checkUser;
  await page.goto(`${base}/dashboard`);
  await page.locator('.profile-trigger').waitFor();
  await page.route(/DepartmentsPage[^/]*$/, (route) => route.abort());
  await page.locator('a[href="/departments"]').first().click();
  await page.getByRole('heading', { name: 'CampusHR was updated' }).waitFor();
  assert.equal(await page.getByText(/dynamically imported/i).count(), 0);
}

const checks = {
  sessionSurvivesFailures,
  offlineLogout,
  accountMenu,
  corrections,
  punchTwice,
  onDutyLinks,
  examDuty,
  workAndAudit,
  missingScript,
};
const only = process.argv[2];
let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  if (only && only !== name) continue;
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    // A built site's worker would hide requests from the fake API.
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  try {
    await check(page);
    console.log(`ok ${name}`);
  } catch (error) {
    failed++;
    console.error(`not ok ${name}`, error);
    if (process.env.SHOTS) {
      await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
    }
  }
  await context.close();
}
await browser.close();
process.exitCode = failed ? 1 : 0;
