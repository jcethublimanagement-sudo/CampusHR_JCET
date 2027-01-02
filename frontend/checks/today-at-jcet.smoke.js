import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { apiUrl, checkUser, facultyUser, mockAuthApi } from './mock-api.js';

const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_EXECUTABLE ||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const base = process.env.PREVIEW_URL || 'http://localhost:5173';
const evidence =
  process.env.TODAY_EVIDENCE ||
  mkdtempSync(join(tmpdir(), 'campushr-role-audit-'));
const roles = [
  {
    role: 'Admin',
    baseUser: checkUser,
    grants: ['document.read.all'],
    expected: ['Review leave requests', 'Employee administration'],
  },
  {
    role: 'Principal',
    baseUser: checkUser,
    grants: ['academic_calendar.read.all'],
    expected: [
      'Review institutional approvals',
      'Uncovered classes',
      'Academic deadlines',
    ],
  },
  {
    role: 'HOD',
    baseUser: facultyUser,
    grants: [
      'attendance.read.department',
      'substitution.read.department',
      'workload.read.department',
      'leave.approve.department',
      'attendance_correction.approve.department',
    ],
    expected: [
      'Faculty availability',
      'Department workload',
      'Uncovered classes',
      'Review leave requests',
    ],
  },
  {
    role: 'Faculty',
    baseUser: facultyUser,
    grants: ['work_assignment.read.own'],
    expected: [
      'Upcoming classes|Class in progress',
      'Your attendance',
      'Assigned work',
      'Leave and balances',
    ],
    prohibit: ['Operational reports', 'Uncovered classes'],
  },
  {
    role: 'Non-Teaching Staff',
    baseUser: facultyUser,
    grants: ['work_assignment.read.own', 'circular.read.all'],
    expected: [
      'Assigned responsibilities',
      'Campus announcements',
      'Your attendance',
    ],
    prohibit: ['Review leave requests', 'Employee administration'],
  },
];
try {
  for (const { role, baseUser, grants, expected, prohibit = [] } of roles) {
    const page = await browser.newPage({
      viewport: { width: 375, height: 900 },
      reducedMotion: 'reduce',
    });
    const state = await mockAuthApi(page, base);
    state.user = {
      ...baseUser,
      role,
      permissions: [...baseUser.permissions, ...grants],
    };
    const paths = [];
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('request', (request) => {
      if (request.url().startsWith(apiUrl)) paths.push(new URL(request.url()));
    });
    await page.route(`${apiUrl}/**`, (route) => {
      const path = new URL(route.request().url()).pathname.replace(
        '/api/v1/',
        '',
      );
      if (route.request().method() !== 'GET') return route.fallback();
      let data;
      if (path === 'academic-calendar/overview')
        data = {
          upcomingAcademicEvents: [
            { title: 'QA faculty council', date: '2026-12-15' },
          ],
        };
      else if (path === 'work-assignments')
        data = {
          data: [],
          total: 4,
          metrics: { assigned: 1, inProgress: 3, submitted: 0, completed: 0 },
        };
      else return route.fallback();
      return route.fulfill({
        headers: {
          'Access-Control-Allow-Origin': base,
          'Access-Control-Allow-Credentials': 'true',
        },
        json: data,
      });
    });
    await page.goto(`${base}/dashboard`);
    const today = page.getByRole('region', { name: 'Today at JCET' });
    for (const name of expected) {
      await today.getByRole('link', { name: new RegExp(name) }).waitFor();
    }
    for (const name of prohibit)
      assert.equal(
        await today.getByRole('link', { name: new RegExp(name) }).count(),
        0,
      );
    if (role === 'Faculty' || role === 'Non-Teaching Staff') {
      await today.getByText('4 to complete').waitFor();
      assert.ok(
        paths
          .filter((url) => url.pathname.endsWith('/work-assignments'))
          .every((url) => url.searchParams.get('view') === 'assigned-to-me'),
      );
      assert.ok(
        !paths.some((url) => url.pathname.includes('/reports/summary')),
      );
    }
    if (role === 'Principal')
      await today.getByText(/QA faculty council/).waitFor();
    const name = role.toLowerCase().replaceAll(' ', '-');
    await page.screenshot({ path: join(evidence, `${name}-375.png`) });
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        `${role} overflow at ${width}`,
      );
    }
    await page.screenshot({ path: join(evidence, `${name}-1280.png`) });
    assert.deepEqual(pageErrors, []);
    await page.close();
  }
  console.log(`Five role queues passed. Screenshots: ${evidence}`);
} finally {
  await browser.close();
}
