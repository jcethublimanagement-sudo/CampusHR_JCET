# CampusHR setup

The project uses the documented stack: React + Vite for the web app, Express +
Prisma + PostgreSQL for the API, and Expo for the mobile app. Web and mobile share
one API and one database.

## Install

Use Node 24 and npm 11. Install all three workspaces from the project root:

```sh
nvm use
npm ci
cp -n .env.example .env
cp -n backend/.env.example backend/.env
cp -n frontend/.env.example frontend/.env
cp -n mobile/.env.example mobile/.env
```

Real `.env` files are git-ignored; never commit them. In a new checkout:

- Set `POSTGRES_PASSWORD` in the root `.env` and use the same password in
  `backend/.env`'s `DATABASE_URL`.
- Generate the access-token secret (at least 32 characters) with
  `node -p "require('node:crypto').randomBytes(32).toString('hex')"` and set it
  as `JWT_ACCESS_SECRET` in `backend/.env`.

## Database

Start PostgreSQL with Docker (`npm run db:up`), or without Docker using Prisma's
local server: `npx prisma dev --name campushr -d` in `backend/`, then put the URL
it prints into `backend/.env` as `DATABASE_URL`.

Apply migrations and create the roles and first Super Admin:

```sh
npm run db:migrate                 # development: apply and create migrations
npm run db:deploy --workspace @campushr/api   # production: apply only
SEED_ADMIN_EMAIL=you@jcethbl.edu.in SEED_ADMIN_PASSWORD='12+ characters' \
  npm run db:seed --workspace @campushr/api
```

The seed is safe to rerun: it adds missing roles, permissions and default
grants (`product/USER_ROLES.md`) and never changes an existing user's password.
To create the demo logins listed in `backend/src/database/seed.ts`, point
`DATABASE_URL` at a disposable local PostgreSQL database and set
`NODE_ENV=development` (or `test`), `SEED_ALLOW_DEMO=true`, and
`SEED_DEMO_PASSWORD` to a password that meets the new-password rules. The guard
accepts only loopback destinations and the `schema` and `sslmode` query keys.
For institutional administration, seed individually owned accounts with
`SEED_DEMO_PASSWORD` unset.
Rerun it after pulling changes to the permission matrix.

## Run

In separate terminals:

```sh
npm run dev:api      # http://localhost:4000/api/v1/health
npm run dev:web      # http://localhost:5173
npm run dev:mobile   # Expo Go or a simulator/emulator
```

- **Web:** sign in with the account created by `npm run db:seed` (the API must be
  running). Workspace routes fetch data from the configured API. Mock scenarios
  in the browser checks use separate synthetic data.
- **API:** sign-in endpoints are under `/api/v1/auth` (see
  `backend/API_ENDPOINTS.md`). The health endpoint reports process liveness,
  and `/api/v1/ready` checks PostgreSQL connectivity.
- **Mobile on a physical phone:** replace `localhost` in `mobile/.env` with your
  computer's LAN IP.

## Mobile push notifications

Local notifications work in Expo Go. Remote push (sent from the API) needs:

1. An EAS project ID: run `npx eas init` in `mobile/`.
2. Android: a development build (`npx eas build --profile development --platform android`)
   and a Firebase project. Expo Go no longer supports remote push on Android.

