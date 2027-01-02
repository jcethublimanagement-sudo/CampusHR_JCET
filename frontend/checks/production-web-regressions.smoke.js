import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { apiUrl, checkUser, mockAuthApi } from './mock-api.js';

const base = process.env.PREVIEW_URL || 'http://localhost:5173';
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_EXECUTABLE ||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const department = { id: 1, code: 'CSE', name: 'Computer Science' };
const employee = (index) => ({
  id: `20000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  employeeCode: `CHECK-${index}`,
  firstName: 'Fixture',
  lastName: `Faculty ${index}`,
  email: `faculty${index}@example.test`,
  phone: null,
  employmentType: 'PERMANENT',
  joiningDate: '2025-01-01',
  status: 'ACTIVE',
  qualification: null,
  specialization: null,
  experienceYears: null,
  department,
  designation: { id: 1, name: 'Professor', category: 'TEACHING' },
  isHod: false,
});
const response = (route, status, json) =>
  route.fulfill({
    status,
    json,
    headers: {
      'Access-Control-Allow-Origin': base,
      'Access-Control-Allow-Credentials': 'true',
    },
  });

async function signedIn(page, permissions = []) {
  const state = await mockAuthApi(page, base);
  state.user = {
    ...checkUser,
    permissions: [...checkUser.permissions, ...permissions],
  };
  return state;
}

async function workDelegation(page) {
  await signedIn(page, [
    'work_assignment.read.all',
    'work_assignment.assign.all',
  ]);
  const faculty = Array.from({ length: 101 }, (_, index) =>
    employee(index + 1),
  );
  let failSecondPage = true;
  let assignment;
  await page.route(`${apiUrl}/employees?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const pageSize = Number(query.get('pageSize'));
    const pageNumber = Number(query.get('page'));
    if (pageSize > 100 || (pageNumber > 1 && failSecondPage)) {
      return response(route, 400, {
        error: { message: 'Directory unavailable' },
      });
    }
    return response(route, 200, {
      data: faculty.slice((pageNumber - 1) * pageSize, pageNumber * pageSize),
      meta: {
        page: pageNumber,
        pageSize,
        total: 101,
        teaching: 101,
        nonTeaching: 0,
      },
    });
  });
  await page.route(`${apiUrl}/work-assignments**`, (route) => {
    if (route.request().method() === 'POST') {
      assignment = route.request().postDataJSON();
      return response(route, 201, { data: [] });
    }
    return response(route, 200, {
      data: [],
      total: 0,
      metrics: { assigned: 0, inProgress: 0, submitted: 0, completed: 0 },
    });
  });
  await page.goto(`${base}/work-assignments`);
  await page.getByRole('button', { name: 'Assign Work' }).click();
  const dialog = page.getByRole('dialog');
  const first = dialog.getByRole('checkbox', {
    name: /Fixture Faculty 1 \(CHECK-1 /,
  });
  await first.check();
  await dialog.getByRole('button', { name: 'Load more faculty' }).click();
  await dialog
    .getByRole('alert')
    .filter({ hasText: /could not load/i })
    .waitFor();
  failSecondPage = false;
  await dialog.getByRole('button', { name: 'Retry faculty lookup' }).click();
  await dialog.getByRole('checkbox', { name: /Fixture Faculty 101/ }).check();
  assert.ok(
    await first.isChecked(),
    'loading a page must preserve selected faculty',
  );
  await dialog.getByLabel('Task Title').fill('Fixture work assignment');
  await dialog
    .getByLabel('Detailed Instructions / Work Brief')
    .fill('Review the draft');
  await dialog
    .getByRole('button', { name: 'Dispatch Work Assignment' })
    .click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(assignment?.assignedToIds, [faculty[0].id, faculty[100].id]);
}

