# System architecture

```text
Web app and PWA ─┐
Android app ─────┼─ HTTPS ─ Vercel ─┬─ static web app (frontend/dist)
eSSL machines ───┘                  └─ one function (api/index.js → Express)
  (directly, or through a relay             │
   on the campus network)                   ├─ Prisma ─ PostgreSQL on Railway
                                            └─ Resend (email)
```

One Vercel project serves the web app and the API from the same address.
`vercel.json` holds the build, routing, region, security headers and the daily job.
Vercel serves the web files itself; `/api/v1/*` and `/iclock/*` go to the function,
which runs the Express app in `backend/`.

- **Sign-in:** the browser keeps its refresh token in an HttpOnly cookie. The
  Android app keeps its own in the phone's secure storage. The API checks the
  permission and the person's scope on every request.
- **Data:** PostgreSQL holds everything. CampusHR stores no files.
- **Updates:** web and mobile ask for new notifications every 30 seconds. There are
  no live connections and no background worker, so push is off.
- **Daily job:** Vercel calls `/api/v1/cron/cleanup` once a day for clean-up, HR
  reminders and the yearly leave-policy copy.
- **Attendance machines:** they push scans to `/iclock/*`. Machines without HTTPS go
  through `scripts/essl-relay.mjs`; see
  [the setup guide](../deploy/ESSL_ADMS_SETUP.md).

See [setup](../SETUP.md) for local startup and
[the runbook](../deploy/PRODUCTION_RUNBOOK.md) for production.