For iPhone installation and browser testing, follow the [PWA checklist](tasks/FRONTEND_TASKS.md#fe-016-iphone-pwa).

## Checks

```sh
npm run typecheck
npm run lint
npm run test
npm run build
npm run db:validate
npm run format:check
```

Browser checks need the web dev server running and Playwright available
(`PLAYWRIGHT_MODULE` can point at an installed Playwright module):

```sh
npm run check:preview --workspace @campushr/web   # login, leave → substitution workflow
npm run check:phase3 --workspace @campushr/web    # dashboard, module pages, reset
```

Database tests (employees, departments, timetable, access limits) run against
a real PostgreSQL:

```sh
npm run test:db --workspace @campushr/api
```

By default this starts a throwaway **in-memory** PostgreSQL (PGlite), applies
the migrations, runs the tests and discards it. No Docker, nothing on disk.

To use your own server instead, set `TEST_DATABASE_URL`. That database is
**wiped first**, so it must be on a different server (host or port) from
`DATABASE_URL`; the runner refuses otherwise. A different database name on the
same server is not enough: `prisma dev` serves a single database whatever name
you ask for.

Mobile bundles:

```sh
cd mobile
npx expo install --check
APP_VARIANT=local npx expo export --platform android
```

`APP_VARIANT=local` is only for this check. Without it the export stops unless
`EXPO_PUBLIC_API_URL` is the public HTTPS address ending in `/api/v1`.

## Known issues

- `npm audit` reports 39 advisories (28 high, 11 moderate) in Expo/Metro, the
  Prisma CLI and shadcn tooling. The fixes it proposes are incompatible SDK
  downgrades. Recheck before deployment.
- The web app's main bundle is 689 KB (201 KB gzipped); pages load as separate
  chunks.
- Physical Android acceptance is tracked in [MB-010](tasks/MOBILE_TASKS.md#mb-010-android-release).
- Expired `refresh_sessions` rows are purged by the daily job, which needs
  `CRON_SECRET`.

## Deployment (Vercel + Railway PostgreSQL)

One Vercel project serves the web app (`frontend/dist`) and the API (the
`api/index.js` function, which runs the Express app in `backend/`) from the same
address, so the `SameSite=Strict` refresh cookie works without a custom domain.
Railway keeps only the PostgreSQL database. `vercel.json` holds the install,
build, routing and security-header settings; connect the Git repository in
Vercel with the repository root as the project root.

Production deploys run `prisma migrate deploy` during the build
(`scripts/vercel-build.mjs`). Preview deploys never migrate.

Project environment variables (Production):

| Variable            | Value                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------- |
| `DATABASE_URL`      | Railway Postgres **public** (TCP proxy) URL; the private one is unreachable from Vercel |
| `JWT_ACCESS_SECRET` | a random value of at least 32 characters                                                |
| `CORS_ORIGIN`       | the production URL, e.g. `https://campushr-jcet-rust.vercel.app`                        |
| `VITE_API_URL`      | `/api/v1` (read when the web app is built)                                              |
| `CRON_SECRET`       | a random value of at least 16 characters; the daily job does nothing without it         |

`NODE_ENV` is set by Vercel. Add `RESEND_API_KEY`, `RESEND_FROM`, `SIGNUP_ENABLED`,
`BIOMETRIC_SYNC_SECRET`, `ESSL_ALLOWED_SNS` and `ESSL_RELAY_SECRET` as in `backend/.env.example`.

Limits on the Hobby plan:

- **Push notifications are off.** Delivery needs a worker and Hobby cron runs
  once a day. `PUSH_ENABLED` is ignored.
- **Live notification counts poll every 30 seconds** (web and mobile) because
  functions cannot hold WebSocket connections.
- **No document uploads.** There is no file storage; the Documents screens and
  leave attachments were removed.
- **Password-reset mail** sends after each reset request. A failed send is
  retried by the next request, not by a timer.
- **Request limits are per function instance**, so they are weaker than on a
  single server. The five wrong passwords allowed at sign-in are counted in the
  database and hold everywhere; a redeploy does not clear them, but 15 minutes
  or a password reset does. Add the Vercel Firewall rule in
  [PRODUCTION_RUNBOOK.md](deploy/PRODUCTION_RUNBOOK.md).

The function runs in `sin1` (Singapore, see `vercel.json`), beside the Railway
database. Keep the two in the same place, since every query is a round trip.

Each production deploy adds the starting roles, departments and leave policies if
the database has no leave policies yet (`npm run db:setup`).

After the first deploy, create the Super Admin once from your machine, with
`DATABASE_URL` in `backend/.env` set to the database's public URL:
`SEED_ADMIN_EMAIL=… SEED_ADMIN_PASSWORD=… npm run db:seed --workspace @campushr/api`.

## Launch acceptance

- **Workflow policy:** Review leave, attendance and workload settings with HR
  before onboarding. Confirm the approved channel for leave evidence and staff
  support.
- **Auth:** The production refresh cookie is `SameSite=Strict`. Vercel serves
  the web app and API from one origin. Review cookie and CORS settings before
  splitting hosts. Request limits use per-instance state; see the Hobby limits above.
- **Recovery:** If enabling self-service reset, configure and verify a supported
  email provider. Otherwise provide the approved staffed fallback.
