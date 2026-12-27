# Mobile App Specification

## Stack

- React Native
- Expo
- TypeScript
- Expo Router
- TanStack Query
- React Hook Form
- Zod
- Expo Notifications

## Primary Users

- Faculty
- Non-Teaching Staff
- HOD
- Principal (Executive Governance & Approvals)

## Screens

- Splash
- Login
- Home
- Timetable
- Attendance
- Leave
- Leave Request
- Notifications
- Documents
- Profile
- Settings

## Mobile Folder Structure

```text
app/
├── (auth)/
├── (tabs)/
├── leave/
├── documents/
└── profile/
```

## Current integration limits

Today and dated week views load the signed-in employee’s regular classes plus exact-date server substitution duties. Refresh, foreground return and a minute clock keep coverage/date/status current. Missing employee links or teaching permissions prevent requests. The Timetable screen requires a real account; failed live requests never become sample classes. See [dated timetable evidence](ios-docs/TIMETABLE.md).

Leave → Class coverage now uses server-approved leave, affected classes, candidate scores and eligibility. Authorized managers can confirm assignment, document no substitute needed and undo coverage. Recipient duties refresh from the server; the old local assignment store/modal are removed. See [substitution verification](ios-docs/SUBSTITUTION.md). Native session persistence and restart restoration are implemented; see [session evidence](ios-docs/NATIVE_SESSION.md). Attendance now loads own records/history and supports permitted explicit punches and correction requests. Its UTC policy and write-recovery limits are described in [attendance verification](ios-docs/ATTENDANCE.md). Android remote push delivery requires a development or standalone build and Firebase configuration.

Home summaries use authenticated APIs for own regular classes, attendance, casual leave, workload and latest notifications. Accounts without an employee link never request personal employee summaries. Home has no demo-data fallback; see [Home verification and limits](ios-docs/HOME.md).

Run `npm run test --workspace @campushr/mobile` for session, schedule, attendance, leave, coverage, notification API and live-lifecycle regression checks.

The protected notification inbox now provides own pagination, confirmed read/read-all, a shared Home unread count and current-token Socket.IO refresh. Safe links open permitted native screens. No employee link is needed for notifications. See [in-app notification verification](ios-docs/NOTIFICATIONS.md); see [IOS-010 remote push implementation and device gate](ios-docs/REMOTE_PUSH.md).

## Role-Based Navigation & Principal Experience (Phase 2)

- **Canonical Roles (`lib/roles.ts`):** Uses exact backend role names (`Super Admin`, `HR Admin`, `Principal`, `HOD`, `Faculty`, `Non-Teaching Staff`).
- **Tab Matrix (`app/(tabs)/_layout.tsx`):**
  - `Faculty`: Home, Timetable, Attendance, Leave, Profile
  - `HOD`: Home, Approvals, Timetable, Workload, Profile
  - `Principal` / Executive: Home, Approvals, Profile
  - `Non-Teaching Staff`: Home, Attendance, Leave, Profile
- **Principal Governance (`components/home/PrincipalHome.tsx`, `lib/principal-api.ts`):** Fetches live institutional KPIs from `GET /api/v1/reports/summary`, pending leave escalations from `GET /api/v1/leaves/requests?awaitingMe=true`, and HOD-recommended On-Duty requests from `GET /api/v1/on-duty?status=RECOMMENDED&view=approvals-queue`.
- **Remaining Limits:** Physical-device UI walkthroughs for Principal and Non-Teaching Staff accounts, pre-existing `react-native-safe-area-context` / Expo Router typed-route TypeScript warnings, and Phase 4 items (Document Expiry badges, Notification deeplinks) remain open.

## Live Academic Calendar & HOD Action Center (Phase 3)

- **Timetable Academic Calendar (`app/(tabs)/timetable.tsx`, `lib/calendar-api.ts`):** Loads active academic year, current semester, working-day count, upcoming holidays, and upcoming academic/exam events from `GET /api/v1/academic-calendar/overview` with UTC date formatting, loading/error/empty states, and navigation to `/calendar`.
- **HOD Action Center (`components/home/HodHome.tsx`):** Displays live, permission-gated counts and previews for department Leave approvals, Attendance corrections (`GET /api/v1/attendance/corrections?status=PENDING`), On-Duty recommendations (`GET /api/v1/on-duty?view=approvals-queue&status=PENDING`), Submitted Work Assignments (`GET /api/v1/work-assignments?view=assigned-by-me&status=SUBMITTED`), and uncovered classes, with direct navigation and focus/foreground refresh.

## Refinement, Document Expiry & Notification Deep Links (Phase 4)

