// The Training page as a non-teaching login. Needs the /training route.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { apiUrl, facultyUser, mockAuthApi } from './mock-api.js';

const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_EXECUTABLE ||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const base = process.env.PREVIEW_URL || 'http://localhost:5173';
const evidence =
  process.env.TRAINING_EVIDENCE ||
  mkdtempSync(join(tmpdir(), 'campushr-training-'));

try {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const state = await mockAuthApi(page, base);
  const user = {
    ...facultyUser,
    role: 'Non-Teaching Staff',
    permissions: [...facultyUser.permissions, 'academic_record.manage.own'],
  };
  state.user = user;
  let failing = false;
  const requests = [];
  await page.route(`${apiUrl}/academic-records/**`, (route) => {
    if (route.request().method() !== 'OPTIONS') requests.push(route.request());
    return failing
      ? route.fulfill({
          status: 400,
          headers: {
            'Access-Control-Allow-Origin': base,
            'Access-Control-Allow-Credentials': 'true',
          },
          json: { error: { code: 'CHECK', message: 'The server said no.' } },
        })
      : route.fallback();
  });
  const addIsFocused = () =>
    page.waitForFunction(
      () => document.activeElement?.textContent?.trim() === 'Add training',
    );
  const shot = async (name) => {
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 812 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        `${name} overflows at ${width}px`,
      );
      for (const dark of [false, true]) {
        await page.evaluate(
          (on) => document.documentElement.classList.toggle('dark', on),
          dark,
        );
        await page.screenshot({
          path: join(
            evidence,
            `${name}-${width}-${dark ? 'dark' : 'light'}.png`,
          ),
        });
      }
      await page.evaluate(() =>
        document.documentElement.classList.remove('dark'),
      );
    }
    await page.setViewportSize({ width: 375, height: 812 });
  };

  await page.goto(`${base}/training`);
  await page.getByText('No training recorded yet').waitFor();
  await page.getByRole('heading', { level: 1, name: 'Training' }).waitFor();
  await shot('empty');

  // Every message is beside its field, and nothing is sent.
  const add = page.getByRole('button', { name: 'Add training' });
  await add.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add training' });
  const save = dialog.getByRole('button', { name: 'Save training' });
  await save.press('Enter');
  for (const message of [
    'Enter the course or workshop name.',
    'Enter who ran it.',
    'Choose how it was held.',
    'Enter the start date.',
    'Enter the end date.',
    'Enter a number above 0.',
  ])
    await dialog.getByText(message).waitFor();
  assert.equal(requests.filter((r) => r.method() === 'POST').length, 0);
  await shot('errors');

  // Tab stays inside the dialog and every stop is at least 44px high.
  await dialog.getByLabel('Course or workshop name').focus();
  for (let i = 0; i < 12; i++) {
    const stop = await dialog.evaluate((el) => ({
      inside: el.contains(document.activeElement),
      height: document.activeElement?.getBoundingClientRect().height ?? 0,
    }));
    assert.ok(stop.inside, 'focus left the dialog');
    assert.ok(stop.height >= 44, `a control is ${stop.height}px high`);
    await page.keyboard.press('Tab');
  }

  const title = 'Laboratory safety and first aid for technical staff';
  await dialog.getByLabel('Course or workshop name').fill(title);
  await dialog.getByLabel('Organised by').fill('VTU, Belagavi');
  await dialog.getByLabel('How it was held').press('Enter');
  await page
    .getByRole('option', { name: 'In person', exact: true })
    .press('Enter');
  await dialog.getByLabel('Start date').fill('0026-07-06');
  await dialog.getByText('Enter a year from 1950 on.').waitFor();
  await dialog.getByLabel('Start date').fill('2026-07-06');
  await dialog.getByLabel('End date').fill('2026-07-01');
  await dialog.getByLabel('Length').fill('6');
  await save.press('Enter');
  await dialog.getByText('must be on or after the start').waitFor();
  await dialog.getByLabel('End date').fill('2999-01-01');
  await dialog.getByText('only after it has finished').waitFor();
  await dialog.getByLabel('End date').fill('2026-07-10');
  await dialog
    .getByText('These dates cover 5 days. Enter 5 or less.')
    .waitFor();
  await dialog.getByLabel('Days or hours').press('Enter');
  await page.getByRole('option', { name: 'Hours' }).press('Enter');
  await dialog.getByText(/These dates cover/).waitFor({ state: 'hidden' });
  await dialog.getByLabel('Days or hours').press('Enter');
  await page.getByRole('option', { name: 'Days' }).press('Enter');
  await dialog.getByText(/These dates cover/).waitFor();
  await dialog.getByLabel('Length').fill('4.5');
  await dialog.getByLabel(/Certificate number/).fill('VTU/LS/118');

  // A refused save keeps what was typed.
  failing = true;
  await save.press('Enter');
  await dialog.getByRole('alert').getByText('The server said no.').waitFor();
  assert.equal(
    await dialog.getByLabel('Organised by').inputValue(),
    'VTU, Belagavi',
  );
  failing = false;
  await save.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  const sent = requests.filter((r) => r.method() === 'POST').at(-1);
  assert.deepEqual(sent.postDataJSON(), {
    title,
    organiser: 'VTU, Belagavi',
    mode: 'OFFLINE',
    startDate: '2026-07-06',
    endDate: '2026-07-10',
    duration: 4.5,
    durationUnit: 'DAYS',
    certificateNumber: 'VTU/LS/118',
  });
  assert.ok(sent.url().includes(facultyUser.employeeId));
  await page.getByText('Training added.').waitFor();
  await page.getByRole('heading', { name: title }).waitFor();
  await page.getByText(/4\.5 days · In person/).waitFor();
  await addIsFocused();
  await shot('list');

  const removeRow = page.getByRole('button', { name: `Remove ${title}` });
  const confirm = page.getByRole('dialog', { name: 'Remove this training?' });
  await removeRow.press('Enter');
  await confirm.waitFor();
  await shot('remove');
  failing = true;
  await confirm.getByRole('button', { name: 'Remove training' }).press('Enter');
  await confirm.getByRole('alert').getByText('The server said no.').waitFor();
  failing = false;
  await confirm.getByRole('button', { name: 'Remove training' }).press('Enter');
  await confirm.waitFor({ state: 'hidden' });
  await page.getByText('No training recorded yet').waitFor();
  await addIsFocused();

  failing = true;
  await page.reload();
  const retry = page.getByRole('button', { name: 'Try again' });
  await retry.waitFor({ timeout: 30000 });
  await shot('load-error');
  failing = false;
  await retry.press('Enter');
  await page.getByText('No training recorded yet').waitFor();

  state.user = { ...user, employeeId: null };
  await page.reload();
  await page.getByText('Your login is not linked to a staff record').waitFor();
  state.user = facultyUser;
  await page.reload();
  await page.getByText('You don’t have access to this page').waitFor();

  assert.deepEqual(pageErrors, []);
  console.log(`Training page passed. Screenshots: ${evidence}`);
} finally {
  await browser.close();
}
