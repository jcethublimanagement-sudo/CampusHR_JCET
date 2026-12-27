// Uses the disposable loopback API's real auth/employee services.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(
  join(
    homedir(),
    '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright',
  ),
);
const browser = await chromium.launch({
  headless: true,
  executablePath:
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const page = await browser.newPage({
  viewport: { width: 375, height: 900 },
  reducedMotion: 'reduce',
});
page.setDefaultTimeout(15000);
const errors = [],
  requests = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('request', (request) => {
  if (request.url().includes(':4011/api/v1/employees')) requests.push(request);
});
const output = '/tmp/campushr-ios011';
mkdirSync(output, { recursive: true });
const api = 'http://[::1]:4011',
  mode = (name) =>
    globalThis.fetch(`${api}/test-mode/${name}`, { method: 'POST' });
const login = async (
  email = 'hod.cse@jcethbl.edu.in',
  password = 'CampusHR@2026',
) => {
  await page.getByLabel('Employee ID or email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.getByText('Profile', { exact: true }).click();
};
const logout = async () => {
  await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
  await page.getByRole('button', { name: 'Sign In', exact: true }).waitFor();
};
const screen = page.getByTestId('profile-screen');
try {
  await mode('profile-live');
  await page.goto('http://[::1]:8081');
  await login();
  await screen
    .getByText('Computer Science · Associate Professor', { exact: true })
    .waitFor();
  await screen
    .getByLabel('Phone number', { exact: true })
    .fill('+91 98765 43211');
  await screen
    .getByRole('button', { name: 'Save phone number', exact: true })
    .click();
  await screen.getByText('Phone number saved.', { exact: true }).waitFor();
  const patch = requests.find((request) => request.method() === 'PATCH');
  assert.deepEqual(JSON.parse(patch.postData()), { phone: '+91 98765 43211' });
  await screen.getByLabel('Phone number', { exact: true }).fill('bad');
  await screen
    .getByRole('button', { name: 'Save phone number', exact: true })
    .click();
  await screen
    .getByText('Enter a valid phone number.', { exact: true })
    .waitFor();
  await screen
    .getByLabel('Phone number', { exact: true })
    .fill('+91 98765 43211');
  // All password fields clear on leaving the tab.
  await screen
    .getByLabel('Current password', { exact: true })
    .fill('unsaved-test-only');
  await page.getByText('Home', { exact: true }).click();
  await page.getByText('Profile', { exact: true }).click();
  assert.equal(
    await screen.getByLabel('Current password', { exact: true }).inputValue(),
    '',
  );
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth >
          globalThis.innerWidth,
      ),
      false,
    );
    await screen
      .getByText('My employee record', { exact: true })
      .scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${output}/profile-${width}.png` });
  }
  // Keyboard traversal exercises the Profile form's controls with visible focus.
  await screen.getByRole('button', { name: 'Sign Out', exact: true }).focus();
  for (let i = 0; i < 18; i++) {
    await page.keyboard.press('Tab');
    assert.ok(
      await page.evaluate(() => {
        const element = globalThis.document.activeElement;
        const style = globalThis.getComputedStyle(element);
        return (
          element.tagName === 'INPUT' ||
          parseFloat(style.outlineWidth) >= 2 ||
          parseFloat(style.borderWidth) >= 1
        );
      }),
      await page.evaluate(() =>
        globalThis.document.activeElement.outerHTML.slice(0, 350),
      ),
    );
  }
  await logout();
  requests.length = 0;
  await login('no-employee@jcethbl.edu.in');
  assert.equal(requests.length, 0);
  await logout();
  await login();
  assert.equal(
    await screen.getByLabel('Phone number', { exact: true }).inputValue(),
    '+91 98765 43211',
  );
  await screen
    .getByLabel('Current password', { exact: true })
    .fill('wrong-test-only');
  await screen
    .getByLabel('New password', { exact: true })
    .fill('profile-test-password-only');
  await screen
    .getByLabel('Confirm new password', { exact: true })
    .fill('profile-test-password-only');
  await screen
    .getByRole('button', { name: 'Change password', exact: true })
    .click();
  await screen.getByText(/current password.*not right/i).waitFor();
  await screen
    .getByLabel('Current password', { exact: true })
    .fill('CampusHR@2026');
  await screen
    .getByLabel('New password', { exact: true })
    .fill('profile-test-password-only');
  await screen
    .getByLabel('Confirm new password', { exact: true })
    .fill('profile-test-password-only');
  await screen
    .getByRole('button', { name: 'Change password', exact: true })
    .click();
  await screen
    .getByText(
      'Password changed. You have been signed out on your other devices.',
      {
        exact: true,
      },
    )
    .waitFor();
  assert.equal(
    await screen.getByLabel('New password', { exact: true }).inputValue(),
    '',
  );
  await logout();
  await login('hod.cse@jcethbl.edu.in', 'profile-test-password-only');
  await screen.getByLabel('Phone number', { exact: true }).waitFor();
  await logout();
  assert.deepEqual(errors, []);
  globalThis.console.log(
    'Profile passed: own phone edit and persistence, no-employee/account isolation, password rejection/change/relogin, 375/1280, keyboard focus.',
  );
} catch (error) {
  await page.screenshot({ path: `${output}/failure.png` });
  throw error;
} finally {
  await mode('normal');
  await browser.close();
}
