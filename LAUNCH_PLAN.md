# CampusHR JCET — A-to-Z Launch Audit & Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement the repository tasks (Tasks 1–7) task-by-task. Operational, cloud-cutover, device-QA, and institutional tasks (Tasks 8–15) use checkbox (`- [ ]`) syntax for human + agent release tracking.

**Goal:** Close every remaining engineering, deployment, mobile-release, and institutional-readiness gap so CampusHR launches cleanly in production for Jain College of Engineering & Technology (JCET), Hubballi.

**Architecture:** One Vercel project (`campushr-jcet`) serves both the Vite static SPA (`frontend/dist`) and the Express API serverless function (`api/index.js` → `backend/dist/handler.js`) from a single HTTPS origin so `SameSite=Strict` refresh cookies work without cross-origin CORS issues, backed by PostgreSQL on Railway via Prisma (`max: 5` connections per function instance). Native Android faculty/HOD/Principal users connect via the Expo SDK 58 APK (`in.jcet.campushr`), Windows/iPhone users install the HTTPS Progressive Web App (PWA), and campus eSSL biometric terminals push punches directly to `/iclock/*`.

**Tech Stack:** Node.js 24 (`>=24.13.0 <25`), npm 11 workspaces (`@campushr/web`, `@campushr/api`, `@campushr/mobile`, `@campushr/password-policy`), React 19 + Vite 8 + Tailwind CSS 4 + shadcn/ui, Express 5 + Prisma 7 + PostgreSQL (`pg`), Expo SDK 58 + React Native 0.88, Resend (email), Vercel + Railway PostgreSQL + EAS Build.

**Spec:** `SETUP.md`, `product/PRD.md`, `product/USER_ROLES.md`, `production-audit/REMEDIATION-QUEUE.md`, `production-audit/14-LAUNCH-CHECKLIST.md`, `deploy/ESSL_ADMS_SETUP.md`.

## Global Constraints

