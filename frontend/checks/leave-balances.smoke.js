// Leave balances on the web: next year's leave when applying, the applicant's
// own figures when approving, and the year-end statement.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiUrl, checkUser, facultyUser, mockAuthApi } from './mock-api.js';

const require = createRequire(import.meta.url);
const bundled = join(
  homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright',
);
const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE ||
    (existsSync(bundled) ? bundled : 'playwright'),
);
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_EXECUTABLE || (existsSync(chrome) ? chrome : undefined),
});
const base = process.env.PREVIEW_URL || 'http://localhost:5173';
const evidence =
  process.env.LEAVE_EVIDENCE || mkdtempSync(join(tmpdir(), 'campushr-leave-'));
const THIS = new Date().getFullYear();
const NEXT = THIS + 1;
const type = (id, code, name) => ({
  id,
  code,
  name,
  yearlyQuota: 0,
  carryForwardMax: 0,
  allowHalfDay: true,
  active: true,
});
const CL = type(901, 'CL', 'Casual Leave');
const COMP = type(902, 'COMP_OFF', 'Compensatory Off');
const RETIRED = type(903, 'OLD', 'Not offered in any year');
const balance = (leaveType, year, entitled, more = {}) => ({
  leaveType,
  active: true,
  year,
  entitlementUnit: 'DAYS',
  entitled,
  carriedIn: 0,
  used: 0,
  pending: 0,
  remaining: entitled,
  allowHalfDay: true,
  ...more,
});

