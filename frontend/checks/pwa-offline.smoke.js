import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { checkUser, mockAuthApi } from './mock-api.js';

const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_EXECUTABLE ||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const base = process.env.PREVIEW_URL || 'http://localhost:4173';
try {
  const context = await browser.newContext({
    viewport: { width: 375, height: 900 },
  });
  const page = await context.newPage();
  const fake = await mockAuthApi(page, base);
  fake.user = checkUser;
  await page.goto(`${base}/dashboard`);
  await page.getByRole('heading', { name: 'Today at JCET' }).waitFor();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const manifest = await (
    await context.request.get(`${base}/manifest.webmanifest`)
  ).json();
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512'));
  const cachePaths = await page.evaluate(async () => {
    const keys = (await caches.keys()).filter((key) =>
      key.startsWith('campushr-offline-'),
    );
    const requests = await Promise.all(
      keys.map(async (key) => (await caches.open(key)).keys()),
    );
    return requests.flat().map(({ url }) => new URL(url).pathname);
  });
  assert.deepEqual(cachePaths, ['/offline.html']);
  await context.setOffline(true);
  await page.goto(`${base}/attendance`);
  await page.getByRole('heading', { name: 'CampusHR is offline' }).waitFor();
  assert.equal(await page.locator('#root').count(), 0);
  // This navigation must exercise the browser network without the API fixture.
  await page.unrouteAll({ behavior: 'wait' });
  await assert.rejects(page.goto(`${base}/api/v1/auth/refresh`));
  await context.setOffline(false);
  const recovered = await mockAuthApi(page, base);
  recovered.user = checkUser;
  await page.goto(`${base}/dashboard`);
  await page.getByRole('heading', { name: 'Today at JCET' }).waitFor();
  console.log(
    'Production PWA passed offline fallback, private cache exclusion, standalone manifest, and recovery.',
  );
} finally {
  await browser.close();
}
