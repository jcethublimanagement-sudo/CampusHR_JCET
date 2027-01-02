// The leave policies list: readable at every width, and plain about approval.
// Start the web app first, then run: node checks/leave-types.smoke.js
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { apiUrl, checkUser, mockAuthApi } from './mock-api.js';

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
const shots = process.env.SHOTS;
const year = new Date().getFullYear();

const policy = (index, more) => ({
  id: `90000000-0000-4000-8000-0000000000${10 + index}`,
  policyYear: String(year),
  version: 1,
  description: null,
  appliesToAllCategories: false,
  employmentType: null,
  departmentId: null,
  leaveTypeId: null,
  annualEntitlement: 12,
  entitlementUnit: 'DAYS',
  carryForwardAllowed: false,
  carryForwardLimit: null,
  lapseAtYearEnd: true,
  halfDayAllowed: false,
  minimumNoticeDays: 1,
  maximumConsecutiveDays: 3,
  minimumServiceDays: null,
  attendanceStatus: 'ON_LEAVE',
  affectsTimetable: true,
  approvalStatus: 'AWAITING_APPROVAL',
  policyGroupId: null,
  policyGroup: null,
  active: true,
  effectiveFrom: `${year}-01-01T00:00:00.000Z`,
  effectiveTo: null,
  ...more,
});
// Out of order on purpose: the API sorts by code only.
const policies = [
  policy(1, {
    code: 'CL',
    name: 'Casual Leave (Non-Teaching Staff)',
    employeeCategory: 'NON_TEACHING',
    halfDayAllowed: true,
    description:
      'Casual Leave for non-teaching staff: 12 days baseline. Half-day rules subject to institutional confirmation.',
  }),
  policy(2, {
    code: 'CL',
    name: 'Casual Leave (Teaching Faculty)',
    employeeCategory: 'TEACHING',
    halfDayAllowed: true,
    description:
      'Casual Leave for teaching faculty: 12 days baseline. Half-day and break rules subject to institutional confirmation.',
  }),
  policy(3, {
    code: 'EL',
    name: 'Earned Leave (Teaching Faculty)',
    employeeCategory: 'TEACHING',
    annualEntitlement: 10,
    carryForwardAllowed: true,
    carryForwardLimit: 5,
    maximumConsecutiveDays: 15,
    approvalStatus: 'APPROVED',
    description:
      'Earned Leave for teaching faculty: 10 days a year. Unused days lapse on 31 December.',
  }),
  policy(4, {
    code: 'MATERNITY',
    name: 'Maternity Leave',
    employeeCategory: 'TEACHING',
    annualEntitlement: 182,
    entitlementUnit: 'CALENDAR_DAYS',
    maximumConsecutiveDays: null,
    minimumNoticeDays: 0,
    approvalStatus: 'DRAFT',
    active: false,
  }),
  policy(5, {
    code: 'ODE',
    name: 'Official / Examination Duty',
    employeeCategory: 'TEACHING',
    halfDayAllowed: true,
    minimumNoticeDays: 2,
    maximumConsecutiveDays: 6,
    attendanceStatus: 'ON_DUTY',
    description:
      'Official University Examination and Valuation duty (VTU valuation, invigilation squad). Attendance marked Official Duty.',
  }),
  policy(6, {
    code: 'RH',
    name: 'Restricted Holiday (Non-Teaching Staff)',
    employeeCategory: 'NON_TEACHING',
    annualEntitlement: 2,
    maximumConsecutiveDays: 1,
    attendanceStatus: 'RESTRICTED_HOLIDAY',
    description:
      'Restricted Holiday chosen from approved Academic Calendar Restricted Holiday Master.',
  }),
  policy(7, {
    code: 'SPL_ML',
    name: 'Special / Medical Leave (Non-Teaching Staff)',
    employeeCategory: 'NON_TEACHING',
    annualEntitlement: null,
    minimumNoticeDays: 0,
    maximumConsecutiveDays: 30,
    carryForwardAllowed: true,
    description:
      'Special Leave / Medical Leave for non-teaching staff. Medical certificate requirement subject to institutional confirmation.',
  }),
  policy(8, {
    code: 'VL',
    name: 'Vacation Leave (Non-Teaching Staff)',
    employeeCategory: 'NON_TEACHING',
    annualEntitlement: null,
    minimumNoticeDays: 7,
    maximumConsecutiveDays: 0,
    carryForwardAllowed: true,
    carryForwardLimit: 5,
    attendanceStatus: 'VACATION_LEAVE',
    active: false,
    description:
      'Vacation leave is not applicable to non-teaching operational staff by default.',
  }),
];

const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_EXECUTABLE ||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const reply = (route, body) =>
  route.fulfill({
    status: body ? 200 : 204,
    ...(body ? { json: body } : {}),
    headers: {
      'Access-Control-Allow-Origin': base,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type, authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    },
  });