- **TypeScript & Tests:** `npm --prefix mobile run typecheck` passes with 0 errors (`types/react-native-safe-area-context.d.ts`, `types/expo-router-routes.d.ts`). `npm --prefix mobile test` runs the 6 Node-compatible test suites (29/29 passing); legacy CJS-mocked `checks/*.test.mjs` files remain under `npm run test:legacy --workspace @campushr/mobile`.
- **Document Expiry Warnings (`lib/documents-api.ts`, `components/profile/DocumentsPanel.tsx`):** Computes UTC-normalized expiry status (`Valid`, `Expiring Soon` within `DOCUMENT_EXPIRY_WARNING_DAYS = 30`, `Expired`, `No Expiry Date`) with accessible text + color badges.
- **Notification Deep Links (`lib/home-api.ts`, `lib/push-sync.ts`, `lib/push-context.tsx`, `app/notifications.tsx`):** `homeNotificationRoute()` maps `/leave`, `/attendance`, `/on-duty`, `/exam-duty`, `/work-assignments`, `/documents`, `/substitution`, `/timetable`, `/academic-calendar`, `/circulars`, `/dashboard`, and `/notifications` while enforcing role/permission checks and blocking signed-out/unsafe URLs.
- **Known Environment Limit:** `expo export` on Windows paths containing `!` (`PRANAV!!`, `Mini Project!`) hits a Metro `exports` file-existence check on `expo-router/entry`; clone into a path without `!` for local Metro bundle exports and device builds.

## Release Readiness & Bundle Verification (Phase 5)

- **Clean-Path Metro Bundle Export:** Verified in `C:\Projects\CampusHR_JCET\mobile` (after `npm ci` and branding/dependency updates) using `npx expo export --platform android --platform ios`:
  - Android Hermes bundle: `1866` modules (`5.5MB` `.hbc`)
  - iOS Hermes bundle: `1843` modules (`5.3MB` `.hbc`)
  - 36 bundled assets including `@expo-google-fonts/material-symbols` and `assets/jcet-*.png`
- **CampusHR Branding & App Config (`mobile/app.json`, `mobile/app.config.ts`, `mobile/assets/`):**
  - Preserved source logo at `mobile/assets/campushr-icon.png` and existing `jcet-campus.png` / `jcet-logo.png`.
  - Generated `1024x1024` `mobile/assets/icon.png`, safe-zone `1024x1024` `mobile/assets/adaptive-icon.png` (`backgroundColor: "#0B0456"`), and separate `mobile/assets/splash-icon.png` configured via the `expo-splash-screen` plugin (`resizeMode: "contain"`, `backgroundColor: "#0B0456"`).
- **APK Build & Railway Verification (`mobile/eas.json`, `.easignore`):**
  - Android package: `in.jcet.campushr`; EAS profile: `staging-apk` (`buildType: "apk"`, `APP_VARIANT=staging`, `EXPO_PUBLIC_API_URL=https://campushr-jcet-staging.up.railway.app/api/v1`).
  - Railway staging verified live (`/api/v1/health` HTTP 200, `/api/v1/ready` HTTP 200, `/api/v1/auth/me` HTTP 401, `POST /api/v1/auth/login` HTTP 400); `signInDemo` throws in release builds.
  - `.easignore` excludes heavy design mockups, `.git/`, `docs/`, and `node_modules/` while keeping `design/mobile-v2/tokens.json` required by `mobile/lib/theme.ts`.
  - Latest EAS `staging-apk` build: `a68f84df-9a1b-4bb6-a431-36cec8a75c54` (`FINISHED`, `0.1.0`, `versionCode` `7`, `https://expo.dev/artifacts/eas/vDOM2tFRxBD7z7kzMJk34lifjBxiBcMwuuOig_j7yzM.apk`).
- **SDK & Test Notes:** `npx expo install --fix` aligned 15 SDK 58 packages and `npx expo-doctor` passes `20/20` checks. Legacy `checks/*.test.mjs` scripts remain under `npm run test:legacy --workspace @campushr/mobile` due to Node v24 ESM `mock.module` vs `tsx` CJS compilation when `mobile/package.json` omits `"type": "module"`.

## Release builds

- Version `1.1.3`, `versionCode` `11`. The last recorded EAS build used `versionCode` `7`, and Android refuses a lower number. EAS keeps its own counter (`appVersionSource: remote`).
- A local Gradle build does not read `eas.json`. Export both values for `expo prebuild` and Gradle:

```sh
export APP_VARIANT=production
export EXPO_PUBLIC_API_URL=https://campushr-jcet-rust.vercel.app/api/v1
```

- Any production bundle, including `npx expo export`, stops with an error if `EXPO_PUBLIC_API_URL` is not a public HTTPS `/api/v1` address. Set `APP_VARIANT=local` only for a local preview that is never handed out.
- An APK signed with a different key cannot replace the installed app; the old one must be uninstalled first.
- Development builds have made-up demo accounts in `lib/demo-accounts.ts`. Release bundles leave that file out.

## Platform delivery

The Expo app targets Android. Start it with `npm run android -w @campushr/mobile`. Build an internal Android APK by running `npx eas-cli build --platform android --profile staging-apk` from `mobile/`.

The separate [web PWA](../tasks/FRONTEND_TASKS.md#fe-016-iphone-pwa) remains available in browsers, including on iPhone. The `ios-docs/` directory contains historical verification notes.