try {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const state = await mockAuthApi(page, base);
  const headers = {
    'Access-Control-Allow-Origin': base,
    'Access-Control-Allow-Credentials': 'true',
  };
  const answer = (route, json) => route.fulfill({ status: 200, headers, json });
  const get = (path, reply) =>
    page.route(`${apiUrl}/${path}`, (route) =>
      route.request().method() === 'OPTIONS' ? route.fallback() : reply(route),
    );
  const asked = [];
  let failing = false;
  await get('leave/types', (route) =>
    answer(route, { data: [CL, COMP, RETIRED] }),
  );
  await get('leave/balances?*', (route) => {
    const search = new URL(route.request().url()).searchParams;
    const year = Number(search.get('year'));
    const employeeId = search.get('employeeId');
    asked.push([employeeId, year]);
    if (failing) return route.fulfill({ status: 400, headers, json: {} });
    if (employeeId) {
      return answer(route, {
        data: [balance(COMP, year, 7, { used: 2, remaining: 5 })],
      });
    }
    return answer(route, {
      data:
        year === THIS
          ? [balance(CL, year, 12)]
          : [
              balance(CL, year, 3, { allowHalfDay: false }),
              balance(COMP, year, 1),
            ],
    });
  });

  // The server counts the days; these dates have no weekly off or holiday.
  await get('leave/preview?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const days =
      (Date.parse(query.get('endDate')) - Date.parse(query.get('startDate'))) /
        86_400_000 +
      1;
    return answer(route, { data: { days } });
  });

  // Applying ahead: a type set up for next year only is offered.
  state.user = facultyUser;
  await page.goto(`${base}/leave`);
  await page.getByRole('button', { name: 'Apply for leave' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#leave-type').click();
  assert.equal(await page.getByRole('option', { name: /OLD/ }).count(), 0);
  await page.getByRole('option', { name: /COMP_OFF/ }).click();
  await dialog.getByText(`${THIS} balance not ready yet`).waitFor();
  await dialog.locator('#leave-start').fill(`${NEXT}-03-10`);
  await dialog.getByText(`1 of 1 days left in ${NEXT}`).waitFor();

  // Too many days for that year's balance: said aloud, nothing sent.
  let sent;
  await get('leave/requests', (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 400, headers, json: {} });
  });
  await dialog.locator('#leave-end').fill(`${NEXT}-03-12`);
  await dialog.getByText('3 days of leave').waitFor();
  await dialog.locator('#leave-reason').fill('Worked on a Sunday');
  await dialog.getByRole('button', { name: 'Submit Leave Request' }).click();
  const alert = dialog.getByRole('alert');
  await alert.waitFor();
  assert.match(await alert.innerText(), /Only 1 day of Compensatory Off/);
  assert.equal(sent, undefined);
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await page.screenshot({ path: join(evidence, `apply-${width}.png`) });
  }
  await dialog.locator('#leave-end').fill(`${NEXT}-03-10`);
  await dialog.getByRole('button', { name: 'Submit Leave Request' }).click();
  await alert.waitFor();
  assert.equal(sent.startDate, `${NEXT}-03-10`);

  // Half days follow that year's policy.
  await dialog.locator('#leave-type').click();
  await page.getByRole('option', { name: /CL/ }).click();
  await dialog.getByText(`3 of 3 days left in ${NEXT}`).waitFor();
  assert.equal(await dialog.locator('#leave-session').count(), 0);
  await dialog.locator('#leave-start').fill(`${THIS}-03-10`);
  await dialog.locator('#leave-end').fill(`${THIS}-03-10`);
  await dialog.getByText(`12 of 12 days left in ${THIS}`).waitFor();
  await dialog.locator('#leave-session').waitFor();

  // Approving: the applicant's balance in the year the leave starts.
  const applicant = '5d9f2f6e-2f2b-4f0e-9d59-0c1f7c1e0a01';
  await get('leave/requests/ahead', (route) =>
    answer(route, {
      data: {
        id: 'ahead',
        employee: { id: applicant, employeeCode: 'X-1', name: 'Asha Patil' },
        department: { id: 1, code: 'CSE', name: 'Computer Science' },
        leaveType: COMP,
        startDate: `${NEXT}-01-08`,
        endDate: `${NEXT}-01-08`,
        halfDay: null,
        days: 1,
        reason: 'Worked on a Sunday',
        status: 'PENDING',
        approverRoles: ['HOD', 'HR Admin'],
        pendingRole: 'HR Admin',
        canDecide: true,
        decisions: [],
        createdAt: `${THIS}-12-20T10:00:00.000Z`,
      },
    }),
  );
  state.user = checkUser;
  asked.length = 0;
  await page.goto(`${base}/leave?tab=requests&request=ahead`);
  const box = page.getByRole('region', { name: 'Applicant Leave Balance' });
  await box.getByText('Remaining').waitFor();
  assert.match(
    (await box.innerText()).replace(/\s+/g, ' '),
    new RegExp(`\\(${NEXT}\\) Entitled 7 Used 2 Pending 0 Remaining 5`, 'i'),
  );
  assert.ok(asked.some(([id, year]) => id === applicant && year === NEXT));
  await page.screenshot({ path: join(evidence, 'approve.png') });
  failing = true;
  await page.reload();
  await box.getByRole('alert').waitFor();
  failing = false;
  await box.getByRole('button', { name: 'Try again' }).click();
  await box.getByText('Remaining').waitFor();

  // The year-end statement is the server's file, not one built here.
  const lapsing = {
    leaveTypeId: 901,
    leaveTypeCode: 'CL',
    leaveTypeName: 'Casual Leave',
    yearlyQuota: 12,
    carryForwardMax: 0,
    closingBalance: 5,
    carriedForward: 0,
    lapsed: 5,
    nextYearOpening: 12,
  };
  const summary = {
    fromYear: THIS - 1,
    toYear: THIS,
    rolledOverIds: ['done'],
    nothingLeft: false,
    policiesWithoutLimit: [],
    totalEmployees: 1,
    totalDaysCarriedForward: 0,
    totalDaysLapsed: 5,
    departmentSummaries: [
      {
        departmentCode: 'CSE',
        departmentName: 'Computer Science',
        employeeCount: 1,
        carriedForward: 0,
        lapsed: 5,
      },
    ],
    records: [
      {
        employeeId: applicant,
        employeeCode: 'X-1',
        name: 'Asha Patil',
        department: { id: 1, code: 'CSE', name: 'Computer Science' },
        joiningDate: '2020-01-01',
        balances: [lapsing],
      },
      {
        employeeId: 'done',
        employeeCode: 'X-2',
        name: 'Ravi Rao',
        department: { id: 2, code: 'ECE', name: 'Electronics' },
        joiningDate: '2020-01-01',
        balances: [lapsing],
      },
    ],
  };
  let shown = summary;
  await get('leave/rollover/preview?*', (route) =>
    answer(route, { data: shown }),
  );
  const csv = "Employee Code\r\n'=X";
  await get('leave/rollover/export?*', (route) =>
    route.fulfill({ status: 200, headers, contentType: 'text/csv', body: csv }),
  );
  await get('leave/rollover/execute', (route) =>
    answer(route, { data: { success: true, executedAt: '', summary } }),
  );
  await page.goto(`${base}/leave`);
  await page.getByRole('button', { name: /rollover/i }).click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV Statement' }).click(),
  ]);
  assert.equal(readFileSync(await file.path(), 'utf8'), csv);
  // One department is done: who is left is said before HR confirms.
  await page
    .getByText(
      `1 of 2 already rolled over into ${THIS}. This run will do 1. Still to do: CSE.`,
    )
    .waitFor();
  const done = page.getByText('Rolled over', { exact: true });
  assert.equal(await done.count(), 1);
  await page
    .getByRole('row', { name: /Ravi Rao/ })
    .filter({ has: done })
    .waitFor();
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    assert.ok(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await page.screenshot({ path: join(evidence, `rollover-${width}.png`) });
  }
  await page.getByRole('button', { name: /^Finalize/ }).click();
  await page.getByRole('button', { name: 'Confirm Execution' }).click();
  await page
    .getByText('Leave rollover for 1 employees completed successfully!')
    .waitFor();

  // A policy with no maximum: the button is off and HR is told which one.
  shown = {
    ...summary,
    policiesWithoutLimit: [`Earned Leave (EL ${NEXT}, teaching)`],
  };
  await page.getByRole('button', { name: /rollover/i }).click();
  await page.getByText('Set a maximum carry forward first.').waitFor();
  assert.ok(await page.getByRole('button', { name: /^Finalize/ }).isDisabled());
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    await page.screenshot({ path: join(evidence, `limit-${width}.png`) });
  }
  await page.keyboard.press('Escape');

  // Nobody left: the button is off and the page says why.
  shown = {
    ...summary,
    rolledOverIds: ['done', applicant],
    nothingLeft: true,
    totalEmployees: 0,
    totalDaysLapsed: 0,
    departmentSummaries: [],
  };
  await page.getByRole('button', { name: /rollover/i }).click();
  await page.getByText(/there is nothing left to run/).waitFor();
  assert.ok(await page.getByRole('button', { name: /^Finalize/ }).isDisabled());

  assert.deepEqual(pageErrors, []);
  console.log(`Leave balances: all checks passed. Pictures in ${evidence}`);
} finally {
  await browser.close();
}