async function check(page, name) {
  const state = await mockAuthApi(page, base);
  state.user = checkUser;
  let saved = policies;
  await page.route(`${apiUrl}/leave-policies**`, handle);
  await page.route(`${apiUrl}/leave-policies/**`, handle);
  function handle(route) {
    const request = route.request();
    if (request.method() === 'OPTIONS') return reply(route);
    const path = new URL(request.url()).pathname;
    if (request.method() === 'PATCH') {
      const id = path.split('/').at(-1);
      const changes = request.postDataJSON();
      saved = saved.map((p) => (p.id === id ? { ...p, ...changes } : p));
      return reply(route, { data: saved.find((p) => p.id === id) });
    }
    return reply(route, { data: path.endsWith('leave-policies') ? saved : [] });
  }
  const shot = (step, options) =>
    shots &&
    page.screenshot({ path: join(shots, `${name}-${step}.png`), ...options });

  await page.goto(`${base}/leave?tab=types`);
  await page
    .getByRole('button', { name: 'Configure Casual Leave (Teaching Faculty)' })
    .waitFor();
  await page.waitForTimeout(400);
  await shot('page', { fullPage: true });
  await page.mouse.wheel(0, 260);
  await page.waitForTimeout(200);
  await shot('scrolled');

  const noSideScroll = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
  assert.ok(await noSideScroll(), 'the page never scrolls sideways');
  const buttons = page.getByRole('button', { name: /^Configure / });
  const names = await buttons.evaluateAll((all) =>
    all.map((button) => button.getAttribute('aria-label')),
  );
  assert.equal(names.length, policies.length);
  assert.deepEqual(names.slice(0, 2), [
    'Configure Casual Leave (Teaching Faculty)',
    'Configure Casual Leave (Non-Teaching Staff)',
  ]);
  for (const button of await buttons.all()) {
    const box = await button.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width);
    assert.ok(box.height >= 44, 'large enough to tap');
  }

  assert.ok(
    page.viewportSize().width < 1280 ||
      (await page
        .getByRole('region', { name: 'Scrollable table' })
        .evaluate((el) => el.scrollWidth <= el.clientWidth)),
    'the whole table fits, so Configure never covers the status',
  );

  for (const [label, count] of [
    ['Awaiting approval', 6],
    ['Approved by JCET', 1],
    ['Draft', 1],
  ])
    assert.equal(
      await page
        .getByText(label, { exact: true })
        .filter({ visible: true })
        .count(),
      count,
      `policies marked "${label}"`,
    );

  const carry = page.getByText(/carry over|Carry-over limit/);
  assert.deepEqual(
    await carry.filter({ visible: true }).allTextContents(),
    ['Up to 5 unused days carry over'],
    'a leave without a quota has nothing to carry over',
  );

  // Approving a policy, by keyboard, takes it off the count.
  await page.getByText(`6 of 8 policies for ${year} are awaiting`).waitFor();
  await page.locator('#policy-workforce-filter').focus();
  const first = buttons.first();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab');
    if (await first.evaluate((el) => el === document.activeElement)) break;
  }
  assert.ok(
    await first.evaluate(
      (el) =>
        el === document.activeElement &&
        getComputedStyle(el).boxShadow !== 'none',
    ),
    'Configure is reached by Tab and shows it',
  );
  await shot('focus');
  await page.keyboard.press('Enter');
  await page.getByLabel('Institutional Approval').waitFor();
  await page.waitForTimeout(300);
  await shot('dialog');
  await page.getByLabel('Institutional Approval').click();
  await page.getByRole('option', { name: 'Approved by JCET' }).click();
  await page.getByRole('button', { name: 'Save Policy' }).click();
  await page.getByText(`5 of 8 policies for ${year} are awaiting`).waitFor();

  for (const tab of ['Balance adjustments', 'Duty mappings']) {
    await page.getByRole('tab', { name: tab }).click();
    await page.waitForTimeout(200);
    assert.ok(await noSideScroll());
    await shot(tab.split(' ')[0].toLowerCase());
  }
}

try {
  await Promise.all(
    [375, 768, 1024, 1280, 1440].flatMap((width) =>
      ['light', 'dark'].map(async (scheme) => {
        const name = `${width}-${scheme}`;
        const page = await browser.newPage({
          viewport: { width, height: 860 },
          reducedMotion: 'reduce',
        });
        await page.addInitScript(
          (value) => localStorage.setItem('campushr-color-scheme', value),
          scheme,
        );
        page.setDefaultTimeout(6_000);
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await check(page, name);
        assert.deepEqual(errors, []);
        console.log(`ok ${name}`);
      }),
    ),
  );
} finally {
  await browser.close();
}
