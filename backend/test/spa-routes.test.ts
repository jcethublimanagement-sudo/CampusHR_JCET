import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isRegisteredSpaRoute, REGISTERED_SPA_ROUTES } from '../src/app.js';

const VERCEL_JSON_PATH = new URL('../../vercel.json', import.meta.url);

function vercelRewriteMatches(
  rewrites: Array<{ source: string; destination: string }>,
  pathname: string,
): boolean {
  const spaSources = rewrites
    .filter((r) => r.destination === '/index.html')
    .map((r) => {
      // Convert Vercel path-to-regexp `:route(a|b)` and optional trailing slash to RegExp.
      const pattern = r.source.replace(/:[a-zA-Z0-9_]+\(([^)]+)\)/g, '(?:$1)');
      return new RegExp(`^${pattern}$`);
    });
  return spaSources.some((re) => re.test(pathname));
}

test('SPA fallback allows registered workspace routes and rejects removed or unknown paths in both Express and vercel.json', () => {
  const vercelConfig = JSON.parse(readFileSync(VERCEL_JSON_PATH, 'utf8')) as {
    rewrites: Array<{ source: string; destination: string }>;
  };

  // Vercel rejects a bare `/?` and fails the whole deploy; it must be `(/?)`.
  for (const { source } of vercelConfig.rewrites) {
    assert.doesNotMatch(source, /(?<!\()\/\?/, `Invalid source: ${source}`);
  }

  for (const route of [
    '/',
    '/login',
    '/login/',
    '/forgot-password',
    '/reset-password',
    '/create-account',
    '/privacy',
    '/delete-account',
    '/dashboard',
    '/employees',
    '/departments',
    '/attendance',
    '/leave',
    '/on-duty',
    '/academic-calendar',
    '/timetable',
    '/workload',
    '/substitution',
    '/exam-duty',
    '/circulars',
    '/work-assignments',
    '/onboarding',
    '/exits',
    '/training',
    '/appraisals',
    '/reports',
    '/accreditation',
    '/notifications',
    '/helpdesk',
    '/audit-logs',
    '/settings',
  ]) {
    assert.equal(
      isRegisteredSpaRoute(route),
      true,
      `Expected Express SPA allowlist to match ${route}`,
    );
    assert.equal(
      vercelRewriteMatches(vercelConfig.rewrites, route),
      true,
      `Expected vercel.json SPA rewrite to match ${route}`,
    );
  }

  for (const nonRoute of [
    '/documents',
    '/documents/',
    '/does-not-exist',
    '/robots.txt',
    '/sitemap.xml',
    '/.well-known/security.txt',
    '/assets/missing.js',
    '/api/v1/health',
    '/iclock/cdata',
  ]) {
    assert.equal(
      isRegisteredSpaRoute(nonRoute),
      false,
      `Expected Express to return 404 for ${nonRoute}`,
    );
    assert.equal(
      vercelRewriteMatches(vercelConfig.rewrites, nonRoute),
      false,
      `Expected vercel.json NOT to rewrite ${nonRoute} to /index.html`,
    );
  }

  assert.equal(REGISTERED_SPA_ROUTES.size, 30);
});
