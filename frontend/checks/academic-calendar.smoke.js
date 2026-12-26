// The academic calendar page and the leave form that reads HR's lists.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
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
  process.env.CALENDAR_EVIDENCE ||
  mkdtempSync(join(tmpdir(), 'campushr-calendar-'));

const now = new Date();
const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
const entry = (id, day, dayType, title, more = {}) => ({
  id,
  date: `${month}-${day}T00:00:00.000Z`,
  academicYearId: 'y1',
  semesterId: null,
  dayType,
  title,
  description: null,
  isWorkingDay: false,
  departmentId: null,
  appliesToEmployeeType: 'ALL',
  source: 'MANUAL',
  createdAt: `${month}-01T00:00:00.000Z`,
  ...more,
});
const days = [
  entry('v1', '10', 'VACATION', 'Winter vacation', {
    appliesToEmployeeType: 'TEACHING',
  }),
  entry('h1', '10', 'PUBLIC_HOLIDAY', 'Founders Day'),
  entry('v2', '11', 'VACATION', 'Winter vacation', {
    appliesToEmployeeType: 'TEACHING',
  }),
];
const year = {
  id: 'y1',
  name: '2026–27',
  startDate: '2026-08-01T00:00:00.000Z',
  endDate: '2027-07-31T00:00:00.000Z',
  isCurrent: false,
  status: 'ACTIVE',
};
const semester = {
  id: 's1',
  academicYearId: 'y1',
  name: 'Odd Semester',
  type: 'ODD',
  startDate: '2026-08-01T00:00:00.000Z',
  endDate: '2026-12-31T00:00:00.000Z',
  teachingStartDate: null,
  teachingEndDate: null,
  examStartDate: null,
  examEndDate: null,
  isCurrent: false,
  status: 'ACTIVE',
};
const holiday = {
  id: 'r1',
  calendarDayId: null,
  name: 'Makara Sankranti',
  date: '2027-01-14T00:00:00.000Z',
  active: true,
  annualYear: '2026–27',
  eligibleEmployeeTypes: 'ALL',
  description: null,
};

