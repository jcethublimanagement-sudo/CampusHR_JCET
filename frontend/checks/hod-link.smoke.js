// The HOD link: creating it, using it, and approving with a head in place.
// Start the web app first, then run: node checks/hod-link.smoke.js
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
const token = 'a'.repeat(64);
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_EXECUTABLE ||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const reply = (route, status, body) =>
  route.fulfill({
    status,
    ...(body === undefined ? {} : { json: body }),
    headers: {
      'Access-Control-Allow-Origin': base,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type, authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    },
  });
const shot = (page, name) =>
  shots && page.screenshot({ path: join(shots, `${name}.png`) });
const noSideScroll = (page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );

/** Tabs until the control has focus, and checks that focus can be seen. */
async function tabReaches(page, name) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const found = await page.evaluate((wanted) => {
      const active = document.activeElement;
      if (active?.id !== wanted && !active?.textContent?.startsWith(wanted))
        return null;
      const style = getComputedStyle(active);
      return style.boxShadow !== 'none' || style.outlineStyle !== 'none';
    }, name);
    if (found !== null) return found;
  }
  return false;
}

async function hodFillsForm(page, width) {
  await mockAuthApi(page, base);
  const sent = [];
  let refusals = 0;
  await page.route(`${apiUrl}/auth/signup/**`, (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return reply(route, 204);
    const body = request.postDataJSON();
    if (request.url().endsWith('/hod-options'))
      return body.token === token
        ? reply(route, 200, {
            data: {
              enabled: true,
              departments: [{ id: 1, name: 'Computer Science' }],
              designations: [
                { id: 1, name: 'Professor', category: 'TEACHING' },
              ],
            },
          })
        : (refusals++,
          reply(route, 410, {
            error: { code: 'HOD_LINK_EXPIRED', message: 'Expired.' },
          }));
    sent.push(body);
    return reply(route, 202, { data: { requestId: 'r1', resendAfter: 0 } });
  });

  await page.goto(`${base}/create-account#hod=cut-short`);
  await page
    .getByRole('heading', { name: 'This HOD link doesn’t work' })
    .waitFor();
  await shot(page, `expired-${width}`);
  assert.equal(refusals, 1, 'a refused link is not asked about again');

  await page.goto('about:blank');
  await page.goto(`${base}/create-account#hod=${token}`);
  await page
    .getByRole('heading', { name: 'Create your HOD account' })
    .waitFor();
  await page.getByLabel('First name').fill('Meera');
  await page.getByLabel('Last name').fill('Joshi');
  await page.getByLabel('Email').fill('meera@example.test');
  await page.getByLabel('Phone').fill('9876543210');
  await page.getByLabel('Department', { exact: true }).click();
  await page.getByRole('option', { name: 'Computer Science' }).click();
  assert.equal(await page.getByLabel('Designation').count(), 0);
  await page
    .getByLabel('Password', { exact: true })
    .fill('Chosen-Password-123');
  await shot(page, `form-${width}`);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByRole('button', { name: 'Send a new code' }).click();
  await page.getByLabel('Code').waitFor();
  await page.waitForTimeout(300);
  assert.equal(sent.length, 2);
  assert.ok(
    sent.every((body) => body.hodToken === token),
    'a new code keeps the HOD link',
  );
  assert.ok(!('designationId' in sent[0]));
  assert.ok(await noSideScroll(page));
}

