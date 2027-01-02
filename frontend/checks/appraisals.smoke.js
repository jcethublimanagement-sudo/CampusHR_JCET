// The Appraisals page as a teacher, an HOD, the Principal and HR.
// Needs the /appraisals route.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import {
  academicYears,
  apiUrl,
  facultyUser,
  mockAppraisal,
  mockAuthApi,
  mockEmployees,
} from './mock-api.js';

const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_EXECUTABLE ||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const base = process.env.PREVIEW_URL || 'http://localhost:5173';
const evidence =
  process.env.APPRAISAL_EVIDENCE ||
  mkdtempSync(join(tmpdir(), 'campushr-appraisals-'));

const [head, asha] = mockEmployees;
const [pastYear] = academicYears;
const login = (role, employeeId, grants) => ({
  ...facultyUser,
  role,
  employeeId,
  permissions: [
    ...facultyUser.permissions,
    'academic_calendar.read.all',
    ...grants,
  ],
});
const teacher = login('Faculty', asha.id, [
  'appraisal.submit.own',
  'appraisal.read.own',
]);
const hod = login('HOD', head.id, [
  'appraisal.submit.own',
  'appraisal.read.department',
  'appraisal.review.department',
]);
const principal = login('Principal', null, [
  'appraisal.read.all',
  'appraisal.review.all',
]);
const hr = login('HR Admin', null, ['appraisal.read.all']);

const selfReport = {
  courses: [
    {
      subject: 'Database Management Systems',
      classesPlanned: 48,
      classesHeld: 46,
      feedback: 4.2,
    },
  ],
  department: 'Ran the project fair.\nLab in-charge.',
  institute: 'Admissions desk.',
  society: '',
};
const result = {
  marks: {
    teaching: 21.5,
    feedback: 21,
    department: 16,
    institute: 8,
    society: 6,
  },
  total: 72.5,
  outOf: 90,
  note: 'Steady work.',
  confidentialScore: 8.5,
  confidentialNote: 'Private words.',
  totalOutOf100: 81,
};