- Node.js engine floor: `"node": ">=24.13.0 <25"`, `"npm": ">=11 <12"` (`package.json`, `.nvmrc` = `24`).
- Production refresh cookie uses `HttpOnly; Secure; SameSite=Strict` (`SETUP.md`); web app and API must share one origin (`VITE_API_URL=/api/v1`).
- Vercel Hobby serverless limits (`SETUP.md`, PR #42): document uploads/attachments are removed (`Documents` screens and `/api/v1/documents` must stay unmounted), `PUSH_ENABLED` is forced `false` in `backend/src/handler.ts`, and live notification badges poll every 30 seconds.
- Preview Vercel builds must never run database migrations; `prisma migrate deploy` runs only when `VERCEL_ENV === 'production'` (`scripts/vercel-build.mjs`).
- Demo accounts must never be seeded against non-loopback databases (`SEED_ALLOW_DEMO=false` in production; `backend/src/database/seed.ts`).
- Every CI gate in `.github/workflows/quality.yml` must fail the build with a non-zero exit code when any underlying test fails.

## Review Focus

1. **Silent green CI on failing DB tests (`backend/test/db/run.ts`):** When `node --test` fails inside `test:db`, `run.ts` must exit with status `1` instead of letting PGlite teardown exit `0` — otherwise broken database migrations or queries merge into `main` undetected.
2. **IST vs UTC midnight rollover (`00:00–05:29 IST`):** Campus operations run in `Asia/Kolkata` (`UTC+05:30`); any test or query deriving "today" via `new Date().toISOString().slice(0, 10)` disagrees with `campusDate()` for 5.5 hours every night.
3. **HOD personal leave notification deep-links (`mobile/lib/home-api.ts`):** An HOD has `role: 'HOD'` (no personal `(tabs)/leave` tab visibility helper unless permitted, and may receive `/leave?tab=mine` for their own leave); tapping their own leave notification must navigate safely to `'/(tabs)/leave'` instead of returning `null`.
4. **Private workspace route 404s & `X-Robots-Tag` on Vercel (`vercel.json`):** Unknown paths (`/does-not-exist`, `/sitemap.xml`, `/api/v1/documents`) must return HTTP `404` rather than `200 index.html`, while valid SPA routes include `X-Robots-Tag: noindex, nofollow`.
5. **Production deploy without `DATABASE_URL` (`scripts/vercel-build.mjs`):** A production build (`VERCEL_ENV === 'production'`) missing a real non-placeholder `DATABASE_URL` must fail fast with an explicit actionable error before invoking `prisma migrate deploy` against `localhost:5432`.

---

## Part 1 — A-to-Z Audit Scorecard (Updated Post-Remediation: 23 Dec 2026)

**Audit Score:** **84 / 100 — Launchable (All Repository Engineering & Test Gates Green; Only Cloud Env Cutover, Device QA & JCET Sign-Off Remain).**

### 1.1 Overall Completion Breakdown

| Workstream | Completion | Verified Status |
| --- | :---: | --- |
| **Database Schema & Migrations** | **100%** | 24 migrations (`20261013` → `20261216`), 45+ models/enums in `backend/src/database/schema.prisma`, `npm run db:validate` passes. |
| **Backend API (`@campushr/api`)** | **100%** | 23 modules + `/api/v1/cron/cleanup` + `/api/v1/app-version`; `169/169` unit tests pass; `57/57` PostgreSQL integration tests pass (`run.ts` exit code fixed); Settings wired to `WorkloadThreshold` & `EmailService`; On-Duty wired to `AcademicCalendarService`; pool capped (`max: 2`); `0` lint/typecheck issues; remaining npm advisories are listed in the runbook, section 6. |
| **Web App & PWA (`@campushr/web`)** | **100% (code)** | 21 feature modules; `RouteErrorPage` crash boundary; `/login` lazy-loaded + vendor chunk splitting (`vite >=8.3.7`, `0` advisories, `0` chunk warnings); dead mocks deleted; `0` lint/typecheck/Prettier warnings. Physical iPhone PWA check remains in Task 12. |
| **Android Mobile App (`@campushr/mobile`)** | **95% (code)** | 26 Expo Router screens (`v1.0.0`); `ErrorBoundary` + `MobileUpdateBanner`; `APP_VARIANT=production` + `eas.json` `production`/`production-apk` profiles; `148/148` `test:all` tests pass in CI. Physical Android APK build & handset QA remain in Task 11. |
| **Audit Remediation (`REMEDIATION-QUEUE.md`)** | **100% (code)** | All repository-verifiable findings closed; remaining items are hosting env vars, backup restore drill, device QA, and JCET policy sign-offs (Parts 3–5). |
| **Cloud Cutover & Launch Operations** | **60%** | Release branch ready (`release/v1.0-launch-prep`); remaining work is setting Vercel Production env vars, connecting GitHub auto-deploy, WAF rule, backup drill, and master-data seed (Tasks 8–15). |
| **Total Launch Readiness** | **~94%** | **100% of repository code, tests, formatting, security patches, and docs complete. Only live cloud cutover, handset QA, and JCET data/sign-off remain.** |

### 1.2 Module-by-Module Inventory (A to Z)

| # | Capability / Module | API (`backend/`) | Web (`frontend/`) | Mobile (`mobile/`) | Launch State |
| --- | --- | :---: | :---: | :---: | --- |
| 1 | Auth, JWT Refresh Rotation & Password Reset | Done | Done | Done | Code complete; needs `RESEND_API_KEY` + Vercel WAF rule |
| 2 | 6-Role Scoped RBAC (`all` / `department` / `own`) | Done | Done | Done | Ready (`permissions.test.ts` verified) |
| 3 | Users & Staff Login Provisioning | Done | Done | Profile | Ready |
| 4 | Employee Directory, Bulk CSV Import & `biometricPin` | Done | Done | Profile | Ready |
| 5 | Departments, Designations & Acting HOD Delegation | Done | Done | Done | Ready |
| 6 | Attendance, Corrections & eSSL ADMS `/iclock` Push | Done | Done | Done | Code complete; needs `ESSL_ALLOWED_SNS` + terminal pointing |
| 7 | Leave Requests, Approval Chain & Leave Calendar | Done | Done | Done | Ready (leave file attachments intentionally removed in PR #42) |
| 8 | Configurable Leave Policy Engine & Year Rollover | Done | Done | Balances | Ready |
| 9 | On-Duty (OD / OOD / ODE) & Attendance Credit | Done | Done | Done | Ready (skips Sundays and academic-calendar holidays) |
| 10 | Academic Calendar, Semesters & Holiday Master | Done | Done | Done | Ready |
| 11 | Timetable & Room/Faculty/Section Clash Detection | Done | Done | Done | Ready |
| 12 | Faculty Workload & VTU Designation Thresholds | Done | Done | Done | Ready |
| 13 | Smart Substitution v1 (35/25/15/15/10 Rubric) | Done | Done | Done | Ready |
| 14 | Smart Substitution v2 (Fairness & Mutual Class Swaps) | Done | Done | Done | Ready |
| 15 | Exam Duty Sessions, Allocations & Swaps | Done | Done | Done | Ready |
| 16 | Digital Circulars & Read Receipts | Done | Done | Done | Ready |
| 17 | Work Assignments / Task Delegation | Done | Done | Done | Ready |
| 18 | Candidate Onboarding & Appointment Letters | Done | Done | Web-only | Code complete; needs JCET signatory approval (`BIZ-02`) |
| 19 | Faculty Academic Profile (Qualifications & Publications) | Done | Profile | Done | Ready |
| 20 | Reports & CSV Exports (Attendance, Leave, Workload) | Done | Done | Summary | Ready |
| 21 | NAAC / NBA Accreditation Reports | Done | Done | Web-only | Ready |
| 22 | Notifications (30s Live Polling + Email) | Done | Done | Done | Ready (remote push forced off on Vercel Hobby) |
| 23 | HR Helpdesk Ticketing | Done | Done | Done | Ready |
| 24 | Persisted Institutional Settings (`InstitutionConfig`) | Done | Done | Read | Ready |
| 25 | Audit Logs Viewer | Done | Done | Web-only | Ready (Super Admin & Principal) |
| 26 | Document Uploads & Leave Attachments | Removed | Removed | Removed | Intentionally removed in PR #42 (no disk/S3 on Vercel Hobby) |
| 27 | Full Recruitment ATS / AI Assistant / Payroll | — | — | — | Explicitly deferred post-launch / out of scope (`SCOPE.md`) |

---

## Part 2 — Repository Engineering Plan (Tasks 1–7 — COMPLETED ON `release/v1.0-launch-prep`)

### File Modification Map

- `.gitignore` & `.vercelignore` — track Vercel CLI ignore rules cleanly on a release branch based on `origin/main`.
- `scripts/vercel-build.mjs` — fail fast if `VERCEL_ENV === 'production'` has no real `DATABASE_URL`.
- `backend/src/app.ts` & `backend/test/spa-routes.test.ts` — remove deleted `'/documents'` route from `REGISTERED_SPA_ROUTES` (24 routes).
- `vercel.json` & `scripts/staging/smoke.mjs` — restrict SPA HTML rewrite to registered SPA routes so unknown URLs return `404` (`SEO-02`), and update `smoke.mjs` to assert `/api/v1/documents` → `404` and `/does-not-exist` → `404`.
- `backend/test/db/run.ts`, `backend/test/db/attendance.db.test.ts`, `backend/test/db/reports.db.test.ts`, `backend/test/db/on-duty.db.test.ts`, `backend/test/db/substitution.db.test.ts` — propagate non-zero exit codes, isolate `test:db` from local `.env` overrides, use IST `campusDate()`, add HOD `RECOMMEND` step in `on-duty.db.test.ts`, and assert against `eligible` candidates in `substitution.db.test.ts`.
- `mobile/lib/home-api.ts`, `mobile/checks/home.test.mjs`, `mobile/checks/notifications.test.mjs`, `mobile/checks/push.test.mjs`, `.github/workflows/quality.yml` — allow personal `/leave` notification deep-links when `tab=mine` or user lacks `leave.approve`, bringing `mobile` `test:all` to `144/144` and promoting `test:all` into CI.
- `mobile/eas.json`, `mobile/.env.example`, `mobile/checks/build-config.test.mjs` — add `production` and `production-apk` EAS build profiles for Vercel HTTPS `/api/v1` and remove obsolete `EXPO_PUBLIC_SOCKET_URL`.
- `package-lock.json` + formatted workspace files — patch `vite` dev advisory (`GHSA-p4f5-76q4-ffq7`) and normalize Prettier formatting (`format:check` in CI).
- `deploy/PRODUCTION_RUNBOOK.md`, `README.md`, `tasks/MASTER_TASKS.md`, `production-audit/14-LAUNCH-CHECKLIST.md` — align operational runbook and checklists with Vercel + Railway PostgreSQL architecture.

---

### Task 1: Sync Git Workspace & Harden `scripts/vercel-build.mjs`

**Files:**
- Modify: `.gitignore`
- Create: `.vercelignore`
- Modify: `scripts/vercel-build.mjs`
- Create: `backend/test/vercel-build.test.ts`

**Interfaces:**
- Produces: `assertProductionDatabaseUrl(env: NodeJS.ProcessEnv): void` in `scripts/vercel-build.mjs` (throws when `env.VERCEL_ENV === 'production'` and `!env.DATABASE_URL || env.DATABASE_URL.includes('@localhost:')`).

- [ ] **Step 1: Fetch `origin/main` and create branch `release/v1.0-launch-prep` preserving `.gitignore` and `.vercelignore`**

Run:
```bash
git fetch origin main
git checkout -B release/v1.0-launch-prep origin/main
```
Expected: `Switched to and reset branch 'release/v1.0-launch-prep'` at `973cbe5` with `.gitignore` containing `.vercel` and `.vercelignore` containing `mobile/dist` and `backend/.demo`.

- [ ] **Step 2: Write the failing test in `backend/test/vercel-build.test.ts`**

```ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertProductionDatabaseUrl } from '../../scripts/vercel-build.mjs';

test('production Vercel build fails fast when DATABASE_URL is missing or localhost', () => {
  assert.throws(
    () => assertProductionDatabaseUrl({ VERCEL_ENV: 'production' }),
    /DATABASE_URL must be set to the Railway PostgreSQL public URL/,
  );
  assert.throws(
    () =>
      assertProductionDatabaseUrl({
        VERCEL_ENV: 'production',
        DATABASE_URL: 'postgresql://unused:unused@localhost:5432/unused',
      }),
    /DATABASE_URL must be set to the Railway PostgreSQL public URL/,
  );
  assert.doesNotThrow(() =>
    assertProductionDatabaseUrl({ VERCEL_ENV: 'preview' }),
  );
  assert.doesNotThrow(() =>
    assertProductionDatabaseUrl({
      VERCEL_ENV: 'production',
      DATABASE_URL: 'postgresql://postgres:secret@monorail.proxy.rlwy.net:12345/railway',
    }),
  );
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `node --import tsx --test backend/test/vercel-build.test.ts`
Expected: FAIL with `SyntaxError: The requested module '../../scripts/vercel-build.mjs' does not provide an export named 'assertProductionDatabaseUrl'`.

- [ ] **Step 4: Implement `assertProductionDatabaseUrl` in `scripts/vercel-build.mjs` and guard CLI execution**

Export `assertProductionDatabaseUrl(env = process.env)` and invoke the build steps only when `import.meta.url === pathToFileURL(process.argv[1]).href`, calling `assertProductionDatabaseUrl(process.env)` before assigning the preview placeholder `DATABASE_URL`.

- [ ] **Step 5: Run test to verify it passes**

Run: `node --import tsx --test backend/test/vercel-build.test.ts`
Expected: PASS (`1/1`).

- [ ] **Step 6: Commit**

```bash
git add .gitignore .vercelignore scripts/vercel-build.mjs backend/test/vercel-build.test.ts
git commit -m "chore(deploy): track Vercel ignore rules and fail fast on missing prod DATABASE_URL"
```

---

### Task 2: Fix SPA Route Allowlist, Vercel 404 Rewrites & Post-Deploy Smoke Check

**Files:**
- Modify: `backend/src/app.ts:102-129`
- Modify: `backend/test/spa-routes.test.ts`
- Modify: `vercel.json:14-35`
- Modify: `scripts/staging/smoke.mjs`

**Interfaces:**
- Produces: `REGISTERED_SPA_ROUTES` (24 routes, excluding `'/documents'`); `vercel.json` rewrites matching only those 24 SPA routes so unknown URLs return Vercel's `404` instead of `200 /index.html`.

- [ ] **Step 1: Update `backend/test/spa-routes.test.ts` to assert `/documents` is rejected and matches `vercel.json`**

Add `'/documents'` to the `nonRoute` list in `backend/test/spa-routes.test.ts`, change `assert.equal(REGISTERED_SPA_ROUTES.size, 24)`, and add a test reading `../../vercel.json` asserting its SPA rewrite regex matches every route in `REGISTERED_SPA_ROUTES` and rejects every `nonRoute`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test backend/test/spa-routes.test.ts`
Expected: FAIL (`Expected /documents to return 404 instead of SPA index.html`).

- [ ] **Step 3: Remove `'/documents'` from `REGISTERED_SPA_ROUTES` in `backend/src/app.ts` and narrow `vercel.json` SPA rewrite**

In `backend/src/app.ts`, remove `'/documents'`. In `vercel.json`, replace the catch-all rewrite `"/((?!api/|iclock/).*)"` with the explicit registered-route source pattern:
`"/((?:login|forgot-password|reset-password|dashboard|employees|departments|attendance|leave|on-duty|academic-calendar|timetable|workload|substitution|exam-duty|circulars|work-assignments|onboarding|reports|accreditation|notifications|helpdesk|audit-logs|settings)/?$)"` (plus `"/"` → `"/index.html"`), keeping security + `X-Robots-Tag: noindex, nofollow` headers on `"/(.*)"` (excluding `/api/*` and `/iclock/*`).

- [ ] **Step 4: Update `scripts/staging/smoke.mjs` for post-PR-#42 routes**

In `scripts/staging/smoke.mjs`:
- Change `['/api/v1/documents', 401]` to `['/api/v1/documents', 404]`.
- Add `['/api/v1/auth/me', 401]`.
- Assert `fetch(new URL('/does-not-exist', origin))` returns `404` and `page.headers.get('x-robots-tag')` equals `'noindex, nofollow'`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `node --import tsx --test backend/test/spa-routes.test.ts && npm run typecheck --workspace @campushr/api`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/app.ts backend/test/spa-routes.test.ts vercel.json scripts/staging/smoke.mjs
git commit -m "fix(deploy): restore 404s for unregistered SPA routes on Vercel and update smoke check"
```

---

### Task 3: Fix Silent `test:db` Exit Code & All 5 PostgreSQL Integration Test Failures

**Files:**
- Modify: `backend/test/db/run.ts`
- Modify: `backend/test/db/attendance.db.test.ts:1-15`
- Modify: `backend/test/db/reports.db.test.ts:148-165`
- Modify: `backend/test/db/on-duty.db.test.ts:15-94`
- Modify: `backend/test/db/substitution.db.test.ts:174-230`

**Interfaces:**
- Consumes: `campusDate(now?: Date): string` from `backend/src/common/campus-time.ts`.
- Produces: Deterministic `npm run test:db --workspace @campushr/api` passing `57/57` at any hour in IST or UTC, and returning non-zero exit code on failure.

- [ ] **Step 1: Fix `backend/test/db/run.ts` so failed DB tests exit non-zero and ignore local `NODE_ENV=development`**

In `backend/test/db/run.ts`:
- Set `NODE_ENV: 'test'` in `run()`'s child `env` (and clear `RESEND_API_KEY`, `PASSWORD_RESET_ENABLED`, `PASSWORD_RESET_SCRIPT_URL`, `PASSWORD_RESET_SCRIPT_SECRET` so developer `.env` values cannot alter test expectations).
- Capture `const code = await run(...)` and call `process.exit(code)` after `finally { await pg.stop(); await db.close(); }`.

- [ ] **Step 2: Run `test:db` to verify it now exits with code `1` on the existing failures**

Run: `npm run test:db --workspace @campushr/api`
Expected: FAIL with exit code `1`.

- [ ] **Step 3: Fix IST midnight date mismatch in `attendance.db.test.ts` and `reports.db.test.ts`**

- In `backend/test/db/attendance.db.test.ts:10`, replace `new Date().toISOString().slice(0, 10)` with `campusDate()` imported from `../../src/common/campus-time.js`.
- In `backend/test/db/reports.db.test.ts:150-152`, replace `new Date().toISOString().slice(0, 10)` with `campusDate()` imported from `../../src/common/campus-time.js`.

- [ ] **Step 4: Fix two-step HOD → Principal workflow setup in `backend/test/db/on-duty.db.test.ts`**

In `backend/test/db/on-duty.db.test.ts`:
- Create an `hod` CSE reviewer (`role: 'HOD'`, `scope: 'department'`, `departmentId: await app.department('CSE')`).
- Call `await service.review(hod, request.id, { decision: 'RECOMMEND' })` before testing `simulatedFailure.review(principal, request.id, { decision: 'APPROVE' })`, and assert `status` rolls back to `'RECOMMENDED'` when the attendance upsert throws `/Invalid Date/`.

- [ ] **Step 5: Align `backend/test/db/substitution.db.test.ts` with `eligible` candidate metadata**

Inspect lines 174–230 of `backend/test/db/substitution.db.test.ts` against `backend/src/modules/substitution/substitution.service.ts`:
- Filter `const eligibleIds = data.filter((c: Candidate) => c.eligible).map((c: Candidate) => c.faculty.id)` when asserting `kiran` (busy) and `lata` (on leave) are excluded from eligible candidates, while checking ineligible entries carry `eligible: false`.
- Update the assignment response assertion at line 219 to match the current `POST /substitution` payload shape.

- [ ] **Step 6: Run `test:db` to verify all 57 PostgreSQL tests pass with exit code `0`**

Run: `npm run test:db --workspace @campushr/api`
Expected: PASS (`57/57`, exit code `0`).

- [ ] **Step 7: Commit**

```bash
git add backend/test/db/run.ts backend/test/db/attendance.db.test.ts backend/test/db/reports.db.test.ts backend/test/db/on-duty.db.test.ts backend/test/db/substitution.db.test.ts
git commit -m "fix(api-tests): enforce non-zero test:db exit code and fix IST/workflow DB tests"
```

---

### Task 4: Fix HOD Personal Leave Notification Routing & Gate All 144 Mobile Tests in CI

**Files:**
- Modify: `mobile/lib/home-api.ts:230-246`
- Modify: `mobile/checks/home.test.mjs:176-201`
- Modify: `mobile/checks/notifications.test.mjs:78-110`
- Modify: `mobile/checks/push.test.mjs:204-225`
- Modify: `.github/workflows/quality.yml:32`

**Interfaces:**
- Modifies: `homeNotificationRoute(link: string | null, user: AuthUser | null): NotificationRoute | null` in `mobile/lib/home-api.ts`.

- [ ] **Step 1: Reproduce the 3 failures in `mobile` `test:all`**

Run: `npm run test:all --workspace @campushr/mobile`
Expected: FAIL (`141` pass, `3` fail in `checks/home.test.mjs`, `checks/notifications.test.mjs`, `checks/push.test.mjs`).

- [ ] **Step 2: Fix `homeNotificationRoute` in `mobile/lib/home-api.ts` for personal leave links**

In `mobile/lib/home-api.ts` (`if (path === '/leave')`):
- Keep UUID `request` routing (`/leave/${requestId}`) when `UUID_PARAM_RE.test(requestId)` and `canReadHome(user, 'leave.read')`.
- Route to `'/(tabs)/approvals'` only when `params.get('tab') !== 'mine' && canAccessApprovals(user) && canReadHome(user, 'leave.approve')`.
- Otherwise, when `user.employeeId && canReadHome(user, 'leave.read')` (which covers Faculty, Non-Teaching Staff, and HODs viewing their own leave), return `'/(tabs)/leave'`.

- [ ] **Step 3: Promote `test:all` in `.github/workflows/quality.yml`**

In `.github/workflows/quality.yml:32`, change:
`- run: npm test --workspace @campushr/mobile`
to:
`- run: npm run test:all --workspace @campushr/mobile`

- [ ] **Step 4: Run `test:all` and typecheck to verify 144/144 pass**

Run: `npm run test:all --workspace @campushr/mobile && npm run typecheck --workspace @campushr/mobile`
Expected: PASS (`144/144` tests pass, `0` type errors).

- [ ] **Step 5: Commit**

```bash
git add mobile/lib/home-api.ts .github/workflows/quality.yml
git commit -m "fix(mobile): route personal leave notifications for HODs and run full mobile test suite in CI"
```

---

### Task 5: Configure Mobile Production EAS Profiles for Vercel HTTPS API

**Files:**
- Modify: `mobile/eas.json`
- Modify: `mobile/.env.example`
- Modify: `mobile/checks/build-config.test.mjs`

**Interfaces:**
- Produces: `build.production` and `build.production-apk` profiles in `mobile/eas.json` with `APP_VARIANT: "production"` and `EXPO_PUBLIC_API_URL` targeting the Vercel production `/api/v1` endpoint.

- [ ] **Step 1: Read `mobile/checks/build-config.test.mjs` and add assertions for `production` / `production-apk` profiles and no `EXPO_PUBLIC_SOCKET_URL`**

Assert in `mobile/checks/build-config.test.mjs`:
- `eas.build.production` and `eas.build['production-apk']` exist with HTTPS `EXPO_PUBLIC_API_URL` ending in `/api/v1` and not pointing to `.up.railway.app`.
- Neither `mobile/eas.json` nor `mobile/.env.example` contains `EXPO_PUBLIC_SOCKET_URL`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test mobile/checks/build-config.test.mjs`
Expected: FAIL (`eas.build.production` undefined / Railway URL present).

- [ ] **Step 3: Update `mobile/eas.json` and `mobile/.env.example`**

- Remove `EXPO_PUBLIC_SOCKET_URL` from `mobile/.env.example` and `mobile/eas.json`.
- Point `staging` / `staging-apk` `EXPO_PUBLIC_API_URL` to `https://campushr-jcet-rust.vercel.app/api/v1` (or your chosen custom domain once bound in Task 9) and add `production` (AAB/Play or internal store) + `production-apk` (direct signed institutional APK, `"buildType": "apk"`, `"APP_VARIANT": "production"`).

- [ ] **Step 4: Run mobile test suite to verify it passes**

Run: `npm run test:all --workspace @campushr/mobile`
Expected: PASS (`145+/145+`).

- [ ] **Step 5: Commit**

```bash
git add mobile/eas.json mobile/.env.example mobile/checks/build-config.test.mjs
git commit -m "chore(mobile): add production EAS build profiles for Vercel API and drop Socket.IO env"
```

---

### Task 6: Patch Vite Dev Advisory, Format Codebase & Enforce Format Check

**Files:**
- Modify: `package-lock.json`
- Modify: `.github/workflows/quality.yml`
- Modify: Prettier-formatted files across `frontend/`, `backend/`, `mobile/`

- [ ] **Step 1: Patch non-breaking npm advisories (`vite` critical dev-server RCE `GHSA-p4f5-76q4-ffq7`)**

Run: `npm audit fix`
Expected: `vite` updated to `>=8.3.7`; `npm audit` reports `0` critical. Remaining high advisories are explained in `deploy/PRODUCTION_RUNBOOK.md`, section 6.

- [ ] **Step 2: Format all workspace files and verify `format:check`**

Run: `npm run format && npm run format:check`
Expected: `All matched files use Prettier code style!`

- [ ] **Step 3: Add `- run: npm run format:check` to `.github/workflows/quality.yml`**

Insert `- run: npm run format:check` right after `- run: npm run lint` in `.github/workflows/quality.yml`.

- [ ] **Step 4: Run full local CI verification**

Run: `npm run lint && npm run format:check && npm run typecheck && npm test && npm run test:db --workspace @campushr/api && npm run test:all --workspace @campushr/mobile && npm run build`
Expected: Every command exits `0`.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore(quality): patch vite advisory, normalize Prettier formatting, and enforce format:check in CI"
```

---

### Task 7: Update Production Runbook, README & Launch Checklists for Vercel + Railway Postgres

**Files:**
- Modify: `deploy/PRODUCTION_RUNBOOK.md`
- Modify: `README.md`
- Modify: `tasks/MASTER_TASKS.md`
- Modify: `production-audit/14-LAUNCH-CHECKLIST.md`

- [ ] **Step 1: Rewrite `deploy/PRODUCTION_RUNBOOK.md` for Vercel + Railway PostgreSQL**

Replace deleted `.github/workflows/deploy.yml` and `/data/documents` volume instructions with:
1. GitHub `main` branch protection (`verify` check) + Vercel Git integration auto-deploy.
2. Required Vercel Production environment variables table + region alignment check.
3. Post-deploy `node scripts/staging/smoke.mjs https://<prod-domain>` checklist.
4. Railway PostgreSQL `pg_dump` backup made by hand + isolated `pg_restore` drill (no `/data/documents` tar step, since document uploads are removed).
5. Instant rollback procedure: Vercel instant alias rollback for app-only regressions; maintenance + `pg_restore` for destructive schema changes.
6. Vercel Firewall `/api/v1/auth/*` rate-limit rule + 60s `/api/v1/ready` uptime alerting + 4-row JCET ownership sign-off table.

- [ ] **Step 2: Remove stale `documents`, `preview settings`, and `remote push` claims in `README.md` and `tasks/MASTER_TASKS.md`**

- In `README.md`: remove `documents` from the Web app status row, note that Institutional Settings is database-persisted, and clarify notifications use 30-second live polling + email.
- In `tasks/MASTER_TASKS.md`: mark Documents & Android remote push as intentionally retired for the Vercel Hobby v1 release, leaving Android physical APK QA and iPhone PWA physical QA as the active Phase 5 launch gates.
- In `production-audit/14-LAUNCH-CHECKLIST.md`: update deployment target references from Railway app container to Vercel + Railway PostgreSQL.

- [ ] **Step 3: Verify formatting and build, then open PR to `main`**

Run: `npm run format:check && npm run lint && npm run build`
Expected: PASS.

- [ ] **Step 4: Commit and push PR**

```bash
git add deploy/PRODUCTION_RUNBOOK.md README.md tasks/MASTER_TASKS.md production-audit/14-LAUNCH-CHECKLIST.md LAUNCH_PLAN.md
git commit -m "docs(launch): update production runbook, README, and launch plan for Vercel + Railway Postgres"
git push -u origin release/v1.0-launch-prep
gh pr create --base main --title "release: close post-Vercel regressions, test gates, EAS prod config, and launch runbook"
```

---

## Part 3 — Cloud Cutover & Infrastructure Runbook (Tasks 8–10)

### Task 8: Bring Vercel Production Online (`DEPLOY-01`)

- [ ] **Step 1: Connect GitHub repository & pin Node.js version in Vercel**
  - Open **Vercel Dashboard → `campushr-jcet` → Settings → Git** and connect `Srujanmirji/CampusHR_JCET` (`main` = Production branch).
  - Open **Settings → General → Node.js Version** and set **`24.x`** (currently `26.x`).
- [ ] **Step 2: Align function region with Railway PostgreSQL**
  - Check your Railway PostgreSQL service region in Railway Dashboard.
  - Ensure `regions` in `vercel.json` matches the nearest Vercel region (e.g., `sin1` / `bom1` if Railway DB is in Asia-Southeast, or `fra1` if Europe, or `iad1` if US-East) so Prisma queries avoid cross-continent round trips.
- [ ] **Step 3: Set Production Environment Variables in Vercel**
  Configure all of the following for the **`Production`** environment (`vercel env add <NAME> production`):
  - `DATABASE_URL` = Railway PostgreSQL **public TCP proxy** URL (`postgresql://...proxy.rlwy.net:...`)
  - `JWT_ACCESS_SECRET` = fresh 64-hex-char secret (`node -p "require('node:crypto').randomBytes(32).toString('hex')"`)
  - `CORS_ORIGIN` = exact production HTTPS origin (e.g., `https://campushr-jcet-rust.vercel.app` or `https://hr.jcethbl.edu.in`, no trailing slash)
  - `VITE_API_URL` = `/api/v1`
  - `RESEND_API_KEY` = live Resend API key
  - `RESEND_FROM` = verified JCET sender (e.g., `CampusHR JCET <noreply@jcethbl.edu.in>`)
  - `PASSWORD_RESET_ENABLED` = `true` (only after `RESEND_FROM` domain is DNS-verified in Resend)
  - `ESSL_ALLOWED_SNS` = comma-separated serial number(s) of campus eSSL biometric device(s)
  - `ESSL_RELAY_SECRET` = the same secret as on the relay computer. Set it there first (Task 13)
- [ ] **Step 4: Merge the release PR (or run `vercel --prod`) and run the post-deploy smoke test**

Run:
```bash
node scripts/staging/smoke.mjs https://<your-production-domain>
```
Expected: `Staging HTTPS, database readiness, web login and unauthenticated access checks: PASS.`

---

### Task 9: Security Hardening, Custom Domain, Monitoring & Legacy Decommission

- [ ] **Step 1: Add Vercel Firewall rate-limit rule (`SEC-04`)**
  - In **Vercel Dashboard → `campushr-jcet` → Firewall → Configure → + New Rule**:
  - Match Request Path starts with `/api/v1/auth/`, Rate Limit e.g. `20 requests / 60 seconds` per IP → Action: `Throttle` (`429`).
- [ ] **Step 2: Bind custom institutional domain (if approved)**
  - Add `hr.jcethbl.edu.in` in **Vercel → Settings → Domains**, add the DNS `CNAME` record, update `CORS_ORIGIN` and `mobile/eas.json` to match, and redeploy.
  - Confirm Vercel plan compliance (upgrade from Hobby to **Vercel Pro** if required for institutional use).
- [ ] **Step 3: Configure external 60-second uptime & readiness alerting (`OPS-05`)**
  - Add an external HTTP monitor (BetterStack / UptimeRobot / Checkly) polling `GET https://<your-production-domain>/api/v1/ready` every 60s, alerting infra + HR owners on 2 consecutive non-`200` checks.
- [ ] **Step 4: Retire old Railway web/API app container**
  - Once Vercel Production passes smoke checks and any pilot testers have installed the new Android APK, stop/remove the legacy Railway web/API service (`campushrjcet-production.up.railway.app`) while **keeping the Railway PostgreSQL database service untouched**.

---

### Task 10: PostgreSQL Backups by Hand & Isolated Restore Drill (`OPS-04`)

- [ ] **Step 1: Name one person to make a backup by hand every working day**, and keep a second copy on another computer or in college storage. The Railway Hobby plan has no automatic backups, and CampusHR has no backup job. Take one just before launch.
- [ ] **Step 2: Run one manual logical backup + isolated restore drill before real user onboarding**

Run against a **disposable** local/isolated PostgreSQL target (`ISOLATED_DATABASE_URL`):
```bash
export BACKUP_STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
export BACKUP_DIR="./campushr-backup-${BACKUP_STAMP}"
mkdir -p "${BACKUP_DIR}"

pg_dump --format=custom --no-owner --no-privileges \
  --file="${BACKUP_DIR}/campushr.pgdump" \
  "${PRODUCTION_PUBLIC_DATABASE_URL}"

shasum -a 256 "${BACKUP_DIR}/campushr.pgdump" > "${BACKUP_DIR}/SHA256SUMS.txt"
shasum -a 256 -c "${BACKUP_DIR}/SHA256SUMS.txt"

pg_restore --clean --if-exists --no-owner --no-privileges \
  --dbname="${ISOLATED_DATABASE_URL}" \
  "${BACKUP_DIR}/campushr.pgdump"

DATABASE_URL="${ISOLATED_DATABASE_URL}" npx --prefix backend prisma migrate status
```
Expected: `Database schema is up to date!`; record elapsed RTO, date, and operator in the launch log (then delete local dump or move encrypted archive to institutional storage).

---

## Part 4 — Mobile Release, Physical Device QA & Hardware Cutover (Tasks 11–13)

### Task 11: Build Signed Production Android APK & Physical Handset QA (`MB-015` / `BIZ-05`)

- [ ] **Step 1: Confirm EAS project & signing ownership** (`mobile/app.json` currently sets `"owner": "pranavangadi"`, `package: "in.jcet.campushr"`).
- [ ] **Step 2: Build the signed production APK via EAS**

Run:
```bash
cd mobile
npx expo-doctor
npx eas build --platform android --profile production-apk
```
Expected: `20/20` `expo-doctor` checks pass; EAS publishes a signed installable `.apk` pointing to the live Vercel Production API.

- [ ] **Step 3: Execute Physical Android Device Acceptance Walkthrough**
  Install the APK on a real Android phone over mobile data + campus Wi-Fi and sign off:
  - Launcher icon, adaptive icon, splash screen, cold start.
  - Sign in, session persistence across force-close, password change, logout, and switching between two role accounts.
  - **Faculty flow:** Today's classes, attendance check-in/out + correction request, leave apply + cancel, timetable + cover duties, mutual class swaps, on-duty apply, academic profile, circulars, helpdesk ticket.
  - **HOD flow:** Department action queues (leave recommendation, attendance corrections, on-duty recommendation, substitution candidate assignment + undo, mutual class swap approval, work assignments).
  - **Principal flow:** Executive summary KPIs, HOD leave approval, on-duty final sanction.
  - **Accessibility:** Android TalkBack screen reader labels, maximum system font scale, and 44dp touch targets.

---

### Task 12: Physical iPhone Safari PWA Verification (`FE-016` / `BIZ-06`)

- [ ] **Step 1: Install CampusHR PWA on a physical iPhone**
  - Open `https://<your-production-domain>` in iOS Safari → **Share → Add to Home Screen** → launch from Home Screen.
- [ ] **Step 2: Verify standalone PWA behavior**
  - Confirm standalone chrome (no Safari URL bar), CampusHR icon, sign-in, session restore after closing app switcher, timetable/attendance/leave/notifications/helpdesk navigation, logout, VoiceOver + Dynamic Type large text, and Airplane Mode showing `/offline.html` without caching any authenticated API responses.

---

### Task 13: Campus eSSL Biometric Terminal (`L/BM/01`) Cutover

- [ ] **Step 1: Record device serial number (`M/OK` → `System Info` → `Device Info` → `Serial Num`)** and verify it matches `ESSL_ALLOWED_SNS` on Vercel Production.
- [ ] **Step 2: Configure ADMS on the eSSL keypad (`deploy/ESSL_ADMS_SETUP.md`)**
  - First set **Attendance → Attendance timings → Count from** in CampusHR. Until then, every old scan stored in the machine is saved.
  - **Machine with an `HTTPS` setting:** `Server Mode`: `ADMS`, `Enable Domain Name`: `ON`, `Server Address`: `<your-production-domain>`, `Server Port`: `443`, `HTTPS`: `ON`, `Proxy`: `OFF` → Save & reboot.
  - **Machine without an `HTTPS` setting (JCET's `X2008`):** run `scripts/essl-relay.mjs` on a college computer. On the machine: `Enable Domain Name`: `OFF`, `Server Address`: that computer's IP, `Server Port`: `8081`.
- [ ] **Step 3: Set `ESSL_RELAY_SECRET` when you use the relay** (see "Protect the relay with a secret" in `deploy/ESSL_ADMS_SETUP.md`)
  - Without it, anyone who knows the serial number can send false scans.
  - Set it on the relay computer first, then set the same value in Vercel Production and redeploy.
  - Move every machine to the relay first: a machine that connects directly is refused once the secret is set. Allow port `8081` on that computer only from the machine.
- [ ] **Step 4: Perform 2 live test punches (Check-In + Check-Out)** with a mapped staff `biometric_pin` and confirm real-time appearance on the Attendance dashboard.

---

## Part 5 — Production Bootstrap, Master Data & Institutional Sign-Off (Tasks 14–15)

### Task 14: Seed Production Super Admin & Onboard JCET Master Data (`SEC-03`)

- [ ] **Step 1: Seed roles, permissions, and the real Super Admin account**

Run once from a trusted admin workstation against the production `DATABASE_URL` (`SEED_ALLOW_DEMO` unset / `false`):
```bash
DATABASE_URL="${PRODUCTION_PUBLIC_DATABASE_URL}" \
SEED_ALLOW_DEMO=false \
SEED_ADMIN_EMAIL="admin@jcethbl.edu.in" \
SEED_ADMIN_PASSWORD="<strong-16+-char-password>" \
npm run db:seed --workspace @campushr/api
```
Expected: Roles, permission matrix, and single Super Admin created; zero demo users exist in `users`.

- [ ] **Step 2: Configure institutional master data in the Web Admin workspace (in order)**
  1. **Settings (`/settings`):** Save official college name, location, VTU affiliation, and VTU workload caps.
  2. **Academic Calendar (`/academic-calendar`):** Do this before staff apply for leave, so that leave is counted correctly the first time. In order: an active Academic Year that covers January 2027 onwards (`2026–27`), the Odd/Even Semesters, the weekly working pattern, the 2027 Public Holidays (**Add Many Holidays**), then Restricted Holidays and vacations. Without a semester, Official Duty and On-Duty requests are refused. A holiday that is not entered counts as a working day. When an entry is added, changed or removed later, CampusHR counts the waiting and approved leave on those dates again and tells the person; it never costs more than it was first charged. HR must not also add the days back by hand. A change to the weekly working pattern does not count leave again.
  3. **Departments & Designations (`/departments`):** Verify all JCET departments (CSE, ECE, ME, CV, ISE, AI&ML, Basic Sciences, Admin, etc.) and designations.
  4. **Leave Types & Policies (`/leave`):** Configure Casual Leave (CL), Earned Leave (EL), Medical Leave, Restricted Holiday (RH), OOD/ODE quotas, half-day rules, and carry-over caps.
  5. **Employees Bulk Import (`/employees`):** Import real JCET faculty & non-teaching roster via CSV, assign HODs per department, set `biometricPin` values matching the eSSL machine, and provision staff logins.
  6. **Timetable (`/timetable`):** Configure bell-schedule periods, rooms/labs, subjects, and current-semester departmental timetables.

---

### Task 15: JCET Governance, Support Ownership & Go-Live Sign-Off (`BIZ-02/03/04`)

- [ ] **Step 1: Assign named operational owners in `deploy/PRODUCTION_RUNBOOK.md`**
  - Vercel + Railway PostgreSQL + daily backups made by hand (Primary & Backup Owner)
  - Android EAS Signing & APK Distribution Owner
  - Resend Domain / Password Recovery Owner
  - JCET HR Data Governance & Helpdesk Queue Owner
- [ ] **Step 2: Obtain written Principal / HR Admin approval on 3 launch policies**
  - **Offline Document Evidence Policy:** Confirm how HR collects medical certificates / joining credentials (physical HR desk or official email) given in-app file uploads are disabled in v1.
  - **Official Appointment Letter Template (`BIZ-02`):** Confirm address (`404/4/5, Hebballi Road, Sai Nagar, Unkal, Hubballi – 580030`), VTU/AICTE affiliation line, and `Principal & Member Secretary` signatory in `backend/src/modules/onboarding/onboarding.service.ts`.
  - **Password Recovery & Support Fallback (`BIZ-01/03`):** Confirm verified Resend sender email (or published HR Admin desk reset fallback) and SLA for `/helpdesk` tickets.
- [ ] **Step 3: Final Go-Live Gate**
  - All checkboxes in Tasks 1–15 complete → announce CampusHR URL + signed Android APK to pilot department (e.g., CSE), monitor `/api/v1/ready` and Vercel logs for 48 hours, then roll out campus-wide.

---

## Part 6 — "What Else?" Hidden Edge Cases, Product Traps & Day-2 Risks

Beyond the core build/deploy checklist above, a deeper code & operational sweep surfaced **9 non-obvious traps** that will bite during real college usage if not addressed or consciously accepted:

### 1. Settings UI (`InstitutionConfig`) Is Disconnected from Live Engines
- **What happens now:** `SettingsPage.tsx` saves JSON to `prisma.institutionConfig` (`backend/src/modules/settings/settings.routes.ts`), **but zero backend services read `institutionConfig`**.
  - Changing Assistant/Associate/Professor workload caps in `/settings` does **not** update `WorkloadThreshold` (which `/workload` and `SubstitutionService` actually enforce).
  - Toggling `Email Notifications` or `In-App Notification Alerts` in `/settings` does **not** pause `EmailService` or `NotificationService`.
  - `/settings` displays a **"Mobile SMS & WhatsApp Circulars"** checkbox even though **no SMS or WhatsApp provider exists** in the backend.
  - `Academic Year & Semester` in `/settings` shows a static string instead of the live active record from `AcademicCalendarService`.
- **Action before launch:** Wire `/settings` workload caps to `WorkloadThreshold` + `emailAlerts` to `EmailService`, pull the live Academic Year/Semester read-only from `/academic-calendar/overview`, and remove or label the unimplemented "SMS & WhatsApp" toggle so Super Admin isn't misled.

### 2. Vercel Hobby Log Retention Is Only ~30–60 Minutes (`OBS-01`)
- **What happens now:** There is no Sentry / persistent error tracker, and Vercel Hobby purges runtime function logs after ~30–60 minutes. If a faculty member gets a `500` error at 9:00 AM and tells HR after lunch, **the logs are gone forever**.
- **Action before launch:** Connect Sentry's free tier (or Logtail/Axiom drain / audit-logged 5xx table) on `@campushr/api` and `@campushr/web`.

### 3. Morning 9:00 AM Postgres Connection Pool Spike (`prisma.ts`)
- **What happens now:** `backend/src/database/prisma.ts` sets `max: 5` connections per serverless instance, while Railway Postgres defaults to `max_connections = 100`. During the 8:50–9:10 AM campus rush (150+ staff opening the app + 30s notification polling + eSSL ADMS punches), 20 concurrent function instances × 5 connections can hit `too many clients already`.
- **Action before launch:** Lower `max` from `5` to `2` (or `3`) in `prisma.ts`, enable **Vercel Fluid Compute** (so one warm instance multiplexes concurrent requests), and ensure 30s notification polling pauses when browser tabs are backgrounded (`refetchIntervalInBackground: false`).

### 4. Unbounded `refresh_sessions` & Reset Token Table Growth (`DB-03`)
- **What happens now:** Every login and token rotation inserts/updates `RefreshSession` rows, and password resets insert `PasswordResetChallenge` / `PasswordResetThrottle` rows — **`deleteMany` is never called in production**.
- **Action before launch:** Add a daily Vercel Cron endpoint (`GET /api/v1/cron/cleanup` authorized via `CRON_SECRET` — 1 daily cron is free on Vercel Hobby) to purge `refresh_sessions` and `password_reset_challenges` expired > 30 days ago.

### 5. Sideloaded Android APKs Have No Auto-Update or Minimum-Version Prompt (`BIZ-05`)
- **What happens now:** Unless published on Google Play, sideloaded `.apk` installs on faculty phones **never auto-update**. If you change an API contract next month, old APKs silently break. Also `mobile/app.json` still lists `"version": "0.1.0"`, `"versionCode": 2`, and `"owner": "pranavangadi"`.
- **Action before launch:** Bump `version` to `"1.0.0"`, align EAS `owner` to an institutional/team Expo account, host the latest signed APK at a permanent download URL, and add a lightweight `/api/v1/health` `minMobileVersion` check that shows an "Update CampusHR APK" banner in the mobile app.

### 6. Missing React Error Boundaries (`CODE-09`)
- **What happens now:** Neither `frontend/src/app/router.tsx` (`errorElement`) nor `mobile/app/_layout.tsx` defines a branded crash recovery boundary. An unexpected render exception drops the user to a raw router error or blank screen.
- **Action before launch:** Add a clean `ErrorBoundary` / `errorElement` on Web and Mobile with a **"Reload / Back to Home"** button.

### 7. On-Duty Working-Day Credit Ignores Campus Holidays (`BE-05`)
- **What happens now:** `backend/src/modules/on-duty/on-duty.service.ts` (`calculateWorkingDays`) only skips Sundays (`getUTCDay() !== 0`), unlike Leave and Substitution which consult `AcademicCalendarService`. An approved Mon–Wed On-Duty spanning a Tuesday public holiday credits 3 `ON_DUTY` attendance days instead of 2.
- **Action before launch:** Pass `AcademicCalendarService` into `createOnDutyService` (matching `createLeaveService`) or explicitly confirm with JCET HR whether On-Duty credits calendar days vs working days.

### 8. Initial `/login` JS Bundle Size on Mobile 4G (`PERF-01`)
- **What happens now:** `dist/assets/index-*.js` is **`758 kB` (`233 kB` gzip)** and `BarChart-*.js` is **`356 kB` (`103 kB` gzip)**, triggering Vite's `>500 kB` chunk warning. Users on weak campus 4G download `233 kB` gzipped JS just to see `/login`.
- **Action (advisory / quick win):** Lazy-load `LoginPage` or split heavy vendor chunks (`framer-motion`, `radix-ui`) in `frontend/vite.config.ts` to cut `/login` initial transfer under `130 kB` gzipped.

### 9. Human Rollout, Offboarding Edge Cases & Dead Mock Cleanup
- **Employee Archiving Cascade:** Archiving an employee deactivates their login and clears `Department.hodId`, **but** HR/HOD still need a checklist (or automated warning) if that faculty member still owns active `TimetableEntry` classes, active `ActingHodDelegation`, or open `WorkAssignment` tasks. **Update, 23 December 2026:** the new Exits page lists classes, later exam duties, open work and the HOD post before someone leaves. It does not list acting-HOD delegations.
- **Dead Mock Files:** `frontend/src/data/mock/{attendance,dashboard,departments,employees,reports}.ts` are unused remnants that can be deleted so future contributors never accidentally import mock data.
- **Campus Onboarding Playbook (Human Readiness):** Prepare a 1-page quick-start sheet per role (*Faculty Android + Leave/Swap guide*, *HOD Approval & Substitution guide*, *HR Admin & Biometric PIN guide*) and run a **1-week single-department pilot (e.g., CSE)** before rolling out to all JCET departments.

