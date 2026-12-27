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
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_EXECUTABLE ||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const base = process.env.PREVIEW_URL || 'http://localhost:5173';
try {
  const page = await browser.newPage({
    viewport: { width: 375, height: 850 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(15000);
  const state = await mockAuthApi(page, base);
  state.user = {
    ...checkUser,
    permissions: [
      ...checkUser.permissions,
      ...[
        'academic_calendar.read',
        'academic_calendar.manage',
        'circular.read',
        'circular.manage',
        'recruitment.read',
        'recruitment.manage',
        'exam_duty.read',
        'exam_duty.manage',
        'work_assignment.read',
        'work_assignment.assign',
        'on_duty.read',
      ].map((permission) => `${permission}.all`),
      'on_duty.apply.own',
    ],
  };
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const paths = [];
  page.on('request', (request) => paths.push(new URL(request.url()).pathname));
  for (const [path, opener, heading, field] of [
    [
      'onboarding',
      'Add Selected Candidate',
      'Add Selected Candidate',
      /First Name/,
    ],
    ['exam-duty', 'New Exam', 'Create New Examination Schedule', /Exam Title/],
    ['circulars', 'Publish Circular', 'Publish Official Circular', /Title/],
    [
      'work-assignments',
      'Assign Work',
      'Delegate Work to Faculty',
      /Task Title/,
    ],
    [
      'academic-calendar',
      'Date-Range Entry',
      'Date-Range Calendar Entry',
      /Start Date/,
    ],
    ['on-duty', /Apply for On.Duty/, /Apply for Official On.Duty/, /Title/],
  ]) {
    console.log(`Checking ${path}`);
    await page.goto(`${base}/${path}`, { waitUntil: 'domcontentloaded' });
    const trigger = page.getByRole('button', { name: opener });
    await trigger.press('Enter');
    const dialog = page.getByRole('dialog', { name: heading });
    await dialog.getByLabel(field).first().waitFor();
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab');
      assert.ok(
        await dialog.evaluate((el) => el.contains(document.activeElement)),
      );
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () => document.activeElement?.tagName === 'BUTTON',
    );
    assert.equal(
      await trigger.evaluate((el) => document.activeElement === el),
      true,
    );
  }

  for (const route of ['attendance']) {
    await page.goto(`${base}/${route}`);
    const fields = page.locator(
      'main [data-slot="input"]:visible, main [data-slot="select-trigger"]:visible',
    );
    await fields.first().waitFor();
    for (const width of [375, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 850 });
      assert.ok((await fields.count()) > 1, `expected ${route} filters`);
      for (const field of await fields.all()) {
        const bounds = await field.boundingBox();
        assert.ok(bounds && bounds.height >= 44, `${route} touch target is under 44px at ${width}px`);
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1, `${route} filter is clipped at ${width}px`);
      }
    }
  }
  await page.setViewportSize({ width: 375, height: 850 });

  let submissions = 0;
  let requestBody;
  let releaseResponse;
  const responseGate = new Promise((resolve) => {
    releaseResponse = resolve;
  });
  await page.route(`${apiUrl}/academic-calendar`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    submissions++;
    requestBody = route.request().postDataJSON();
    await responseGate;
    return route.fulfill({
      status: 422,
      headers: {
        'Access-Control-Allow-Origin': base,
        'Access-Control-Allow-Credentials': 'true',
      },
      json: { error: { message: 'Calendar entry needs a correction.' } },
    });
  });
  await page.goto(`${base}/academic-calendar`, {
    waitUntil: 'domcontentloaded',
  });
  await page.getByRole('button', { name: 'Add Event / Holiday' }).click();
  const editor = page.getByRole('dialog', { name: 'Add Calendar Entry' });
  const title = editor.getByLabel(/Title \/ Name/);
  await title.fill('QA only');
  await editor.getByLabel('Date *').fill('2026-11-02');
  const save = editor.getByRole('button', { name: 'Save Entry' });
  await save.click();
  await editor.locator('form[aria-busy="true"]').waitFor();
  assert.equal(await save.isDisabled(), true);
  await title.press('Enter');
  releaseResponse();
  await editor
    .getByRole('alert')
    .filter({ hasText: 'needs a correction' })
    .waitFor();
  assert.equal(await title.inputValue(), 'QA only');
  assert.equal(submissions, 1);
  assert.equal(requestBody?.title, 'QA only');
  assert.ok(paths.every((path) => !path.includes('/api/v1/api/v1')));
  assert.deepEqual(pageErrors, []);
  console.log(
    'Six workflow dialogs: named fields, Tab containment, Escape and restored focus. Calendar: one submission, accessible retry feedback and preserved draft.',
  );
} finally {
  await browser.close();
}