try {
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 900 } })
  ).newPage();
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const state = await mockAuthApi(page, base);
  const headers = {
    'Access-Control-Allow-Origin': base,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'content-type, authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  };
  const sent = [];
  let leaveCalendar = { restrictedHolidays: [], vacations: [] };
  const answers = {
    'GET academic-calendar': () => ({
      data: days,
      meta: { page: 1, pageSize: 200, total: days.length },
    }),
    'GET academic-calendar/overview': () => ({
      currentAcademicYear: year,
      currentSemester: null,
      semesterWorkingDays: 0,
      upcomingHolidays: [],
      upcomingAcademicEvents: [],
      restrictedHolidaysCount: 1,
    }),
    'GET academic-calendar/working-pattern': () =>
      [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        id: String(dayOfWeek),
        dayOfWeek,
        dayName: `Day ${dayOfWeek}`,
        isWorkingDay: dayOfWeek !== 0,
        description: null,
      })),
    'GET academic-years': () => [year],
    'GET semesters': () => [semester],
    'GET restricted-holidays': () => [holiday],
    'GET academic-calendar/v2': () => ({
      ...days[2],
      period: {
        startDate: `${month}-10`,
        endDate: `${month}-11`,
        days: 2,
      },
    }),
    'DELETE academic-calendar/v2/period': () => ({ days: 2 }),
    'POST academic-calendar/range': () => ({ count: 3 }),
    'PATCH semesters/s1': () => semester,
    'PATCH restricted-holidays/r1': () => holiday,
    'DELETE academic-years/y1': () => [
      409,
      { error: { code: 'IN_USE', message: 'It is used by 1 semester.' } },
    ],
    'POST academic-calendar/holidays/bulk': ({ dryRun, rows }) => {
      const results = rows.map((row) => ({
        ...row,
        error: row.name ? null : 'Add the holiday name after a comma.',
      }));
      const bad = results.some(({ error }) => error);
      return { dryRun, savedCount: dryRun || bad ? 0 : rows.length, results };
    },
    'GET leave/calendar': () => ({ data: leaveCalendar }),
    'GET leave/preview': () => ({ data: { days: 1 } }),
  };
  await page.route(`${apiUrl}/**`, async (route) => {
    const request = route.request();
    const path = request
      .url()
      .slice(apiUrl.length + 1)
      .split('?')[0];
    const answer = answers[`${request.method()} ${path}`];
    if (!answer) return route.fallback();
    const body = request.postDataJSON();
    if (request.method() !== 'GET') {
      sent.push([request.method(), path, body]);
    }
    const result = answer(body);
    const [status, json] =
      Array.isArray(result) && typeof result[0] === 'number'
        ? result
        : [200, result];
    return route.fulfill({ status, headers, json });
  });
  const last = () => sent.at(-1);
  const shot = (name) =>
    page.screenshot({ path: join(evidence, `${name}.png`), fullPage: true });
  page.on('dialog', (dialog) => void dialog.accept());

  state.user = {
    ...checkUser,
    permissions: [
      ...(checkUser.permissions ?? []),
      'academic_calendar.read:all',
      'academic_calendar.manage:all',
      'academic_calendar.read.all',
      'academic_calendar.manage.all',
    ],
  };
  await page.goto(`${base}/academic-calendar`);
  // The holiday decides the day; the vacation around it is still there.
  await page
    .getByRole('button', { name: `View Founders Day on ${month}-10` })
    .waitFor();
  await page.getByText('+1 more').waitFor();
  await shot('month');

  // Each type starts with the right working status and audience.
  await page.getByRole('button', { name: 'Date-Range Entry' }).click();
  let dialog = page.getByRole('dialog', { name: 'Date-Range Calendar Entry' });
  const works = dialog.getByLabel('People work, except on weekly offs');
  assert.equal(await works.isChecked(), false);
  assert.equal(await dialog.getByLabel('Applies to').inputValue(), 'TEACHING');
  await dialog.getByLabel('Type *').selectOption('EXAMINATION');
  assert.equal(await works.isChecked(), true);
  assert.equal(await dialog.getByLabel('Applies to').inputValue(), 'ALL');
  await dialog.getByLabel('Start Date *').fill(`${month}-20`);
  await dialog.getByLabel('End Date *').fill(`${month}-22`);
  await dialog.getByLabel('Title *').fill('Exams');
  await shot('range');
  await dialog.getByRole('button', { name: 'Create Range Entries' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(last()[2].isWorkingDay, true);
  assert.equal(last()[2].appliesToEmployeeType, 'ALL');

  // Many holidays: errors by line, then all of them at once.
  await page.getByRole('button', { name: 'Add Many Holidays' }).click();
  dialog = page.getByRole('dialog', { name: 'Add Many Holidays' });
  const lines = dialog.getByLabel(/one per line/);
  await lines.fill('2027-01-26, Republic Day\n2027-05-01');
  await dialog.getByRole('button', { name: 'Check holidays' }).click();
  await dialog.getByText(/Line 2: Add the holiday name/).waitFor();
  await shot('many-holidays');
  await lines.fill('2027-01-26, Republic Day\n2027-05-01, May Day, Hubballi');
  await dialog.getByRole('button', { name: 'Check holidays' }).click();
  await dialog.getByRole('button', { name: 'Save 2 holidays' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(last()[2].dryRun, false);
  assert.equal(last()[2].rows[1].name, 'May Day, Hubballi');

  // A whole period goes in one step.
  await page
    .getByRole('button', { name: `View Winter vacation on ${month}-11` })
    .click();
  dialog = page.getByRole('dialog', { name: 'Winter vacation' });
  await dialog.getByText('Teaching', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Remove whole period' }).waitFor();
  await shot('day');
  await dialog.getByRole('button', { name: 'Remove whole period' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(last()[1], 'academic-calendar/v2/period');

  // Edit a semester and a restricted holiday; a year in use says why not.
  await page
    .getByRole('button', { name: /Academic Years & Semesters/ })
    .click();
  await page.getByRole('button', { name: 'Edit Odd Semester' }).click();
  dialog = page.getByRole('dialog', { name: 'Edit Semester' });
  assert.equal(
    await dialog.getByLabel('Start Date *').inputValue(),
    '2026-08-01',
  );
  await dialog.getByLabel('Exams start').fill('2026-12-01');
  await shot('semester');
  await dialog.getByRole('button', { name: 'Save Semester' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(last()[2].examStartDate, '2026-12-01');
  assert.equal(last()[2].startDate, '2026-08-01');
  await page.getByRole('button', { name: 'Delete 2026–27' }).click();
  await page.getByText('It is used by 1 semester.').waitFor();
  await shot('years');
  await page.getByRole('button', { name: /Holiday & RH Master/ }).click();
  await page.getByRole('button', { name: 'Edit Makara Sankranti' }).click();
  dialog = page.getByRole('dialog', { name: 'Edit Restricted Holiday' });
  assert.equal(await dialog.getByLabel('Date *').inputValue(), '2027-01-14');
  await dialog.getByRole('button', { name: 'Save Restricted Holiday' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(last()[1], 'restricted-holidays/r1');

  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `no sideways scroll at ${width}`,
    );
  }

  // Applying: the lists are HR's, and an empty one says so.
  state.user = facultyUser;
  await page.goto(`${base}/leave`);
  const choose = async (name) => {
    await page.getByRole('button', { name: 'Apply for leave' }).click();
    dialog = page.getByRole('dialog');
    await dialog.locator('#leave-type').click();
    await page.getByRole('option', { name }).click();
  };
  await choose(/RH/);
  await dialog.getByText('HR has not published the list yet.').waitFor();
  await shot('apply-empty');
  leaveCalendar = {
    restrictedHolidays: [
      { id: 'r1', name: 'Makara Sankranti', date: '2027-01-14' },
    ],
    vacations: [
      {
        id: 'v1',
        name: 'Winter vacation',
        startDate: '2027-01-01',
        endDate: '2027-01-09',
      },
    ],
  };
  await page.goto(`${base}/leave`);
  await choose(/RH/);
  await dialog.locator('#rh-select').click();
  await page.getByRole('option', { name: /Makara Sankranti/ }).click();
  assert.equal(await dialog.locator('#leave-start').inputValue(), '2027-01-14');
  await dialog.getByText('1 day of leave').waitFor();
  await shot('apply-restricted');
  await dialog.locator('#leave-type').click();
  await page.getByRole('option', { name: /VL/ }).click();
  await dialog.locator('#vac-select').click();
  await page.getByRole('option', { name: /Winter vacation/ }).click();
  assert.equal(await dialog.locator('#leave-end').inputValue(), '2027-01-09');
  assert.equal(await dialog.locator('#leave-end').isEnabled(), true);
  await shot('apply-vacation');

  assert.deepEqual(pageErrors, []);
  console.log(`Academic calendar and leave lists work. Pictures: ${evidence}`);
} finally {
  await browser.close();
}
