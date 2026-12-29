// The public privacy and deletion pages, and deleting an archived person's account.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { apiUrl, facultyUser, mockAuthApi, mockEmployees } from './mock-api.js';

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
const shots = process.env.SHOTS;

try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 812 } });
    page.setDefaultTimeout(15000);
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const noOverflow = async (name) => {
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        `${name} overflows at ${width}px`,
      );
      if (shots)
        await page.screenshot({ path: `${shots}/${name}-${width}.png` });
    };
    const state = await mockAuthApi(page, base);

    // Signed out: both pages open, and lead to each other.
    state.user = null;
    await page.goto(`${base}/login`);
    await page.getByRole('link', { name: 'Privacy policy' }).click();
    await page.getByRole('heading', { name: 'Privacy policy' }).waitFor();
    await noOverflow('privacy');
    await page
      .getByRole('link', { name: 'ask us to delete your account' })
      .click();
    await page
      .getByRole('heading', { name: 'Delete your CampusHR account' })
      .waitFor();
    const mail = page.getByRole('link', { name: 'Email a deletion request' });
    assert.match(await mail.getAttribute('href'), /^mailto:\S+@\S+\?subject=/);
    await noOverflow('delete-page');

    // HR deletes the account of someone who left; the first try fails.
    state.user = {
      ...facultyUser,
      role: 'HR Admin',
      permissions: ['employee.read.all', 'employee.archive.all'],
    };
    const person = mockEmployees[1];
    const left = { ...person, status: 'ARCHIVED', accountDeleted: false };
    await page.route(
      (url) => url.pathname.endsWith('/employees'),
      (route) =>
        route.request().resourceType() === 'document' ||
        !route.request().url().startsWith(apiUrl)
          ? route.fallback()
          : route.fulfill({
              headers: {
                'Access-Control-Allow-Origin': base,
                'Access-Control-Allow-Credentials': 'true',
              },
              json: {
                data: [left],
                meta: {
                  page: 1,
                  pageSize: 20,
                  total: 1,
                  teaching: 1,
                  nonTeaching: 0,
                },
              },
            }),
    );
    let posts = 0;
    await page.route(`${apiUrl}/employees/*/delete-account`, (route) => {
      const headers = {
        'Access-Control-Allow-Origin': base,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Headers': '*, authorization, content-type',
        'Access-Control-Allow-Methods': 'POST',
      };
      if (route.request().method() === 'OPTIONS')
        return route.fulfill({ status: 204, headers });
      posts += 1;
      return posts === 1
        ? route.fulfill({
            status: 409,
            headers,
            json: { error: { code: 'CHECK', message: 'The server said no.' } },
          })
        : route.fulfill({
            headers,
            json: { data: { ...left, accountDeleted: true, phone: null } },
          });
    });
    await page.goto(`${base}/employees`);
    await page
      .getByText(`${person.firstName} ${person.lastName}`)
      .filter({ visible: true })
      .first()
      .click();
    await page.getByRole('button', { name: 'Delete account' }).click();
    const confirm = page.getByRole('button', { name: 'Delete permanently' });
    await confirm.waitFor();
    await noOverflow('delete-dialog');
    await confirm.click();
    await page.getByText('The server said no.').waitFor();
    await confirm.click();
    await page.getByText(/account and personal details\.$/).waitFor();
    assert.equal(posts, 2);
    assert.deepEqual(pageErrors, []);
    await page.close();
  }
  console.log('Delete account checks passed.');
} finally {
  await browser.close();
}