try {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const state = await mockAuthApi(page, base);
  let failing = false;
  const sent = [];
  await page.route(`${apiUrl}/appraisals**`, (route) => {
    const request = route.request();
    if (!['OPTIONS', 'GET'].includes(request.method())) sent.push(request);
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
  const button = (name, scope = page) =>
    scope.getByRole('button', { name, exact: true });
  const shot = async (name) => {
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 900 });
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
          fullPage: true,
        });
      }
      await page.evaluate(() =>
        document.documentElement.classList.remove('dark'),
      );
    }
    await page.setViewportSize({ width: 375, height: 812 });
  };
  /** Tabs through `scope`: focus stays visible and targets are 44px high. */
  const tabThrough = async (scope, stops) => {
    for (let i = 0; i < stops; i++) {
      await page.keyboard.press('Tab');
      const stop = await scope.evaluate((el) => {
        const active = document.activeElement;
        const style = getComputedStyle(active);
        // A checkbox is small, but its label beside it is a full target.
        const target =
          active.getAttribute('role') === 'checkbox'
            ? document.querySelector(`label[for="${active.id}"]`)
            : active;
        return {
          name: active.id || active.textContent.trim(),
          inside: el.contains(active),
          height: target.getBoundingClientRect().height,
          visible: style.boxShadow !== 'none' || style.outlineStyle !== 'none',
        };
      });
      assert.ok(stop.inside, `focus left at ${stop.name}`);
      assert.ok(stop.height >= 44, `${stop.name} is ${stop.height}px high`);
      assert.ok(stop.visible, `${stop.name} shows no focus`);
    }
  };

  // --- Teacher: start, fill, save, submit.
  state.user = teacher;
  await page.goto(`${base}/appraisals`);
  await page.getByText('No appraisals yet').waitFor();
  await shot('mine-empty');
  await button('Start an appraisal').press('Enter');
  const startDialog = page.getByRole('dialog', { name: 'Start an appraisal' });
  await startDialog.getByText('Choose a year', { exact: true }).waitFor();
  await button('Start', startDialog).press('Enter');
  await startDialog.getByText('Choose a year.').waitFor();
  assert.equal(sent.length, 0);
  await startDialog.getByLabel('Academic year').press('Enter');
  await page.getByRole('option', { name: /2026-27/ }).press('Enter');
  await shot('start');
  await button('Start', startDialog).press('Enter');
  await page.getByRole('heading', { name: '2026-27' }).waitFor();

  await button('Submit for review').press('Enter');
  for (const message of [
    'Enter the subject name.',
    'Enter the classes planned.',
    'Enter the classes held.',
    'Enter the feedback for at least one subject.',
  ])
    await page.getByText(message).waitFor();
  await shot('form-errors');
  await page.getByLabel('Subject 1', { exact: true }).focus();
  await tabThrough(page.locator('form'), 9);

  await page.getByLabel('Subject 1', { exact: true }).fill('Data Structures');
  await page.getByLabel('Classes planned').fill('48');
  await page.getByLabel('Classes held').fill('46');
  await page.getByLabel('Feedback out of 5').fill('5.5');
  await button('Save draft').press('Enter');
  await page.getByText('Enter a number from 0 to 5.').waitFor();
  await page.getByLabel('Feedback out of 5').fill('4.2');
  await button('Add a subject').press('Enter');
  await page.getByLabel('Subject 2', { exact: true }).waitFor();
  await page.getByLabel(/^Department work/).fill('Ran the project fair.');

  // Leaving with unsaved work asks first.
  await button('All appraisals').press('Enter');
  const leave = page.getByRole('dialog', { name: 'Leave without saving?' });
  await button('Keep editing', leave).press('Enter');
  await leave.waitFor({ state: 'hidden' });

  // A refused save keeps what was typed.
  failing = true;
  await button('Save draft').press('Enter');
  await page.getByText('The server said no.').waitFor();
  failing = false;
  await button('Save draft').press('Enter');
  await page.getByText('Draft saved.').waitFor();
  const saved = sent.filter((r) => r.method() === 'PATCH').at(-1);
  assert.deepEqual(saved.postDataJSON().selfReport, {
    courses: [
      {
        subject: 'Data Structures',
        classesPlanned: 48,
        classesHeld: 46,
        feedback: 4.2,
      },
    ],
    department: 'Ran the project fair.',
    institute: '',
    society: '',
  });

  // Changed on another device: nothing is overwritten.
  const [own] = state.appraisals;
  own.updatedAt = new Date(Date.parse(own.updatedAt) + 60_000).toISOString();
  own.selfReport = { ...own.selfReport, institute: 'Typed elsewhere.' };
  await page.getByLabel(/^Work for society/).fill('Blood donation camp.');
  await button('Save draft').press('Enter');
  await page.getByText(/changed since you opened it/).waitFor();
  await shot('form-conflict');
  await button('Load latest and replace what I typed').press('Enter');
  await page.waitForFunction(
    () =>
      document.querySelector('#appraisal-institute').value ===
      'Typed elsewhere.',
  );

  await page.getByLabel(/^Work for society/).fill('Village visit.');
  await button('Submit for review').press('Enter');
  const confirm = page.getByRole('dialog', { name: 'Submit your appraisal?' });
  await confirm
    .getByText(
      /This academic year ends on 30 Jun 2099; records after today will not be included/,
    )
    .waitFor();
  await shot('submit');
  await button('Submit', confirm).press('Enter');
  await page.getByText('Waiting for HOD').waitFor();
  assert.equal(own.selfReport.society, 'Village visit.', 'saved, then sent');
  assert.equal(await page.locator('form').count(), 0);
  await shot('submitted');

  // Sent back: the note is shown and it can no longer be deleted.
  Object.assign(own, { status: 'DRAFT', returnNote: 'Add your lab classes.' });
  await page.reload();
  await page.getByText('Add your lab classes.').waitFor();
  assert.equal(await button('Delete draft').count(), 0);
  await shot('returned');

  // A draft for another year can be deleted.
  await button('All appraisals').press('Enter');
  await button('Start an appraisal').press('Enter');
  await startDialog.getByText('Choose a year', { exact: true }).waitFor();
  await startDialog.getByLabel('Academic year').press('Enter');
  await page.getByRole('option').first().waitFor();
  assert.equal(await page.getByRole('option').count(), 1, 'one per year');
  await page.getByRole('option', { name: /2025-26/ }).press('Enter');
  await button('Start', startDialog).press('Enter');
  await button('Delete draft').press('Enter');
  const removal = page.getByRole('dialog', { name: 'Delete this draft?' });
  await button('Delete draft', removal).press('Enter');
  await page.getByText('Draft deleted.').waitFor();
  await page.getByRole('button', { name: 'Continue 2026-27' }).waitFor();
  assert.equal(state.appraisals.length, 1);

  // --- HOD: review in the dialog.
  state.appraisals = [
    mockAppraisal(asha, pastYear, {
      status: 'PENDING_HOD',
      submittedAt: '2026-07-10T05:00:00.000Z',
      selfReport,
    }),
  ];
  const [row] = state.appraisals;
  state.user = hod;
  await page.goto(`${base}/appraisals?tab=team`);
  await page.getByText('Asha Patil').waitFor();
  await page.getByLabel('Academic year').press('Enter');
  await page.getByRole('option', { name: '2025-26' }).press('Enter');
  await page.getByText('3 teachers have not started for this year.').waitFor();
  await shot('team');
  const openReview = button('Review Asha Patil, 2025-26');
  await openReview.press('Enter');
  const review = page.getByRole('dialog', { name: 'Asha Patil' });
  await review
    .getByText('46 of 48 classes held · feedback 4.2 out of 5')
    .waitFor();
  await review.getByText(/Student feedback gives 21 out of 25/).waitFor();
  await button('Send to Principal', review).press('Enter');
  assert.equal(await review.getByText('Enter a mark.').count(), 5);
  await shot('review-errors');
  await review.getByLabel(/^Teaching/).focus();
  await tabThrough(review, 9);
  await review.getByLabel(/^Teaching/).fill('25.5');
  await review.getByText('Enter 0 to 25, in halves.').waitFor();
  await review.getByLabel(/^Teaching/).fill('21.5');
  await review.getByLabel(/^Department work/).fill('16');
  await review.getByLabel(/^College work/).fill('8');
  await review.getByLabel(/^Work for society/).fill('6');
  await review.getByLabel(/^Confidential mark/).fill('8.5');
  await review.getByLabel(/^Confidential note/).fill('Private words.');
  await page.keyboard.press('Escape');
  const discard = page.getByRole('dialog', { name: 'Close without sending?' });
  await button('Keep editing', discard).press('Enter');
  failing = true;
  await button('Send to Principal', review).press('Enter');
  await review.getByText('The server said no.').waitFor();
  failing = false;
  await button('Send to Principal', review).press('Enter');
  await review.waitFor({ state: 'hidden' });
  assert.deepEqual(sent.at(-1).postDataJSON(), {
    updatedAt: sent.at(-1).postDataJSON().updatedAt,
    withoutHod: false,
    action: 'COMPLETE',
    marks: { teaching: 21.5, department: 16, institute: 8, society: 6 },
    note: '',
    confidentialScore: 8.5,
    confidentialNote: 'Private words.',
  });

  // --- Principal: over the HOD needs the tick; then with the HOD's marks.
  Object.assign(row, { status: 'PENDING_HOD' });
  state.user = principal;
  await page.goto(`${base}/appraisals`);
  await page.getByText('No appraisals match these filters').waitFor();
  await button('Show all').press('Enter');
  await openReview.press('Enter');
  await button('Send back instead', review).press('Enter');
  await button('Send back', review).press('Enter');
  await review.getByText('Say what needs to change.').waitFor();
  await review.getByLabel('What needs to change?').fill('Add lab classes.');
  const before = sent.length;
  await button('Send back', review).press('Enter');
  await review.getByText('Confirm this to go ahead without the HOD.').waitFor();
  assert.equal(sent.length, before);
  await shot('return');
  await review.getByLabel(/The HOD has not reviewed this yet/).press('Space');
  await button('Send back', review).press('Enter');
  await review.waitFor({ state: 'hidden' });
  assert.equal(sent.at(-1).postDataJSON().withoutHod, true);
  await page.getByText('Sent back', { exact: true }).waitFor();

  Object.assign(row, { status: 'PENDING_PRINCIPAL', hodReview: result });
  await page.reload();
  await openReview.press('Enter');
  await review.getByText('Total with confidential report').waitFor();
  await button('Start from the HOD’s marks', review).press('Enter');
  assert.equal(await review.getByLabel(/^Teaching/).inputValue(), '21.5');
  await shot('review-principal');
  await button('Complete appraisal', review).press('Enter');
  await review.waitFor({ state: 'hidden' });
  row.finalReview = result;

  // --- HR and the teacher see the open marks only.
  for (const [user, name] of [
    [hr, 'View Asha Patil, 2025-26'],
    [teacher, 'View 2025-26'],
  ]) {
    state.user = user;
    await page.goto(`${base}/appraisals`);
    await button(name).press('Enter');
    await page.getByRole('heading', { name: 'Final marks' }).waitFor();
    assert.equal(await page.getByText(/onfidential|Private words/).count(), 0);
  }
  await shot('final');

  failing = true;
  await page.reload();
  const retry = page.getByRole('button', { name: 'Try again' });
  await retry.waitFor({ timeout: 30000 });
  await shot('load-error');
  failing = false;
  await retry.press('Enter');
  await page.getByRole('heading', { name: 'Final marks' }).waitFor();

  state.user = facultyUser;
  await page.goto(`${base}/appraisals`);
  await page.getByText('You don’t have access to this page').waitFor();

  assert.deepEqual(pageErrors, []);
  console.log(`Appraisals page passed. Screenshots: ${evidence}`);
} finally {
  await browser.close();
}
