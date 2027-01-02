# CampusHR — working notes for Claude

HR system for Jain College of Engineering and Technology, Hubballi. It holds
real staff records. Web app, API and Android app share one PostgreSQL database.

| Folder                                            | What it is                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| `frontend/`                                       | Web app: React, Vite, Tailwind, TanStack Query (`@campushr/web`) |
| `backend/`                                        | API: Express, Prisma, zod (`@campushr/api`)                      |
| `mobile/`                                         | Android app: Expo Router (`@campushr/mobile`)                    |
| `packages/password-policy/`                       | Password rules shared by all three                               |
| `api/`, `vercel.json`, `scripts/vercel-build.mjs` | Vercel entry and build                                           |

## Off limits without the user's clear OK

- **Any remote database.** A developer's `backend/.env` may point at Railway.
  Check the host in `DATABASE_URL` before running `dev:api`, `db:migrate`,
  `db:seed`, `db:setup`, `db:deploy` or root `npm start`. Use the demo below.
- **`TEST_DATABASE_URL`.** If it is set, `test:db` and `test/db/run.ts` wipe that
  database. Check that it is unset in the shell and in `backend/.env`.
- **Merging to `main`.** It deploys to production and runs the migrations.
- **Secrets.** Never print, commit or copy values from `.env*` files. Name the
  variable and the file instead.
- Editing a migration that is already on `main`. Add a new one.
- New packages, paid services, deleting tests, force-pushing.

## Commands

Node 24 and npm 11. Run from the repository root. They work in Git Bash and
PowerShell, except `VAR=x command` lines, which need Git Bash.

`typecheck`, `build`, `npm test`, `test:db` and `db:*` stop without a
`DATABASE_URL`. Only `db:*` connects to it. Without a `backend/.env`, set a
placeholder first:

```sh
export DATABASE_URL=postgresql://unused:unused@127.0.0.1:1/unused
# PowerShell: $env:DATABASE_URL='postgresql://unused:unused@127.0.0.1:1/unused'
```

```sh
npm ci                       # install every workspace
npm run typecheck            # also generates the Prisma client
npm run lint
npm run format:check         # `npm run format` fixes it
npm run build                # web and API
npm test                     # API unit tests, no database
npm run test:db --workspace @campushr/api      # API on in-memory PostgreSQL
npm run test:all --workspace @campushr/mobile  # mobile checks
npm test --workspace @campushr/web             # web unit tests
npm run check:web --workspace @campushr/web    # web in Chrome; set CHROME_EXECUTABLE to it
```

One file at a time, from `backend/`, once `typecheck` has made the Prisma client:

```sh
node --import tsx --test test/onboarding.test.ts
npx tsx test/db/run.ts test/db/leave.db.test.ts   # or several files
```

The full database suite takes several minutes in one process. Each `run.ts`
starts its own database, so split the files over a few processes to go faster.

## Run the app safely

The demo uses its own database in `backend/.demo`, with invented people. It
never reads `backend/.env`. Logins are in `backend/LOCAL_DEMO.md`; the API takes
them as `POST /api/v1/auth/login` with `{ identifier, password }`.

```sh
MSYS2_ENV_CONV_EXCL=VITE_API_URL VITE_API_URL=/api/v1 npm run build --workspace @campushr/web
DEMO_HOST=127.0.0.1 npm run demo --workspace @campushr/api   # http://127.0.0.1:4012
```

- `MSYS2_ENV_CONV_EXCL` stops Git Bash on Windows turning `/api/v1` into a path.
- Without `DEMO_HOST` the demo listens on the whole network.
- Ports 4012 and 54329 are fixed, so one demo runs at a time. If it exits at once,
  look for another one, and do not stop one you did not start.
- Rebuild the web app after changing it, and restart the demo after changing the
  API. Delete `backend/.demo` to start again with fresh data.

Before you call work done: run the checks for what you touched, then open the
page in the demo and use the change.

## How the code is written

**API**

- A module is `routes` → `service` → `repository`, with zod in `schema`. Each is
  a `createX(...)` function, wired together in `backend/src/app.ts`.
- A route starts with `...requirePermission(auth, 'resource.action')`. A few, such
  as your own profile, need only `requireAuth(auth)`; sign-in, sign-up and the
  biometric device are open. `requirePermission` sets `res.locals.access`, whose `scope` is `all`, `department` or `own`. The
  service or repository must apply that scope to the query.
- Role grants live in `backend/src/modules/auth/permissions.ts` and must match
  `product/USER_ROLES.md`. An existing database also needs a migration.
- Someone else's record answers 404, not 403, so its existence is not revealed.
- Validate with `parse(schema, input)`. Fail with `HttpError(status, CODE,
message)`. Answer with `{ data }`.
- Call `writeAudit(tx, …)` inside the same transaction as a sensitive change.
- Dates follow India time: `campusDay()` and `campusTime()`, never the server's
  own clock fields.
- Imports end in `.js`. `src/generated/` is generated; do not edit it.

**Web**

- `src/features/<name>/` holds `api/`, `components/` and `pages/`. Requests go
  through `apiRequest` in `src/services/api.ts`.
- The access token stays in memory, never in browser storage.
- A new page needs a route in `src/app/router.tsx`, an entry in
  `REGISTERED_SPA_ROUTES` in `backend/src/app.ts`, and the rewrite in
  `vercel.json`. `backend/test/spa-routes.test.ts` compares them.

**Mobile**

- Screens are in `app/`, requests in `lib/*-api.ts` through `apiFetch`.
- The apps only hide what a role cannot use. The API is what enforces it.

**Tests**

- Node's own test runner. Do not fix a calendar year: compute it, or ask the API
  for the same year as the test data.
- A rule about who can see or change something needs a database test that tries
  it as the wrong person. `startTestApp` in `test/db/helpers.ts` returns `person`.

**Words people read** are plain English: short, no jargon, say what to do next.

## Commits and pull requests

- `feat:`, `fix:`, `test:`, `chore:` and so on, then what changed in plain words.
- One branch per pull request, into `main`. CI must pass. Say what changed, how
  to check it and how to undo it. Add the `ai-made` label.

## More detail

- Setup: `SETUP.md` · Layout: `FILE_STRUCTURE.md`
- Deploy, backup, rollback: `deploy/PRODUCTION_RUNBOOK.md`
- Roles: `product/USER_ROLES.md` · API rules: `backend/SECURITY.md`
