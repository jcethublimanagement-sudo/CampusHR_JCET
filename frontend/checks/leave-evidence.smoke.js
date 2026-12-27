import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { facultyUser, mockAuthApi } from './mock-api.js';

const require = createRequire(import.meta.url);
const bundled = join(
  homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright',
);
const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE || (existsSync(bundled) ? bundled : 'playwright'),
);
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_EXECUTABLE || (existsSync(chrome) ? chrome : undefined),
});
const base = process.env.PREVIEW_URL || 'http://localhost:5173';
try {
  const page = await browser.newPage();
  const state = await mockAuthApi(page, base);
  state.user = facultyUser;
  await page.goto(base + '/leave');
  await page.getByRole('button', { name: 'Apply for leave' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#leave-type').click();
  await page.getByRole('option', { name: /Special Leave.*Medical Leave/i }).click();
  assert.equal(await dialog.locator('input[type=file]').count(), 0);
  await dialog.locator('#leave-reason').waitFor();
  console.log('Leave form asks for a reason and offers no file upload.');
} finally {
  await browser.close();
}
