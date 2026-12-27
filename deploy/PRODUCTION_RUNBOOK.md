# CampusHR Production Operations, Backup & Launch Runbook

This runbook documents the production architecture, deployment gates, backup/restore drill, rollback workflow, and operational ownership for **Vercel (Web + Serverless Express API) + Railway PostgreSQL** ahead of institutional launch at JCET Hubballi. Keep all production secrets, Railway credentials, and API keys strictly outside Git.

---

## Before you deploy (staff records release)

This release adds personal details, service history, exits, new leave types, training and appraisals.

- [ ] **Back up the database** and check that the backup restores (section 4). The deploy briefly locks the staff and user tables, so choose a quiet time.
- [ ] **Set `CRON_SECRET` in Vercel (Production).** Without it HR gets no reminders and leave policies are not copied to the next year.
- [ ] **Deploy before 1 January 2027** if the 2027 leave policies are not live yet. They were merged earlier (PR #46). Without them, JCET's leave rules and limits do not apply to leave in 2027.
- [ ] **Deploy the database and the code together.** A normal production deploy from `main` does this. Do not run the migrations early: service history starts on the day they run.
- [ ] **Approve the new permission rows** in `product/USER_ROLES.md` before deploying, because the migrations grant them. They are the Exits and Appraisals rows, and access for the Principal and HODs to their own record. Then check that the live role grants match that file.

After deploying:

- [ ] **Do not finalise any appraisal** until JCET confirms its form and maximum marks. A final appraisal cannot be changed.
- [ ] **Keep the policies for compensatory off, maternity and paternity leave unapproved** until JCET confirms the rules.
- [ ] **Check the AISHE column names and option wording** on the live portal before using the worksheet.
- [ ] Check that at least one active HR Admin login exists and in-app notices are on. Otherwise reminders wait.
- [ ] Check the live leave policies:
  - the 2027 policies are complete. The daily job copies nothing into a year that already has any policy;
  - each policy has a leave type, or its used days are not counted;
  - any minimum service value is right, because it is now enforced;
  - Earned Leave does not carry forward: JCET's unused days lapse on 31 December. The built-in policies say so, but policies that already exist are not changed;
  - no older maternity, paternity or compensatory off type exists under another code.
- [ ] Check that an academic year exists, or nobody can start an appraisal.

If you must go back, see the rollback steps in section 4.

### Questions still open for the college

1. What are the rules for maternity, paternity and compensatory off: days, minimum service, and how long a credit lasts?
2. What are the appraisal form and maximum marks? Does JCET follow AICTE promotion rules or its own?
3. Is one approval, by the HOD or the Principal, enough for a resignation, retirement, contract end or death? A termination needs the Principal.
4. Are the six no-dues sections right: department, library, laboratory, IT, accounts and HR office?
5. May someone leave before their notice period ends? CampusHR allows it and shows the approver the shortfall.
6. Are the reminder times right: 30 days for probation, 60 for contracts, 180 for retirement?
7. Is it right that only HR Admin, the Principal, Super Admin and the person see category, date of birth and emergency contacts?
8. Should an approved leave policy stay approved when it is copied to the next year? It does today.
9. Is it right that the reason for medical leave stays visible to approvers, HR and the Principal, as before? Only maternity and paternity reasons are hidden.
10. May HR still archive an ordinary staff member without an exit? CampusHR only advises against it.
11. Is it right that the Principal's own appraisal stays on paper?
12. May HR edit an HOD's or the Principal's employee record? They can today, but cannot archive them, change their logins or change their email.

---

## 1. Branch Protection & CI Release Gate (`OPS-03`)

`.github/workflows/quality.yml` runs the `verify` job on every pull request and push to `main`:
- `npm ci`
- `npm run lint`
- `npm run format:check`
- `npm run typecheck`
- `npm test` (168+ API unit & contract tests)
- `npm run test:db --workspace @campushr/api` (57 PostgreSQL integration tests with enforced non-zero exit status)
- `npm run test:all --workspace @campushr/mobile` (148+ mobile unit & security tests)
- `npm run build`

Once `Srujanmirji/CampusHR_JCET` is connected in Vercel (**Settings → Git**), merges to `main` build and deploy automatically to Production, running `prisma migrate deploy` only when `VERCEL_ENV === 'production'` (`scripts/vercel-build.mjs` fails fast if `DATABASE_URL` is missing or points to localhost).

### Enable `main` Branch Protection on GitHub
Run once as a repository admin (or configure under **Settings → Branches → Branch protection rules**):

```bash
gh api --method PUT repos/Srujanmirji/CampusHR_JCET/branches/main/protection \
  --input - <<'EOF'
{
  "required_status_checks": {
    "strict": true,
    "contexts": ["verify"]
  },
  "enforce_admins": true,
  "required_pull_request_reviews": {
    "dismiss_stale_reviews": true,
    "required_approving_review_count": 1
  },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
EOF
```

---

## 2. Production Environment Variables & Vercel Configuration

Set Node.js Version to **`24.x`** in **Vercel → Settings → General**, align `regions` in `vercel.json` with the nearest region to Railway PostgreSQL, and configure these **Production** variables:

| Variable | Required | Purpose |
| --- | :---: | --- |
| `DATABASE_URL` | Yes | Railway PostgreSQL **public TCP proxy** URL (`postgresql://...proxy.rlwy.net:...`) |
| `JWT_ACCESS_SECRET` | Yes | Random 32+ character secret signing short-lived access JWTs |
| `CORS_ORIGIN` | Yes | Exact production HTTPS origin (e.g., `https://campushr-jcet-rust.vercel.app` or `https://hr.jcethbl.edu.in`) |
| `VITE_API_URL` | Yes | `/api/v1` (same-origin path for `SameSite=Strict` refresh cookies) |
| `CRON_SECRET` | Yes | 16+ char secret authorizing Vercel's daily `GET /api/v1/cron/cleanup` job (`0 21 * * *` UTC / `02:30 IST`). Without it the job answers `503`: no HR reminders, no yearly leave-policy copy, no clean-up |
| `RESEND_API_KEY` | Recommended | Live Resend API key for password reset OTPs and notification emails |
| `RESEND_FROM` | Recommended | Verified JCET sender (e.g., `CampusHR JCET <noreply@jcethbl.edu.in>`) |
| `PASSWORD_RESET_ENABLED` | Optional | Set `true` once `RESEND_API_KEY` and DNS-verified `RESEND_FROM` are active |
| `SIGNUP_ENABLED` | Optional | Set `false` to close the public `/create-account` page. Otherwise it is open whenever `RESEND_API_KEY` (with a verified `RESEND_FROM`) or the Gmail script (`PASSWORD_RESET_SCRIPT_URL` and `PASSWORD_RESET_SCRIPT_SECRET`) is set. Every request still needs an emailed code and approval by the Principal or a Super Admin. New accounts per day are capped by `PASSWORD_RESET_DAILY_LIMIT` (80) |
| `ESSL_ALLOWED_SNS` | Optional | Comma-separated campus eSSL ADMS terminal serial numbers (`/iclock/*`) |
| `ESSL_RELAY_SECRET` | Recommended with the relay | Shared secret (16+ characters) that `scripts/essl-relay.mjs` sends. When set, `/iclock/*` refuses requests without it. Set it on the relay computer first; see [ESSL_ADMS_SETUP.md](ESSL_ADMS_SETUP.md) |
| `BIOMETRIC_SYNC_SECRET` | Optional | Secret header for LAN biometric bridge (`POST /api/v1/attendance/biometric/sync`) |
| `MIN_MOBILE_VERSION` | Optional | Minimum supported Android APK semver (default `1.0.0`) |
| `MOBILE_APK_URL` | Optional | HTTPS download link surfaced in the mobile update banner when an APK is outdated |

### Vercel Firewall Auth Rate Limit (`SEC-04`)
The five-try sign-in limit is counted in the database, but the per-minute request limits are counted by each serverless instance. Add a **Vercel Firewall** rule on Request Path starting with `/api/v1/auth/` (`1000 requests / 60 seconds` per IP → `Throttle 429`). Do not set it low: the whole campus shares one public address, and every open browser renews its session on this path.

---

## 3. Health, Readiness & Post-Deploy Smoke Check (`OPS-02`)

| Endpoint | Purpose | Expected when DB is up | Expected when DB is down |
| --- | --- | --- | --- |
| `GET /api/v1/health` | Function liveness | `200 OK` | `200 OK` |
| `GET /api/v1/ready` | DB-backed readiness (`SELECT 1`, 3s timeout) | `200 OK` | `503 Service Unavailable` (no raw DB errors) |
| `GET /api/v1/app-version` | Mobile APK minimum-version policy | `200 OK` | `200 OK` |

After every staging/preview or production deployment, run:

```bash
node scripts/staging/smoke.mjs https://<target-host>
```

Confirms:
1. `/api/v1/health` (`200 ok`) and `/api/v1/ready` (`200 ready`)
2. `/api/v1/auth/me` and `/api/v1/employees` return `401`
3. `/api/v1/documents`, `/does-not-exist`, and `/uploads/documents/*` return `404`
4. `/login` returns `200` HTML with `X-Robots-Tag: noindex, nofollow`

---

## 4. Database Backup, Isolated Restore Drill & Rollback (`OPS-04`)

All persistent institutional state resides in **Railway PostgreSQL** (in-app document file uploads were removed in the December 2026 Vercel migration).

### Target Recovery Objectives (Confirm with JCET)
- **RPO (Recovery Point Objective):** ≤ 24 hours (Railway automated daily snapshots + daily encrypted `pg_dump`)
- **RTO (Recovery Time Objective):** ≤ 1 hour (restore PostgreSQL dump + Vercel alias rollback + smoke check)

### Logical Backup Procedure
```bash
export BACKUP_STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
export BACKUP_DIR="./campushr-backup-${BACKUP_STAMP}"
mkdir -p "${BACKUP_DIR}"

pg_dump --format=custom --no-owner --no-privileges \
  --file="${BACKUP_DIR}/campushr.pgdump" \
  "${DATABASE_URL}"

shasum -a 256 "${BACKUP_DIR}/campushr.pgdump" > "${BACKUP_DIR}/SHA256SUMS.txt"
```

Store encrypted backup archives in institution-controlled cloud storage with ≥ 30 days retention per JCET HR policy.

### Isolated Restore Drill (Required Before Real Staff Onboarding)
Never run restore drills against production. Use an isolated disposable PostgreSQL database (`ISOLATED_DATABASE_URL`):

```bash
shasum -a 256 -c "${BACKUP_DIR}/SHA256SUMS.txt"

pg_restore --clean --if-exists --no-owner --no-privileges \
  --dbname="${ISOLATED_DATABASE_URL}" \
  "${BACKUP_DIR}/campushr.pgdump"

(cd backend && DATABASE_URL="${ISOLATED_DATABASE_URL}" npx prisma migrate status)
DATABASE_URL="${ISOLATED_DATABASE_URL}" psql "${ISOLATED_DATABASE_URL}" \
  -c "SELECT count(*) AS employees FROM employees; SELECT count(*) AS users FROM users;"
```

Record the drill date, elapsed RTO, row counts, and operator name in the release sign-off log.

### Rollback Procedure
1. **Application-only regression (no destructive DB migration):** Promote the previous healthy production deployment via **Vercel Dashboard → Deployments → Instant Rollback**, then run `node scripts/staging/smoke.mjs https://<prod-host>`.
2. **Migration regression:** Pause writes, restore the pre-deploy `campushr.pgdump` backup into Railway PostgreSQL, roll back the Vercel production alias to the matching commit, and verify `/api/v1/ready`.

---

## 5. Monitoring, Alerting & Ownership (`OPS-05`)

- **Uptime & Readiness Monitor:** Poll `GET https://<prod-host>/api/v1/ready` every 60 seconds; alert on non-`200` for 2 consecutive checks.
- **Error Retention:** Vercel Hobby retains function logs for ~30–60 minutes; connect Sentry (or log drain) so `5xx` errors survive beyond 1 hour.
- **Database Health:** Enable Railway PostgreSQL disk (>80%) and memory/connection alerts.

### Institutional & Technical Ownership Sign-Off (Fill Before Go-Live)
| Area | Primary Owner | Backup Owner | Contact / Escalation |
| --- | --- | --- | --- |
| Vercel + Railway PostgreSQL + Backups | _TBD_ | _TBD_ | _TBD_ |
| Android APK Signing & EAS Distribution | _TBD_ | _TBD_ | _TBD_ |
| Password Recovery Provider (Resend) | _TBD_ | _TBD_ | _TBD_ |
| JCET HR Data Governance & Helpdesk | _TBD_ | _TBD_ | _TBD_ |

---

## 6. Dependency Security Disposition (`SEC-06`)

Checked 23 December 2026. Advisories change daily, so re-run `npm audit` before each release.

- **Web & API (`npm audit --omit=dev`):** `0 critical`; `2 high` entries that share one cause: `mysql2`, pulled in by the `prisma` CLI. CampusHR connects only to PostgreSQL and never loads the MySQL driver. The only offered fix is a Prisma 8 pre-release, so revisit it once a patched stable release ships.
- **Mobile build tooling:** the remaining advisories come from the Expo CLI (`plist`, `minimatch`) and run only on the build machine. They clear with a future Expo SDK update.