async function adminApproves(page, width) {
  const state = await mockAuthApi(page, base);
  state.user = checkUser;
  const cse = { id: 1, code: 'CSE', name: 'Computer Science' };
  const ece = { id: 2, code: 'ECE', name: 'Electronics' };
  const heads = ['11111111-1111-4111-8111-111111111111', 'JCET-CSE-001'];
  let head = {
    id: heads[0],
    employeeCode: heads[1],
    name: 'Ramesh Kulkarni',
    hasHodAccess: true,
  };
  const staff = { total: 2, teaching: 2, nonTeaching: 0 };
  await page.route(`${apiUrl}/departments`, (route) =>
    reply(route, 200, {
      data: [
        { ...cse, hod: head, staff },
        { ...ece, hod: null, staff },
      ],
    }),
  );
  const person = (id, firstName, more) => ({
    id,
    firstName,
    lastName: 'Joshi',
    email: `${firstName}@example.test`.toLowerCase(),
    phone: '9876543210',
    forHod: true,
    verifiedAt: '2026-12-27T10:00:00.000Z',
    department: cse,
    designation: { id: 1, name: 'Professor' },
    existingEmployee: null,
    possibleDuplicates: [],
    ...more,
  });
  const requests = [
    person('r1', 'Meera', {
      designation: { id: 0, name: 'Designation not chosen' },
    }),
    person('r2', 'Listed', {
      existingEmployee: {
        employeeCode: 'JCET-ECE-004',
        firstName: 'Listed',
        lastName: 'Joshi',
        status: 'ACTIVE',
        department: ece,
        designation: { name: 'Professor' },
      },
    }),
    person('r3', 'Ordinary', { forHod: false }),
  ];
  let link = null;
  const approvals = [];
  await page.route(`${apiUrl}/account-requests**`, handle);
  await page.route(`${apiUrl}/account-requests/**`, handle);
  function handle(route) {
    const request = route.request();
    const method = request.method();
    if (method === 'OPTIONS') return reply(route, 204);
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/signup'))
      return reply(route, 200, { data: { open: false, available: true } });
    if (path.endsWith('/hod-link')) {
      if (method === 'POST')
        link = { token, expiresAt: '2027-01-03T10:00:00.000Z' };
      if (method === 'DELETE') {
        link = null;
        return reply(route, 204);
      }
      return reply(route, 200, { data: link });
    }
    if (path.endsWith('/approve')) {
      approvals.push(request.postDataJSON());
      if (approvals.length === 1) {
        head = {
          ...head,
          id: '22222222-2222-4222-8222-222222222222',
          employeeCode: 'JCET-CSE-009',
          name: 'Sunita Patil',
          hasHodAccess: false,
        };
        return reply(route, 409, {
          error: { code: 'HOD_CHANGED', message: 'Sunita Patil is now head.' },
        });
      }
      return reply(route, 201, { data: { employeeCode: 'JCET-CSE-022' } });
    }
    return reply(route, 200, { data: requests });
  }

  await page.goto(`${base}/employees?requests=open`);
  await page.getByRole('button', { name: 'Create HOD link' }).click();
  assert.equal(
    await page.getByRole('textbox', { name: 'HOD link' }).inputValue(),
    `${base}/create-account#hod=${token}`,
  );
  await page.getByRole('button', { name: 'Copy link' }).click();
  assert.ok(await tabReaches(page, 'Turn off'));
  assert.ok(await tabReaches(page, 'Copy link'));
  await shot(page, `link-${width}`);

  await page.getByRole('button', { name: /^Meera Joshi/ }).click();
  const box = page.getByRole('checkbox', { name: /Make Meera Joshi HOD/ });
  assert.ok(await box.isChecked());
  const seen = page.getByText('Ramesh Kulkarni is head of this department now');
  await seen.waitFor();
  await box.scrollIntoViewIfNeeded();
  await shot(page, `approve-${width}`);
  assert.ok(await tabReaches(page, 'request-as-hod'));
  await page.keyboard.press('Space');
  assert.ok(!(await box.isChecked()));
  await page.keyboard.press('Space');
  assert.ok(await box.isChecked());
  await shot(page, `focus-${width}`);
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByText('Choose a designation.').waitFor();
  assert.equal(approvals.length, 0, 'the approver must choose the title');
  assert.equal(
    await page.evaluate(() => document.activeElement?.id),
    'request-designationId',
    'the empty box is brought into view',
  );
  await shot(page, `title-${width}`);
  await page.getByLabel('Designation').click();
  await page.getByRole('option', { name: 'Professor', exact: true }).click();
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByText('Sunita Patil is head of this department now').waitFor();
  assert.equal(approvals[0].replacesHodId, heads[0]);
  assert.equal(approvals[0].hodDepartmentId, cse.id);

  await page.getByRole('button', { name: 'All requests' }).click();
  await page.getByRole('button', { name: /^Listed Joshi/ }).click();
  await page.getByText('They asked to head Computer Science').waitFor();
  assert.ok(!(await page.getByRole('checkbox').isChecked()));
  await shot(page, `mismatch-${width}`);

  await page.getByRole('button', { name: 'All requests' }).click();
  await page.getByRole('button', { name: /^Ordinary Joshi/ }).click();
  await page.getByLabel('First name').waitFor();
  assert.equal(await page.getByRole('checkbox').count(), 0);
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByText('can now sign in as JCET-CSE-022').waitFor();
  assert.ok(!('asHod' in approvals[1]));

  await page.getByRole('button', { name: /Turn off the HOD link/ }).click();
  await page.getByRole('button', { name: 'Create HOD link' }).waitFor();
  assert.ok(await noSideScroll(page));
}

try {
  await Promise.all(
    [375, 1280].flatMap((width) =>
      [hodFillsForm, adminApproves].map(async (check) => {
        const context = await browser.newContext({
          viewport: { width, height: 860 },
          permissions: ['clipboard-read', 'clipboard-write'],
        });
        const page = await context.newPage();
        await page.addInitScript((scheme) => {
          // about:blank has no storage.
          if (location.protocol !== 'about:')
            localStorage.setItem('campushr-color-scheme', scheme);
        }, process.env.SCHEME || 'light');
        page.setDefaultTimeout(15_000);
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        try {
          await check(page, width);
        } catch (error) {
          await shot(page, `FAILED-${check.name}-${width}`);
          throw error;
        }
        assert.deepEqual(errors, []);
        console.log(`ok ${check.name} at ${width}px`);
      }),
    ),
  );
} finally {
  await browser.close();
}