async function globalEmployeeSearch(page) {
  const auth = await signedIn(page);
  const selected = employee(101);
  let searched = false;
  let detailRead = false;
  let unavailable = false;
  await page.route(`${apiUrl}/employees**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith(selected.id)) {
      detailRead = true;
      return response(route, 200, { data: selected });
    }
    const search = url.searchParams.get('search');
    if (search === 'CHECK-101') searched = true;
    if (search && unavailable) {
      return response(route, 503, {
        error: { message: 'Directory unavailable' },
      });
    }
    return response(route, 200, {
      data: search ? [selected] : [],
      meta: {
        page: 1,
        pageSize: 25,
        total: search ? 1 : 0,
        teaching: 1,
        nonTeaching: 0,
      },
    });
  });
  await page.goto(`${base}/dashboard`);
  const search = page.getByRole('searchbox', {
    name: 'Search employees and modules',
  });
  await search.fill('CHECK-101');
  await page.getByRole('link', { name: /Fixture Faculty 101/ }).click();
  await page.getByRole('dialog', { name: 'Fixture Faculty 101' }).waitFor();
  assert.ok(searched && detailRead);
  await page.keyboard.press('Escape');
  unavailable = true;
  await search.fill('Another record');
  await page
    .getByRole('alert')
    .filter({ hasText: /could not search employees/i })
    .waitFor();
  searched = false;
  auth.user = {
    ...auth.user,
    permissions: auth.user.permissions.filter(
      (permission) => !permission.startsWith('employee.read.'),
    ),
  };
  await page.reload();
  await page
    .getByRole('searchbox', { name: 'Search modules' })
    .fill('CHECK-101');
  await page.getByText('No matching results', { exact: true }).waitFor();
  assert.equal(
    searched,
    false,
    'users without employee permission must not query the directory',
  );
}

const notice = (id, title, priority, hasRead) => ({
  id,
  circularNumber: id,
  title,
  content: 'Synthetic academic notice',
  category: 'ACADEMIC',
  priority,
  targetAudience: 'ALL',
  isPublished: true,
  publishedAt: '2026-09-01T00:00:00.000Z',
  createdById: checkUser.id,
  hasRead,
});
const notices = [
  notice('NOTICE-001', 'Keyboard-accessible fixture circular', 'URGENT', false),
  notice('NOTICE-002', 'Already-read fixture circular', 'NORMAL', true),
];

async function openCirculars(page) {
  await signedIn(page, ['circular.read.all']);
  await page.route(`${apiUrl}/circulars?**`, (route) =>
    response(route, 200, { data: notices, total: notices.length }),
  );
  await page.route(`${apiUrl}/circulars/${notices[0].id}`, (route) =>
    response(route, 200, { data: { ...notices[0], hasRead: true } }),
  );
  await page.goto(`${base}/circulars`);
  await page.getByText(notices[0].title, { exact: true }).waitFor();
}

async function keyboardCircular(page) {
  await openCirculars(page);
  const card = page.getByRole('button', {
    name: notices[0].title,
    exact: true,
  });
  for (let i = 0; i < 35; i++) {
    await page.keyboard.press('Tab');
    if (
      (await card.count()) &&
      (await card.evaluate((el) => el === document.activeElement))
    )
      break;
  }
  assert.equal(await card.count(), 1, 'notice needs a semantic button');
  assert.ok(
    await card.evaluate((el) => el === document.activeElement),
    'Tab reaches the notice',
  );
  const dialog = page.getByRole('dialog', { name: notices[0].title });
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press(key);
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(
      (title) => document.activeElement?.textContent?.trim() === title,
      notices[0].title,
    );
  }
}

async function badgeContrast(page) {
  await openCirculars(page);
  for (const dark of [false, true]) {
    await page.evaluate(
      (dark) => document.documentElement.classList.toggle('dark', dark),
      dark,
    );
    for (const label of ['Urgent', 'Read', 'Unread']) {
      const contrast = await page
        .getByText(label, { exact: true })
        .last()
        .evaluate((badge) => {
          const ctx = document.createElement('canvas').getContext('2d');
          const styles = getComputedStyle(badge);
          ctx.fillStyle = getComputedStyle(
            badge.closest('.group'),
          ).backgroundColor;
          ctx.fillRect(0, 0, 1, 1);
          ctx.fillStyle = styles.backgroundColor;
          ctx.fillRect(0, 0, 1, 1);
          function luminance() {
            return [...ctx.getImageData(0, 0, 1, 1).data]
              .slice(0, 3)
              .map((value) => value / 255)
              .map((value) =>
                value <= 0.04045
                  ? value / 12.92
                  : ((value + 0.055) / 1.055) ** 2.4,
              )
              .reduce(
                (total, value, index) =>
                  total + value * [0.2126, 0.7152, 0.0722][index],
                0,
              );
          }
          const background = luminance();
          ctx.fillStyle = styles.color;
          ctx.fillRect(0, 0, 1, 1);
          const foreground = luminance();
          return (
            (Math.max(background, foreground) + 0.05) /
            (Math.min(background, foreground) + 0.05)
          );
        });
      assert.ok(
        contrast >= 4.5,
        `${dark ? 'dark' : 'light'} ${label}: ${contrast.toFixed(2)}:1`,
      );
    }
  }
}

async function circularArchive(page) {
  await signedIn(page, ['circular.read.all']);
  const archive = Array.from({ length: 51 }, (_, index) =>
    notice(
      `ARCHIVE-${index + 1}`,
      `Archive notice ${index + 1}`,
      'NORMAL',
      false,
    ),
  );
  let releaseSlow;
  let completeSlow;
  const slowGate = new Promise((resolve) => {
    releaseSlow = resolve;
  });
  const slowCompleted = new Promise((resolve) => {
    completeSlow = resolve;
  });
  await page.route(`${apiUrl}/circulars?**`, async (route) => {
    const { searchParams } = new URL(route.request().url());
    const search = searchParams.get('search');
    if (search === 'slower') {
      await slowGate;
      await response(route, 200, { data: [archive[0]], total: 1 });
      completeSlow();
      return;
    }
    if (search === 'latest') {
      return response(route, 200, { data: [archive[50]], total: 1 });
    }
    const requestedPage = Number(searchParams.get('page') || '1');
    const size = Number(searchParams.get('pageSize') || '50');
    return response(route, 200, {
      data: archive.slice((requestedPage - 1) * size, requestedPage * size),
      total: archive.length,
    });
  });
  try {
    await page.goto(`${base}/circulars`);
    await page.getByText('Archive notice 1', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Next page' }).click();
    await page.getByText('Archive notice 51', { exact: true }).waitFor();
    await page
      .getByText('Showing 51–51 of 51 notices', { exact: true })
      .waitFor();
    await page.getByRole('button', { name: 'Previous page' }).click();
    await page.getByText('Archive notice 1', { exact: true }).waitFor();

    const input = page.getByLabel('Search circulars');
    const slowRequest = page.waitForRequest(
      (request) =>
        new URL(request.url()).searchParams.get('search') === 'slower',
    );
    await input.fill('slower');
    await slowRequest;
    await input.fill('latest');
    await page.getByText('Archive notice 51', { exact: true }).waitFor();
    releaseSlow();
    await slowCompleted;
    assert.equal(
      await page.getByText('Archive notice 1', { exact: true }).count(),
      0,
    );
    assert.ok(
      await page.getByText('Archive notice 51', { exact: true }).isVisible(),
    );
  } finally {
    releaseSlow();
  }
}

const checks = {
  workDelegation,
  globalEmployeeSearch,
  keyboardCircular,
  badgeContrast,
  circularArchive,
};
const checkNames = process.argv.slice(2);
try {
  for (const name of checkNames.length ? checkNames : Object.keys(checks)) {
    assert.ok(checks[name], `Unknown check: ${name}`);
    const page = await browser.newPage({
      viewport: { width: 1280, height: 850 },
      reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(3500);
    try {
      await checks[name](page);
      console.log(`PASS ${name}`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
