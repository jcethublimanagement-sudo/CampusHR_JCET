import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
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
const base = process.env.PREVIEW_URL || 'http://localhost:5173';
const evidence =
  process.env.LAYOUT_EVIDENCE ||
  mkdtempSync(join(tmpdir(), 'campushr-layout-'));
const widths = [320, 375, 390, 768, 1024, 1280, 1440, 1920];
const allScreens = [
  'dashboard',
  'employees',
  'departments',
  'attendance',
  'leave',
  'on-duty',
  'academic-calendar',
  'timetable',
  'workload',
  'substitution',
  'exam-duty',
  'circulars',
  'work-assignments',
  'onboarding',
  'reports',
  'notifications',
  'settings',
  'login',
  'offline.html',
  'qa-missing-page',
];
/** Linked from the menus, but not measured here. */
const otherRoutes = [
  'accreditation',
  'appraisals',
  'audit-logs',
  'create-account',
  'delete-account',
  'exits',
  'helpdesk',
  'privacy',
  'training',
];
const screens = process.env.CHECK_SCREENS?.split(',') ?? allScreens;
const failures = [];
const accessibility = [];
const performance = [];
const day = {
  id: 'event-qa',
  date: new Date().toISOString().slice(0, 8) + '12',
  dayType: 'ACADEMIC_EVENT',
  title: 'Academic council meeting',
  isWorkingDay: true,
};
const additions = {
  'academic-calendar': {
    data: [day],
    meta: { page: 1, pageSize: 200, total: 1 },
  },
  'academic-calendar/overview': {
    currentAcademicYear: null,
    currentSemester: null,
    semesterWorkingDays: 0,
    upcomingHolidays: [],
    upcomingAcademicEvents: [day],
    restrictedHolidaysCount: 0,
  },
  'academic-calendar/working-pattern': [],
  'academic-years': [],
  semesters: [],
  'restricted-holidays': [],
};
async function configure(page, theme) {
  page.setDefaultTimeout(6500);
  await page.addInitScript(
    (mode) => localStorage.setItem('campushr-color-scheme', mode),
    theme,
  );
  const session = await mockAuthApi(page, base);
  await page.route(`${apiUrl}/**`, (route) => {
    const path = new URL(route.request().url()).pathname.replace(
      /^.*\/api\/v1\//,
      '',
    );
    if (!(path in additions) || route.request().method() !== 'GET')
      return route.fallback();
    return route.fulfill({
      headers: {
        'Access-Control-Allow-Origin': base,
        'Access-Control-Allow-Credentials': 'true',
      },
      json: additions[path],
    });
  });
  return session;
}
const user = {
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
    ].map((grant) => `${grant}.all`),
    'on_duty.apply.own',
  ],
};
const stabilize = (page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
async function inspect(page, id) {
  const result = await page.evaluate(() => {
    const root = document.documentElement;
    const culprits =
      root.scrollWidth > root.clientWidth + 1
        ? [...document.querySelectorAll('main *')]
            .filter((node) => {
              const bounds = node.getBoundingClientRect();
              return (
                bounds.x >= 0 &&
                bounds.right > root.clientWidth + 1 &&
                !node.closest(
                  '[class*="overflow-x-auto"],[class*="overflow-hidden"]',
                )
              );
            })
            .slice(0, 5)
            .map((node) => [node.tagName, String(node.className).slice(0, 120)])
        : [];
    return {
      innerWidth,
      viewport: root.clientWidth,
      scroll: root.scrollWidth,
      culprits,
    };
  });
  if (result.scroll > result.viewport + 1) failures.push({ id, ...result });
}
async function visit(page, path) {
  await page.goto(`${base}/${path}`, { waitUntil: 'domcontentloaded' });
  const heading =
    path === 'qa-missing-page'
      ? page.getByText('Page not found', { exact: true })
      : page.getByRole('heading', { level: 1 }).first();
  await heading.waitFor();
  assert.equal(new URL(page.url()).pathname, `/${path}`);
  await stabilize(page);
}

if (process.env.CHECK_BROWSER_ZOOM !== 'only') {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_EXECUTABLE ||
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  try {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 900 },
        reducedMotion: 'reduce',
      });
      const session = await configure(page, theme);
      let activeScreen;
      page.on('pageerror', (error) =>
        failures.push({ id: `${theme}/${activeScreen}`, error: error.message }),
      );
      for (const path of screens) {
        activeScreen = path;
        session.user = path === 'login' ? undefined : user;
        try {
          await visit(page, path);
          if (theme === 'light') {
            const links = await page.locator('a[href]').evaluateAll((anchors) =>
              anchors.flatMap((anchor) => {
                const url = new URL(anchor.href);
                return url.origin === location.origin &&
                  !url.pathname.startsWith('/uploads/')
                  ? [url.pathname]
                  : [];
              }),
            );
            const known = new Set([
              '/',
              ...[...allScreens, ...otherRoutes].map((route) => `/${route}`),
            ]);
            const unknown = [
              ...new Set(links.filter((url) => !known.has(url))),
            ];
            if (unknown.length) failures.push({ id: `${path}/links`, unknown });
          }
          if (theme === 'light') {
            performance.push({
              route: path,
              ...(await page.evaluate(() => {
                const navigation =
                  window.performance.getEntriesByType('navigation')[0];
                const resources =
                  window.performance.getEntriesByType('resource');
                return {
                  domContentLoadedMs: Math.round(
                    navigation.domContentLoadedEventEnd,
                  ),
                  visualSampleMs: Math.round(window.performance.now()),
                  scriptEncodedBytes: resources
                    .filter((resource) =>
                      /\.js$/.test(new URL(resource.name).pathname),
                    )
                    .reduce(
                      (size, resource) => size + resource.encodedBodySize,
                      0,
                    ),
                };
              })),
            });
          }
          if (process.env.AXE_CORE_PATH) {
            await page.setViewportSize({ width: 1280, height: 900 });
            await page.addScriptTag({ path: process.env.AXE_CORE_PATH });
            const result = await page.evaluate(async () => {
              const audit = await globalThis.axe.run({
                runOnly: [
                  'wcag2a',
                  'wcag2aa',
                  'wcag21a',
                  'wcag21aa',
                  'wcag22aa',
                ],
              });
              return audit.violations.map(({ id, impact, nodes }) => ({
                rule: id,
                impact,
                count: nodes.length,
                examples: nodes
                  .slice(0, 3)
                  .map(({ target, failureSummary }) => ({
                    target,
                    failureSummary,
                  })),
              }));
            });
            accessibility.push({ route: path, theme, violations: result });
          }
          if (path !== 'offline.html') {
            assert.equal(
              await page.evaluate(
                () => getComputedStyle(document.documentElement).colorScheme,
              ),
              theme,
            );
          }
          for (const width of widths) {
            await page.setViewportSize({ width, height: 900 });
            await stabilize(page);
            await inspect(page, `${theme}/${path}/${width}`);
            if (
              [
                'dashboard',
                'attendance',
                'academic-calendar',
                'reports',
              ].includes(path) &&
              (width === 375 || width === 1280)
            ) {
              await page.screenshot({
                path: join(evidence, `${theme}-${path}-${width}.png`),
              });
            }
          }
          if (path === 'academic-calendar') {
            await page.setViewportSize({ width: 375, height: 900 });
            await page
              .getByRole('button', { name: /Academic council meeting/ })
              .click();
            await page.getByRole('dialog').waitFor();
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'List View' }).click();
            await inspect(page, `${theme}/${path}/list/375`);
          }
        } catch (error) {
          failures.push({
            id: `${theme}/${path}`,
            error: error.message.slice(0, 500),
          });
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

if (['only', '1'].includes(process.env.CHECK_BROWSER_ZOOM)) {
  const extension = join(evidence, 'zoom-extension');
  mkdirSync(extension, { recursive: true });
  writeFileSync(
    join(extension, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Local CampusHR zoom check',
      version: '1',
      permissions: ['tabs'],
      background: { service_worker: 'worker.js' },
    }),
  );
  writeFileSync(
    join(extension, 'worker.js'),
    'chrome.runtime.onInstalled.addListener(() => {});',
  );
  const context = await chromium.launchPersistentContext(
    join(evidence, 'zoom-profile'),
    {
      channel: 'chromium',
      executablePath: process.env.ZOOM_CHROME_EXECUTABLE,
      headless: true,
      viewport: null,
      args: [
        '--window-size=1280,900',
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
      ],
    },
  );
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    const page = context.pages()[0] ?? (await context.newPage());
    const session = await configure(page, 'light');
    const scale = () => page.evaluate(() => devicePixelRatio);
    session.user = user;
    await visit(page, 'academic-calendar');
    const normalScale = await scale();
    const applied = await worker.evaluate(async (url) => {
      const tab = (await globalThis.chrome.tabs.query({})).find((item) =>
        item.url?.startsWith(url),
      );
      await globalThis.chrome.tabs.setZoom(tab.id, 2);
      return globalThis.chrome.tabs.getZoom(tab.id);
    }, base);
    assert.equal(applied, 2);
    await page.waitForFunction(
      (expected) => Math.abs(devicePixelRatio - expected) < 0.01,
      normalScale * 2,
    );
    for (const path of [
      'academic-calendar',
      'attendance',
      'reports',
      'dashboard',
      'employees',
      'settings',
    ]) {
      await visit(page, path);
      await inspect(page, `200%/${path}`);
    }
    console.log(
      'Actual Chromium tab zoom at 200% checked on six workspace routes.',
    );
  } finally {
    await context.close();
  }
}
writeFileSync(
  join(evidence, 'route-results.json'),
  JSON.stringify({ accessibility, performance, failures }, null, 2),
);
console.log(
  JSON.stringify(
    { routes: screens.length, widths, evidence, failures },
    null,
    2,
  ),
);
assert.deepEqual(failures, []);
