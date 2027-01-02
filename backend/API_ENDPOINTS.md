# API Endpoints

Base path: `/api/v1`. Every reply has `Cache-Control: no-store`.

Any route may answer 429 `TOO_MANY_REQUESTS` with `Retry-After: 60` when one
person or address sends too many requests in a minute (limits in
[SECURITY.md](SECURITY.md)). This is not the 15-minute sign-in limit below.

## Auth

Implemented: login, refresh, logout, me, change own password, reset by email and
Create account.

- `POST /auth/login` `{ identifier, password, remember? }` — identifier is the
  college email or employee ID (case-insensitive) → `{ accessToken, expiresIn, user }`;
  sets the HttpOnly `campushr_refresh` cookie (path `/api/v1/auth`, 7 days).
  Errors: 400 `VALIDATION_ERROR`, 401 `INVALID_CREDENTIALS`, 429
  `TOO_MANY_ATTEMPTS` (5 attempts per identifier and client, 100 per IP, per 15
  minutes).
- `POST /auth/refresh` (cookie) → same body and a rotated cookie.
  Errors: 401 `SESSION_EXPIRED`; 409 `REFRESH_IN_PROGRESS` when the same token
  was just used by another tab (retry; the cookie is kept). Reusing an old
  rotated token after 10 seconds ends every session for that user. A 500
  `INTERNAL_ERROR` keeps the cookie, because this request did not replace the token; 503
  `RENEWAL_UNCONFIRMED` clears it, because it may have been.
- `POST /auth/logout` (cookie) → 204; ends the session and clears the cookie.
- Refresh and logout reject browser requests from origins other than
  `CORS_ORIGIN` with 403 `FORBIDDEN_ORIGIN`.
- `GET /auth/me` (`Authorization: Bearer <accessToken>`) → `{ user }`. While the
  person is Acting HOD today, `user.actingHod` is `true` and `user.permissions`
  has the extra department grants. `user.role` does not change.
  Error: 401 `UNAUTHENTICATED`.
- `POST /auth/password` (Bearer, plus the refresh cookie) `{ currentPassword,
newPassword }` (at least 12 characters, at most 72 UTF-8 bytes) → 204. Every other session of the user ends;
  the one whose cookie came with the request stays. Errors: 400
  `WRONG_PASSWORD`, `SAME_PASSWORD`, `VALIDATION_ERROR`; 429
  `TOO_MANY_ATTEMPTS` (5 wrong passwords per account per 15 minutes).
  Audit-logged without the hash. The person is told by email.
- `GET /auth/password-reset/options` → `{ enabled }`.
- `POST /auth/password-reset/request` `{ email }` → 202 `{ challengeId, expiresIn,
resendAfter, message }`, the same whether or not the account exists. 429
  `RESET_RATE_LIMIT`: once a minute and five times an hour per email, 200 an hour
  per IP. At most `PASSWORD_RESET_DAILY_LIMIT` emails a day are sent for the whole
  college, and one IP can use 90% of them, sign-ups included; after that the reply is the same and no email goes out. Earlier codes
  stay valid until they expire (10 minutes, five tries).
- `POST /auth/password-reset/confirm` `{ challengeId, code, newPassword }` → 200.
  Ends every session. 400 `INVALID_RESET_CODE`. The person is told by email.

Access tokens are HS256 JWTs valid for 15 minutes. `user` includes
`permissions`, the granted keys (e.g. `leave.approve.department`), so clients can
hide what the user cannot do.

## Native authentication

Native clients use `/api/v1/auth/native` and send JSON with `credentials: omit`, without `Origin` or `Cookie` headers. These routes reject either header with 403 `NATIVE_CLIENT_REQUIRED`; this prevents accidental use of browser credentials, not proof that a caller is a trusted device. Native auth routes set `Cache-Control: no-store` and emit no `Set-Cookie`.

- `POST /auth/native/login` `{ identifier, password, remember? }` → `{ accessToken, expiresIn, user, refreshToken }`. Same user/permission shape, 15-minute access token and failed-login limits as browser login. The refresh token is an opaque 43-character base64url credential, stored hashed server-side, with the existing seven-day session lifetime.
- `POST /auth/native/refresh` `{ refreshToken }` → the same body with a replacement refresh token. Save the replacement securely before treating renewal as complete. Invalid/expired/revoked credentials return 401 `SESSION_EXPIRED`; a recently rotated token returns 409 `REFRESH_IN_PROGRESS`. The old token is revoked in the same transaction that saves its replacement, so after a 500 `INTERNAL_ERROR` or 429 `TOO_MANY_REQUESTS` this request did not replace it, and it can be sent again. Do not resend it after a 503 `RENEWAL_UNCONFIRMED` or any other unclear result. Reuse after the existing grace period ends all sessions for that user.
- `POST /auth/native/logout` `{ refreshToken }` → 204, also when that well-formed token was already ended. Revokes the presented server session. A Bearer access token alone does not identify the session to revoke.
- `POST /auth/native/password` (Bearer access token) `{ currentPassword, newPassword, refreshToken }` → 204. Same password validation, audit and wrong-password limits as `/auth/password`; preserves the matching session of the authenticated user and ends their other sessions. A token belonging to another user never preserves or changes that other user's session.

Native refresh/logout bodies are strict; missing/malformed credentials or extra fields return 400 `VALIDATION_ERROR`. Native password bodies are also strict. Tokens must never be placed in URLs, logs or analytics. Login and wrong-current-password rate-limit budgets are shared between browser and native routes; switching routes cannot reset them.

Browser routes retain their HttpOnly, SameSite=Strict cookies and origin checks; they never return refresh tokens in JSON or read them from request bodies. The native routes reuse the existing service and session table; no migration or second token store is required. Already issued access tokens can remain valid until their normal expiry after logout; future refresh is revoked.

Client persistence/retry rules and native verification evidence: [iOS native session contract](../mobile/ios-docs/NATIVE_SESSION.md).

## Logins

Implemented. All need `user.manage` (Super Admin, the Principal, HR Admin). A login signs in
with the employee's college email or employee ID. Changes are audit-logged
(never with the password hash).

- `GET /users/roles` → `[{ id, name }]` the caller may give (HR Admin does not
  see Super Admin, Principal or HOD).
- `GET /users/employee/:employeeId` → the employee's login or `null`.
- `POST /users` `{ employeeId, roleId, password }` (password follows the new-password policy below) →
  201 `{ id, email, status, employeeId, role: { id, name }, lastLoginAt,
createdAt }`. 409 if the employee already has a login; 400 for an archived
  employee.
- `PATCH /users/:id` `{ roleId?, status?: ACTIVE|INACTIVE, password? }` →
  the login. Turning it off or setting a new password signs the person out
  everywhere. Nobody changes their own role or status here, nor their own
  password (that needs the current one: `POST /auth/password`); only the Principal or a
  Super Admin gives the Super Admin, Principal or HOD role or changes such a
  login (403). An
  archived employee's login cannot be turned back on.

When HR sets a new password here, they hand it over in person. The person is told
by email that it changed. The login's email follows the staff record: change it
with `PATCH /employees/:id`, which refuses your own sign-in email (403): the
reset mail goes there, so somebody else changes it. Logins changed before 27 December 2026 may still
differ; saving the staff record moves them.

## Permissions

Protected routes use `requirePermission(auth, 'resource.action')`
(`src/middleware/auth.ts`). It re-reads the user from the database on every
request, so deactivation and role changes apply immediately, and responds 403
`FORBIDDEN` when the role lacks the permission. Handlers receive the widest
granted scope in `res.locals.access.scope` (`all`, `department` or `own`) and must limit
records to it. Grants: `product/USER_ROLES.md`.

## Employees

Implemented. Every route requires sign-in; results are limited to the caller's
scope (all, own department, or own record). Records outside it answer 404.

- `GET /employees?search&departmentId&category&status&page&pageSize` (`employee.read`)
  → `{ data, meta: { page, pageSize, total, teaching, nonTeaching } }`.
  `status` defaults to `ACTIVE`; `pageSize` is at most 100. Each employee has
  `updatedAt`. `probationEndDate`, `contractEndDate` and `retirementDate` are
  included only for all-scope readers and for the person.
- `GET /employees/next-code?departmentId=` (`employee.create`) → next free
  `JCET-<DEPT>-<NNN>` ID. HR may use another (the college's existing ID).
- `POST /employees` (`employee.create`) → 201. 409 `ALREADY_EXISTS` for a
  taken employee ID, email or biometric PIN. The three dates above are optional
  and cannot be before the joining date.
- `GET /employees/:id` (`employee.read`)
- `PATCH /employees/:id` (`employee.update`). Own scope may change `phone`
  only; anything else answers 403.
  - `updatedAt?` is the version the editor saw. 409 `RECORD_CHANGED` if the
    record changed since; 409 `ARCHIVED` for an archived employee.
  - A new department, designation or employment type also adds a service history
    entry. `effectiveDate?` (today if left out, never in the future) and
    `orderRef?` describe it. `correction: true` fixes the latest entry instead.
  - 409 `EXIT_OPEN` if the department changes while an exit is open.
  - A new `email` also moves the person's login to it: they are signed out
    everywhere, open reset codes stop working and the old address is told by
    email. 409 `ALREADY_EXISTS` if another login uses it. 403 if the login role
    is Super Admin, Principal or HOD and the caller is not the Principal or a
    Super Admin. Sending the same email again moves a login that still has an
    older one, unless one of these two would refuse it; then the rest is saved
    and the login stays.
- `POST /employees/:id/delete-account` (`employee.archive`) deletes the login, email,
  phone, biometric PIN and personal details of an archived person, for good. Name,
  code and work records stay. 409 `NOT_ARCHIVED` for current staff.
- `DELETE /employees/:id` (`employee.archive`) archives: status `ARCHIVED`,
  their login is disabled at once, any HOD post is cleared, and the leaving date
  is recorded as today. Nothing is deleted.
  - 403 for your own record, whatever your role.
  - 403 if the person's login role is Super Admin, Principal or HOD and the
    caller is not the Principal or a Super Admin.
  - 409 `EXIT_OPEN` while an exit is open. For someone who is leaving, use an
    exit instead.

The protected-role rule covers archiving here, changing the email, completing an
exit (see Exits) and changing a login (see Logins). HR Admin can still edit the
rest of the employee record of an HOD or the Principal.

- `POST /employees/bulk-import` (`employee.create`) also accepts the optional
  columns `probationEndDate`, `contractEndDate` and `retirementDate`. Employee
  codes are stored in capitals.

Employee changes are written to `audit_logs` with before and after values.

### Service history

- `GET /employees/:id/service-history` (`employee.read`) → entries, oldest
  first: `{ id, kind, effectiveDate, employmentType, orderRef, department,
designation, isFromExit }`. `kind` is `PAST`, `JOINED`, `OPENING`, `CHANGED` or
  `LEFT`. `isFromExit` is true for a leaving date set by a completed exit.
- `POST /employees/:id/service-history` (`employee.update`, all scope; others
  get 403) → 201 with all entries. Either an earlier post `{ kind: 'PAST',
effectiveDate, departmentId, designationId, employmentType, orderRef? }`, or
  the leaving date of an archived person `{ kind: 'LEFT', effectiveDate,
orderRef?, previous? }`, which adds a missing one or corrects the recorded one.
  `previous` is the leaving entry the editor saw, `{ effectiveDate, orderRef }`,
  or null if there was none; 409 `RECORD_CHANGED` if it is different now. 400 for
  a date out of range; 409 `CONFLICT` if an earlier post already has that date,
  or if a completed exit set the leaving date.
- `DELETE /employees/:id/service-history/:eventId` (same permission) → the
  remaining entries. Only `PAST` entries can be removed (409 `CONFLICT`).

### Personal details

Private. See `SECURITY.md`.

- `GET /employees/:id/personal` (`employee.read_sensitive`) → every private
  field and `updatedAt` (null if nothing was saved yet). 404 outside the
  caller's scope. Opening someone else's details is audit-logged first.
- `PATCH /employees/:id/personal` (`employee.read_sensitive` and
  `employee.update`) with `updatedAt` (null for the first save) and the fields to
  change → `{ updatedAt, changed }`, where `changed` lists field names only.
  Own scope may change `address`, `emergencyContactName`,
  `emergencyContactRelation`, `emergencyContactPhone`, `bloodGroup`, `orcidId`
  and `scopusId`; other fields answer 403. 409 `RECORD_CHANGED`, or `ARCHIVED`
  for an archived person at own scope. All scope can still save their details.
- `POST /employees/personal-import` (both permissions at all scope, otherwise 403) `{ dryRun? (default true), rows }`, 1–300 rows of text cells keyed by
  `employeeCode` → `{ dryRun, totalRows, validOrSavedCount, errorCount,
results }`. Capitals in the code don't matter, and archived staff are included.
  Blank cells change nothing. An unknown column refuses the whole
  file (400). Rows with an error are skipped; the others are saved.

HR fields: `gender`, `dateOfBirth`, `socialCategory`, `religiousCommunity`,
`hasDisability`, `teachingSince`, `highestQualificationLevel`,
`teachingEligibility`, `disciplineCategory`, `disciplineGroup`,
`nonTeachingYears`, `aicteId`, `vtuId`.

## AISHE worksheet

- `GET /aishe/teachers?asOf&format=json|csv` (`employee.read_sensitive`, all
  scope; others get 403). `asOf` defaults to the latest 31 December: this year's
  from July, otherwise last year's. A date after this year answers 400.
  - JSON → `{ asOf, teachers: [{ employeeId, employeeCode, name, department,
missing }], leavingDateUnknown }`. `missing` names the gaps, never the values.
  - CSV → the full worksheet, with blanks where details are missing. Each
    download is audit-logged. The PAN column is always blank.

The column names and option wording are not yet checked against the live AISHE
portal.

## Exits

Implemented. Mounted at `/exits`.
Results are limited to the caller's `exit.read` scope; others answer 404.

- `GET /exits?view=open|closed&page&pageSize` (`exit.read`) → `{ data, meta }`.
  Open exits are sorted by the nearest last working day, closed ones by the
  latest change. The list never has the reason.
- `GET /exits/:id` (`exit.read`) → the exit with its no-dues sections, notice,
  handover list, letters and `actions` (what the caller may do now). `reason` and
  `decisionNote` are null unless `canSeeReason` is true.
- `POST /exits` (`exit.request`) `{ lastWorkingDay, reason }` → 201 `{ id }`. The
  caller's own resignation, with today as the notice date.
- `POST /exits/record` (`exit.manage`) `{ employeeId, type, reason, noticeDate,
lastWorkingDay, noticePeriodMonths? }` → 201 `{ id }`. `type` is `RESIGNATION`,
  `RETIREMENT`, `CONTRACT_END`, `TERMINATION` or `DEATH`. 403 for your own exit.
- `PATCH /exits/:id` (`exit.manage`) `{ updatedAt, noticeDate?, lastWorkingDay?,
noticePeriodMonths? }` → 204. A real change to an approved exit sends it back to
  `PENDING` and tells the leaver, except after a death.
- `POST /exits/:id/decision` (`exit.approve`) `{ decision: APPROVED|REJECTED,
updatedAt, note }` → 204. The note is required for a rejection.
- `POST /exits/:id/withdraw` → 204, while `PENDING`. The leaver
  (`exit.request`) withdraws a resignation they raised; HR (`exit.manage`)
  withdraws one HR recorded, never their own, and the leaver is told, except
  after a death.
- `POST /exits/:id/cancel` (`exit.approve`) `{ note }` → 204, after approval.
- `PUT /exits/:id/clearances/:section` (`exit.clear`) `{ cleared: true,
clearedByName, note? }` or `{ cleared: false, note? }` → 204, after approval.
  Sections: `DEPARTMENT`, `LIBRARY`, `LABORATORY`, `IT`, `ACCOUNTS`, `HR_OFFICE`.
  An HOD may confirm only `DEPARTMENT`.
- `POST /exits/:id/complete` (`exit.manage`) → 204. Needs approval, the last
  working day reached and all six sections cleared. It archives the person, turns
  off their login and numbers the letters `JCET/EXIT/<year>/<NNN>`.

Who approves: an ordinary staff member's HOD or the Principal; the Principal for
an HOD, HR Admin or Super Admin, and for any termination; a Super Admin for the
Principal. The stricter of the rule at creation and the rule now applies.

403 `FORBIDDEN`: deciding, editing, clearing or completing your own exit;
deciding one you recorded; deciding when you are not the approver; and completing
the exit of a Super Admin, Principal or HOD login unless you are the Principal or
a Super Admin.
409: `EXIT_OPEN` (one open exit per person), `EXIT_CHANGED` (it changed since you
opened it), `ARCHIVED`, and `CONFLICT` for a step that is not allowed yet.
All changes are audit-logged without the reason or note.

## Training

Part of the academic record, with qualifications and publications.

- `GET /academic-records/:employeeId` (`employee.read`) →
  `{ qualifications, publications, trainings }`.
- `POST /academic-records/:employeeId/trainings` (`academic_record.manage`)
  `{ title, organiser, mode: ONLINE|OFFLINE|HYBRID, startDate, endDate, duration,
durationUnit: HOURS|DAYS, certificateNumber? }` → 201. The end date cannot be in
  the future, and the length cannot be more than the dates allow.
- `DELETE /academic-records/:employeeId/trainings/:id` (same permission) → 204.

HR Admin and Super Admin manage anyone's records; others only their own (404).

## Appraisals

Implemented. One appraisal per teacher per academic year:
`DRAFT` → `PENDING_HOD` → `PENDING_PRINCIPAL` → `FINAL`. A final one is locked.

- `GET /appraisals?view=mine|team&academicYearId&status&page&pageSize`
  (`appraisal.read`) → `{ data, meta }`. `meta.notStarted` counts teachers without
  one when a year is given.
- `POST /appraisals` (`appraisal.submit`) `{ academicYearId }` → 201. Teaching
  posts only (403). 409 `ALREADY_STARTED`, `YEAR_NOT_STARTED` or `JOINED_LATER`.
- `GET /appraisals/:id` (`appraisal.read`) → the self-report, facts, maximum
  marks and, once final, the open marks. Others get 404 while it is a draft.
- `PATCH /appraisals/:id` (`appraisal.submit`) `{ updatedAt, selfReport }` → the
  saved draft. 409 `NOT_A_DRAFT` after submission.
- `DELETE /appraisals/:id` (`appraisal.submit`) → 204. Only your own draft that
  was never submitted; otherwise 409 `ALREADY_SUBMITTED`.
- `POST /appraisals/:id/submit` (`appraisal.submit`) `{ updatedAt }`. It goes
  straight to the Principal for an HOD, or if the department has no other active
  HOD login.
- `GET /appraisals/:id/review` (`appraisal.review`) → the only reply with the
  confidential report and the total out of 100. 403
  unless the caller is the Principal, or an HOD of that department while it waits
  for the HOD or if they wrote the HOD review. Nobody opens their own.
- `POST /appraisals/:id/review` (`appraisal.review`) with `action: 'COMPLETE'`
  (`updatedAt`, `marks: { teaching, department, institute, society }`,
  `confidentialScore`, `note?`, `confidentialNote?`) or `action: 'RETURN'`
  (`updatedAt`, `note`). Returning clears both reviews. 409 `NOT_WAITING`, or
  `HOD_NOT_REVIEWED` when the Principal acts before the HOD without
  `withoutHod: true`.

Marks are in steps of 0.5. The server works out only the feedback mark and the
totals. A clash on `updatedAt` answers 409 `APPRAISAL_CHANGED`.
**The maximum marks in `appraisal.rules.ts` are not confirmed by JCET.**

## Departments

Implemented.

- `GET /departments` (`department.read`) → departments with `hod` (its
  `hasHodAccess` is false when that login does not have the HOD role) and
  `staff: { total, teaching, nonTeaching }` (active employees).
- `POST /departments` (`department.manage`) `{ code, name }` → 201. The code
  (2–10 letters or digits) is fixed after creation; it is part of employee IDs.
- `GET /departments/:id` (`department.read`)
- `PATCH /departments/:id` (`department.manage`) `{ name?, hodEmployeeId? }`.
  The HOD must be an active employee of that department. Audit-logged.
- `GET /designations` (`department.read`) → reference list with
  `category` (`TEACHING` / `NON_TEACHING`).
- `POST /designations` and `PATCH /designations/:id` (`department.manage`) →
  add or change a job title.
- `GET /acting-hod` → delegations with `status`: `ACTIVE`, `UPCOMING`, `EXPIRED`
  (the last day has passed) or `REVOKED`. Only active and upcoming ones can be
  revoked. `reason` is `null` except for HR Admin, the Principal, Super Admin, that
  department's HOD and the Acting HOD. Creating and revoking are audit-logged; 409 for overlapping dates or
  when someone else changed it at the same time.

## Attendance

Implemented. Role-scoped (Faculty/Staff see own, HOD sees department, HR/Super Admin see all). Attendance days follow India time. Missing employee/department scope returns empty lists, never broader access.

- `POST /attendance/punch` (`attendance.check_in`) `{ source?: WEB|MOBILE, notes?, action?: CHECK_IN|CHECK_OUT, date?: YYYY-MM-DD }` →
  records Check-in (first punch of the day, marked LATE if after work start + grace period) or Check-out (subsequent punch; marked HALF_DAY if worked hours < threshold). Mobile sends an explicit action and attendance date. Atomic conditional writes refuse repeated/concurrent explicit actions with 409 `PUNCH_CHANGED`; a stale date is 409 `DATE_CHANGED`. Without `action`, existing browser toggle behavior is retained. After a lost response, read today’s state before choosing another explicit action; do not blindly replay a toggle.
- `GET /attendance/today` (`attendance.read`) → today's attendance record for the caller or `null`.
- `GET /attendance?date=&startDate=&endDate=&departmentId=&employeeId=&status=&workedOut=&page=&limit=` (`attendance.read`) →
  paged attendance records with employee and department details, scoped to caller.
  `status` is `PRESENT`, `LATE`, `HALF_DAY`, `ABSENT`, `ON_LEAVE`, `ON_DUTY` or
  `NOT_PUNCHED`. With `workedOut=true` and a date or a full range, working days
  nobody recorded are added, from the attendance start date on: their `id` and
  `source` are `null`, and the status is `ABSENT`, `ON_LEAVE`, `ON_DUTY`,
  `HALF_DAY` (half-day duty), or for today `NOT_PUNCHED`. Half-day leave with no
  punch is `NOT_PUNCHED` today and `ABSENT` afterwards. While no start date is
  set, no day is worked out.
  Without `workedOut` only stored rows are returned and `ON_DUTY` is sent as
  `PRESENT`, because mobile apps installed before it cannot read the rest. The
  same applies to `/attendance/today` and `/attendance/punch`.
  An Acting HOD sees only their own records, except with one `employeeId` and one
  `date` that has a correction waiting for them: then they get that person's day.
- `GET /attendance/biometric/devices` (`attendance.record`) → each allowed
  machine as `{ serialNumber, lastContactAt }`; `lastContactAt` is `null` until it
  connects.
- `POST /attendance/record` (`attendance.record`) `{ employeeId, date, checkIn?, checkOut?, status, notes? }` →
  201; manual attendance entry by HR Admin or Super Admin. 400 for a future day, a time on another day or still to come, or a check-out before the check-in; 404 for an unknown employee.
- `POST /attendance/corrections` (`attendance_correction.request`) `{ date, requestedCheckIn?, requestedCheckOut?, requestedStatus, reason }` →
  201; requests punch correction. Notifies the department HOD; HR Admin when the department has nobody to decide or the applicant is its HOD; the Principal for HR Admin’s own. 400 for a future date, one before the attendance start date, or a check-out that is not after the check-in.
- `GET /attendance/corrections?employeeId=&status=&page=&limit=` (`attendance.read`) →
  paged correction requests, filtered by optional employee/status and scoped by role. Own scope always forces the caller’s employee; department scope combines the employee filter with department restrictions. UUID/status/page/limit are validated (page ≥ 1; limit 1–200). Each has `canDecide`: whether the caller may approve or reject it now.
- `PATCH /attendance/corrections/:id` (`attendance_correction.approve`) `{ status: APPROVED|REJECTED, reviewNote? }` →
  approves or rejects a correction request (HOD or Acting HOD for their department, HR for all). An HOD’s own request is decided by HR Admin or the Principal; department reviewers get 403. Approving a date outside attendance is 409 `OUTSIDE_DATES`. If approved, automatically updates the daily attendance record. Notifies the employee.
- `GET /attendance/settings` (`attendance.read`) → `{ workDayStart, workDayEnd, gracePeriodMinutes, halfDayHours, fullDayHours, attendanceStartDate }`; the date is `null` until HR sets it.
- `PUT /attendance/settings` (`attendance_settings.manage`) → updates attendance policy settings. Without `attendanceStartDate` the saved date stays; `null` clears it. 400 for a date more than 60 days ahead, because machine scans before it are not kept.
- `POST /attendance/biometric/import` (`attendance.record`) and `POST /attendance/biometric/sync` (machine key or `attendance.record`) →
  counts of what was saved. The earliest time becomes check-in and the latest check-out, together with stored punches; an absence or blank time erases nothing. `skippedCount` counts days left alone, `outsideDatesCount` rows in the future or before the start date, and `ownCount` rows of the signed-in person. `import` also returns `rejectedRows: [{ employeeCode, date, problem }]`, rows not saved because their times cannot be right.
- `GET /attendance/biometric/stats` (`attendance.record`) → today's machine scans.
- `POST /attendance/corrections/:id/cancel` (`attendance_correction.request`) →
  the cancelled request; 400 once it is decided.
- `/iclock/*` (outside `/api/v1`) receives eSSL machines. See
  [ESSL_ADMS_SETUP.md](../deploy/ESSL_ADMS_SETUP.md).

## Leave

Implemented. Leave types, quotas, half days and carry-over are data HR can
change. The seed adds JCET's standard types; a migration adds `COMP_OFF`,
`MATERNITY` and `PATERNITY` with a quota of 0.

- `GET /leave/types` (`leave.read`) → every type, including retired ones
  (`active: false`).
- `POST /leave/types` (`leave_type.manage`) `{ code, name, yearlyQuota (days
or null for no limit), allowHalfDay?, carryForwardMax?, active? }` → 201;
  409 if the code or name exists. `PATCH /leave/types/:id` takes any of
  those fields. Amounts are whole or half days. Audit-logged.
- `GET /leave/balances?employeeId&year` (`leave.read`) → per type `{ leaveType,
active, year, entitled, carriedIn, used, pending, remaining }`; `entitled` and
  `remaining` are null for a type without a limit. Defaults: the caller and
  this year. HODs see their department; faculty and staff themselves.
- `GET /leave/requests?status&employeeId&year&month&awaitingMe` (`leave.read`) →
  requests in the caller's scope, newest first (at most 500). With
  `awaitingMe=true`: pending requests waiting for the caller's decision.
  `month=YYYY-MM`: requests with a day in that month (the leave calendar).
- `GET /leave/requests/:id` → one request; 404 outside the caller's scope.
- `GET /leave/requests/:id/classes` → the applicant's weekly timetable entries,
  for anyone who may read the request; 404 otherwise. Once the applicant has
  moved department, their old HOD sees only classes still in that department.
- `POST /leave/requests` (`leave.apply`) `{ leaveTypeId, startDate, endDate,
halfDay?: FIRST|SECOND, reason }` (dates `YYYY-MM-DD`) → 201 with `days`,
  `approverRoles` and `pendingRole`. Refused: last day before first, a half
  day over more than one date or on a type without half days, dates that
  cross 31 December (except `MATERNITY` and `PATERNITY`), only non-working days,
  less service than the policy's `minimumServiceDays` (400); overlap with the
  applicant's live leave or On-Duty request (409 `OVERLAP`, checked again on
  approval); more days than remain
  (400 `INSUFFICIENT_BALANCE`, pending days count as used unless the policy says
  otherwise); `COMP_OFF`, `MATERNITY` or `PATERNITY` without an approved policy
  (409 `POLICY_NOT_APPROVED`); two requests saved at once (409 `LEAVE_CHANGED`).
- `PATCH /leave/requests/:id/approve` `{ note? }` and `/reject` `{ note }`
  (`leave.approve`) → the request. The role in `pendingRole` acts (an HOD or
  Acting HOD only for their department), never on their own leave (403). The
  Principal may decide at any step. HR may take the HOD step only when the
  department has nobody else to take it; that decision is final. Approving
  the last step makes it APPROVED. 409 `ALREADY_DECIDED` if it changed
  meanwhile. Audit-logged. `/recommend` and `/recommend_coverage` are the same
  as `/approve`, for Android apps installed before December 2026.
- `PATCH /leave/requests/:id/cancel` (`leave.cancel`) → the applicant cancels
  while PENDING; 409 `NOT_PENDING` otherwise.

Request: `{ id, employee: { id, employeeCode, name }, department, leaveType,
startDate, endDate, halfDay, days, reason, status, approverRoles, pendingRole,
canDecide (the request waits for the caller, or the caller may decide it),
decisions: [{ step, role, approved, note, decidedAt, decidedBy }], createdAt }`.

Approval chain by the applicant's role: Faculty → HOD → HR Admin;
Non-Teaching Staff → HR Admin; HOD → Principal; Principal → Super Admin;
HR Admin → Principal (not yet confirmed by JCET). Days are working days in the
academic calendar. A policy with `entitlementUnit: CALENDAR_DAYS` counts every
date and refuses half days.

For `MATERNITY` and `PATERNITY`, `reason`, `referenceNumber`,
`operationalCoverageNote` and decision notes are hidden from everyone except the
applicant, HR Admin, Super Admin and that request's approver roles.

### Year-end rollover

- `GET /leave/rollover/preview?year&targetYear&departmentId` (`leave.read`) → `{ fromYear,
toYear, rolledOverIds, nothingLeft, policiesWithoutLimit, totalEmployees, totalDaysCarriedForward,
totalDaysLapsed, departmentSummaries, records }`. `records` lists everyone.
  `rolledOverIds` are the people already rolled over into `toYear`; the totals and
  `departmentSummaries` leave them out, so they show what a run would do.
  `nothingLeft` is true when a run would be refused with 409. `policiesWithoutLimit`
  names policies that carry days forward with no maximum; a run is then refused with 409
  `CARRY_FORWARD_LIMIT_MISSING`. `targetYear` defaults to
  the next year. HODs get their department; faculty and staff get 403.
- `GET /leave/rollover/export` takes the same query → `records` as CSV.
- `POST /leave/rollover/execute` (`leave_type.manage`) `{ fromYear, toYear,
departmentId?, notes? }` → `{ success, executedAt, summary }`. People already rolled
  over into `toYear` are left out, also of `summary.records`. 409 `ROLLOVER_ALREADY_EXECUTED`
  when nothing is left to write, or when another run did any of them meanwhile; then
  nothing is saved. `toYear` must be the year after `fromYear` (400), and `fromYear`
  must have ended in India (409 `YEAR_NOT_ENDED`).

### Policies and adjustments

- `POST /leave-policies` and `PATCH /leave-policies/:id`
  (`leave_policy.manage`). 400 when a `COMP_OFF` policy gives anything but 0 days;
  when a `COMP_OFF`, `MATERNITY` or `PATERNITY` policy is `active` without
  `approvalStatus: APPROVED`; or when an active maternity or paternity policy has
  no number of days.
- `POST /leave-adjustments` (`leave_policy.manage`) `{ employeeId, leaveCode,
policyYear, adjustmentType, days, reason }` → 201. 403 for your own balance, for
  any leave type. For the three codes above, 409 `POLICY_NOT_APPROVED` if the
  person has no approved policy for that year. `COMP_OFF` is counted in half days.
  400 for a year without leave policies, or for a debit larger than the days left
  (`INSUFFICIENT_BALANCE`).
  Audit-logged.

## Timetable

Implemented. Reads need `timetable.read`, changes `timetable.manage`. HR
Admin, Principal and Super Admin manage every class, HODs their own department,
and faculty only the classes they teach.

- `GET /timetable/periods` → the day's periods `{ number, startTime, endTime }`
  (seeded: seven periods, 09:00–17:00 with breaks).
- `GET /timetable/subjects?departmentId&semester`;
  `POST /timetable/subjects` `{ code, name, departmentId, semester, kind: THEORY|LAB }`
  → 201, 409 if the code exists. HODs add only their department's subjects.
- `GET /timetable/rooms`; `POST /timetable/rooms` `{ name, kind: CLASSROOM|LAB }`
  → 201, 409 if the name exists. Rooms are shared.
- `GET /timetable/swap-options` → the classes of the caller's department, to
  choose from when proposing a class swap.
- `GET /timetable/entries?departmentId&semester&section&facultyId` → classes
  in the caller's scope, ordered by day and period. Faculty get their own
  classes; HODs their department's plus any they teach.
- `POST /timetable/entries` `{ departmentId, semester, section, batch?,
subjectId, facultyId, roomId, day: MON–SAT, startPeriod, endPeriod }` → 201.
- `PATCH /timetable/entries/:id` (same body, replaces the entry);
  `DELETE /timetable/entries/:id` → 204. Faculty get 409 `CLASS_HAS_COVER` when
  they delete a class with substitution or swap records, or change anything but
  the room while it has some from today on.

Rules: the subject must belong to the entry's department and semester; the
faculty member must be active and teaching; lab subjects need a lab room.
**Clashes answer 409 `CLASH`** with a plain sentence, e.g. "Asha Patil already
teaches BCS501 to CSE 5A on Monday, period 2." A clash is the same faculty
member, room or class section at overlapping periods on one day; two different
lab batches (A1, A2) of a section may run together. Changes are audit-logged.

## Workload

Implemented. Reads need `workload.read`, band changes `workload.configure`
(Super Admin, Principal). Hours are computed live from the timetable, so
there is nothing to recalculate. Only active teaching staff are listed.

- `GET /workload?departmentId` → one row per faculty member in the caller's
  scope (all; HOD: own department; faculty: themselves):
  `{ faculty: { id, employeeCode, name, department, designation },
theoryHours, labHours, totalHours, minHours, maxHours,
status: UNDERLOADED|NORMAL|OVERLOADED|null }`. One period counts as one
  hour; `status` is null when the designation has no band.
- `GET /workload/faculty/:id` → the same row plus `classes` (timetable
  entries, as in `GET /timetable/entries`). 404 outside the caller's scope.
- `GET /workload/thresholds` → `[{ designation: { id, name }, minHours,
maxHours, updatedAt }]` for every teaching designation.
- `PUT /workload/thresholds/:designationId` `{ minHours, maxHours }` (whole
  hours, 0–72, min ≤ max) → the saved band; 404 for a non-teaching
  designation. Audit-logged.

## Substitution

Implemented. Reads need `substitution.read`, assigning `substitution.assign`
(Super Admin; HODs for their department's classes). A class is affected
when its teacher has approved leave on that date (Sundays skipped; a half
day covers morning classes for FIRST, afternoon ones for SECOND).

- `GET /substitution/rubric` → the score parts and their maximums.
- `GET /substitution/leave?from=YYYY-MM-DD` → approved leave ending on or after
  `from` (default today) that affects classes in the caller's scope:
  `[{ leave: { id, employee, department, leaveType, startDate, endDate,
halfDay, days }, classes, covered }]`. Faculty get an empty list. Here and in the
  next endpoint `leaveType` is always `LEAVE`, never the real type, and `days` counts
  the dates without Sundays, not the days charged.
- `GET /substitution/leave/:leaveId` → `{ leave, classes: [{ date, hours, entry,
coverage: null | { id, kind: SUBSTITUTE|NOT_NEEDED, substitute, note,
assignedAt } }] }`; 404 when nothing is in scope.
- `GET /substitution/leave/:leaveId/candidates?entryId&date`
  (`substitution.assign`) → up to 25 faculty, best first:
  `{ faculty: { id, employeeCode, name, department, designation }, score,
points: { subject, availability, department, workload, experience },
hoursAfter, maxHours, eligible, reason }`. Leaves out the absent teacher,
  anyone on approved leave that day and anyone teaching or substituting in an
  overlapping period. Someone the class would push over their weekly maximum
  is listed last with `eligible: false` and a `reason`.
- `POST /substitution/assignments` `{ leaveRequestId, timetableEntryId, date,
substituteId (or null), note? }` → 201 coverage. With `substituteId: null`
  the class runs without a substitute and `note` (the arrangement) is
  required. 400 `NOT_AVAILABLE` for a substitute who is not free or would go
  over their maximum; 409 `ALREADY_COVERED`. Audit-logged.
- `DELETE /substitution/assignments/:id` → 204 (undo). Audit-logged.
- `GET /substitution/mine` → classes the caller covers from today, each with
  `date`, `entry` and `coveringFor`. Classes taken in an approved swap are
  included, with `swap: true`.
- `GET /substitution/mine/given` → the caller's own classes that a colleague
  takes in an approved swap from today: `[{ entryId, date, takenBy }]`.

Score out of 100: subject 35 (teaches this subject; 15 for another subject
of the same kind in the department), availability 25 (12 if the class is
back to back with one of theirs), department 15 (5 for another department),
workload 15 (in proportion to hours left under the weekly maximum; 7 with no
band), experience 10 (years of teaching, up to 10). The substitute gets a
notification when assigned.

- `POST /substitution/swaps` `{ requesterEntryId, peerEntryId, requesterDate,
peerDate, reason }` → 201. Each date must fall on the weekday of its class
  (400 otherwise). 409 `SWAP_NOT_POSSIBLE` for a past or non-working day, a
  colleague who is teaching, covering, on leave or on official duty at that time,
  or a class that already has a swap or cover. Approving checks this again. An
  approved swap counts as cover (`coverage.swap: true`).
- `PATCH /substitution/swaps/:id/review` (`substitution.assign`) `{ approve,
note? }`. 403 for the requester and the colleague; the Principal decides then.

## On-Duty

- `GET /on-duty?view&status` and `GET /on-duty/:id` → requests with `reviewAs`:
  `RECOMMEND`, `APPROVE` or `null`, the decision the caller can make now.
  `view=approvals-queue` lists only what waits for the caller.
- `POST /on-duty` (`on_duty.apply`) → apply. 409 `OVERLAP` for dates that already
  have live leave or On Duty; recommending and approving check leave again.
- `POST /on-duty/:id/review` (`on_duty.approve`) → recommend, approve or reject.
- `POST /on-duty/:id/certificate` and `POST /on-duty/:id/cancel`
  (`on_duty.apply`).
- `attachmentUrl` and `attendanceCertificateUrl` must be `https` links of at most
  2,000 characters. The same rule covers the links on circulars and work
  assignments.

## Create account and account requests

- `GET /auth/signup/options` → `{ enabled, departments, designations }`. On when
  `RESEND_API_KEY` or the Google script is set, unless `SIGNUP_ENABLED=false`
  or the Principal or a Super Admin has closed the page.
- `POST /auth/signup/request` → 202; emails a six-digit code.
- `POST /auth/signup/verify` `{ requestId, code }` → the request then waits for
  approval. The Principal and Super Admins are alerted when the list stops being
  empty.
- `GET /account-requests`, `POST /account-requests/:id/approve` and
  `POST /account-requests/:id/reject` `{ reason }`: the Principal and Super Admin
  only.
- `GET /account-requests/signup` → `{ open, available }` and
  `PUT /account-requests/signup` `{ open }`: the page's on/off switch, for the same
  two. `available` is false when the server cannot send codes. Someone who already
  has a code can still finish after the page is closed.
- `GET /account-requests/hod-link` → `{ token, expiresAt }` or `null`, `POST` makes
  a new one for seven days (the old one stops) and `DELETE` turns it off, for the
  same two. The page is `/create-account#hod=<token>`, and works while the public
  page is closed.
- `POST /auth/signup/hod-options` `{ token }` → same as `options`, or 410
  `HOD_LINK_EXPIRED`. `POST /auth/signup/request` then takes `hodToken`, which marks
  the request `forHod` and makes `designationId` optional. Without one, the list shows
  the designation with id 0 and the approver sends the real one.
- Approving a `forHod` request must also send `asHod`. `true` gives the HOD role and
  makes them head of the department, which is sent as `hodDepartmentId`. If it
  already has a head, send that person's id as `replacesHodId`. When either no
  longer matches, the answer is 409 `HOD_CHANGED`.

## Academic calendar

Reads need `academic_calendar.read`, changes `academic_calendar.manage`.

- `GET /academic-calendar`, `POST /academic-calendar`,
  `POST /academic-calendar/range`, `POST /academic-calendar/holidays/bulk`,
  `GET|PATCH|DELETE /academic-calendar/:id`, `DELETE /academic-calendar/:id/period`
- `GET /academic-calendar/overview`,
  `GET|PATCH /academic-calendar/working-pattern`,
  `GET /academic-calendar/integration/check-day`,
  `GET /academic-calendar/integration/working-days`. In department scope these
  two answer for the caller’s department, and 403 for another one.
- `/academic-years` and `/semesters`: `GET /`, `GET /current`, `GET /:id`,
  `POST /`, `PATCH /:id`, `DELETE /:id`, `POST /:id/set-current`
- `GET /holidays`; `GET|POST /restricted-holidays`,
  `PATCH /restricted-holidays/:id`

## Exam duty

- `GET /exam-duty/sessions` and `GET /exam-duty/duties` (`exam_duty.read`)
- `POST /exam-duty/sessions`, `POST /exam-duty/duties` and
  `POST /exam-duty/auto-allot` (`exam_duty.manage`). An unknown room is 404 and
  nothing is saved. An exam ends on or after its first day, and duties fall
  within its dates (400). Auto-allot saves all its duties together and returns
  `{ allottedCount, duties, unallocatedRoomIds }`; the last are rooms left without
  staff.
- `GET /exam-duty/swap-colleagues` (`exam_duty.read`) →
  `[{ id, employeeCode, name, department: { code } }]`: active teaching staff
  without the caller.
- `POST /exam-duty/duties/:id/swap-request` (`exam_duty.read`) and
  `POST /exam-duty/duties/:id/swap-decide` (`exam_duty.manage`). 409 when the duty
  changed meanwhile. A request alerts the colleague and whoever can decide it.

## Circulars

- `GET /circulars`, `GET /circulars/:id` and `POST /circulars/:id/acknowledge`
  (`circular.read`)
- `POST /circulars`, `PATCH /circulars/:id`, `GET /circulars/:id/compliance` and
  `GET /circulars/:id/compliance/export` (`circular.manage`)

## Work assignments

- `GET /work-assignments`, `GET /work-assignments/:id` and
  `PATCH /work-assignments/:id/status` (`work_assignment.read`). The status can
  change only from `ASSIGNED` or `IN_PROGRESS` (409), and only the person given the
  work can submit it (403).
- A `dueDate` sent as a date alone means the end of that day in India. A day
  that has passed is 400.
- `POST /work-assignments` and `POST /work-assignments/:id/review`
  `{ decision: APPROVE|REQUEST_REVISION, feedback? }` (`work_assignment.assign`).
  The review also takes `{ status: COMPLETED|IN_PROGRESS, reviewFeedback? }` from
  Android apps installed before December 2026.
  Work given to several people is saved for all of them or none.
- `POST /work-assignments/:id/cancel` (`work_assignment.assign`), no body: the
  person who gave the work, or an admin whose own work it is not. 409 once completed
  or cancelled. The person it was given to is alerted.

## Onboarding

- `GET /onboarding` and `GET /onboarding/:id` (`recruitment.read`)
- `POST /onboarding`, `PATCH /onboarding/:id`, `POST /onboarding/:id/issue-letter`,
  `POST /onboarding/:id/status` and `POST /onboarding/:id/complete`
  (`recruitment.manage`)
- `POST /onboarding/:id/decision` (`recruitment.approve`)

## Helpdesk

- `GET|POST /helpdesk/tickets`, `GET /helpdesk/tickets/:id` and
  `POST /helpdesk/tickets/:id/comments` (`helpdesk.create`)
- `PATCH /helpdesk/tickets/:id` (`helpdesk.manage`)

## Settings, audit log and accreditation

- `GET /settings` (signed in) and `PATCH /settings` (`settings.manage`)
- `GET /audit-logs?resource&action&search&from&to&page&limit&format=json|csv`
  (`audit_log.read`). `from` and `to` are India dates, both included. The CSV holds at
  most the newest 5,000 matching rows.
- `GET /accreditation/summary` (`report.read`, all or department scope)

## Notifications

Implemented. Each person sees only their own (`notification.read`, own).

- `GET /notifications?after=&limit=` → newest first, `{ data, hasMore }`;
  `limit` 1–50 (default 20), `after` is the last id of the previous page.
  Each has `id`, `kind`, `title`, `body`, `link`, `readAt`, `createdAt`.
- `GET /notifications/unread-count` → `{ data: { count } }`
- `PATCH /notifications/:id/read` → 204; 404 for someone else's
- `PATCH /notifications/read-all` → 204
- `POST /notifications/announcements` (`announcement.send`) with
  `{ title, body, departmentId? }` → 201 `{ data: { recipients } }`. Scope
  all sends to everyone or one department; a HOD's always go to their own
  department. The sender is left out; audited as `announcement.send`.
- `POST /notifications/test` (`notification.read`) → adds a test message to the
  caller's own inbox.

Sent automatically: leave waiting for your step (`leave.waiting`), your leave
moved on, approved or rejected (`leave.progress|approved|rejected`), and a
class you cover (`substitution.assigned`). Also exit steps (`exit`), appraisal
steps (`appraisal.waiting|returned|final`) and HR's daily staff reminders
(`staff.reminder`, in the app only).

There is no live connection: web and mobile ask for the count every 30 seconds.

## Reports

Implemented. Protected by `report.read`. Scoped: Super Admin / HR Admin / Principal (all), HOD (own department only), Faculty / Staff (403 Forbidden).

- `GET /reports/summary` (`report.read`)
  - Executive institutional KPIs and chart datasets:
    - Headcount breakdown (total, teaching, non-teaching, doctorates, cadre distribution).
    - Campus-wide attendance % today, presence/absence/late counts, department-wise averages.
    - Monthly leave days, active leaves today, and 4-month leave category trends.
    - Academic continuity rate %, classes affected vs covered, uncovered lectures.
    - Faculty workload compliance % (VTU/AICTE bands).
  - Returns: 200 `{ data: ExecutiveSummary }`
- `GET /reports/attendance?from=&to=&departmentId=&format=json|csv` (`report.read`)
  - Staff attendance breakdown: Days present, late, half-day, absent, on leave, and rate %.
  - Each row has `status`: `ACTIVE`, or `ARCHIVED` for someone who has left. They are listed
    for dates they have attendance in, and are never absent after leaving.
  - When `format=csv`, returns a direct downloadable RFC 4180 CSV file with `Content-Disposition`.
- `GET /reports/leave?from=&to=&departmentId=&format=json|csv` (`report.read`)
  - Departmental leave quota distribution: Requests count, approved days, and CL/ML/EL breakdown.
  - Each row has `status`, as above. People who have left are listed when they have approved
    leave in the dates.
  - When `format=csv`, returns a direct downloadable CSV file.
- `GET /reports/workload?departmentId=&format=json|csv` (`report.read`)
  - Weekly faculty workload audit: Theory hours, Lab hours, Total teaching hours, Min/Max AICTE thresholds, and status (`NORMAL` | `OVERLOAD` | `UNDERLOAD` | `UNCONFIGURED`). Unconfigured bands have null min/max thresholds.
  - When `format=csv`, returns a direct downloadable CSV file.
- `GET /reports/continuity?from=&to=&departmentId=&format=json|csv` (`report.read`)
  - Syllabus and academic continuity audit: Impacted classes due to leaves, substitute faculty assignments, and coverage status (`COVERED` | `UNCOVERED`).
  - When `format=csv`, returns a direct downloadable CSV file.

Report dates must be real ISO dates, with `from <= to`. CSV downloads use the
same Bearer authentication and department scoping as JSON; text cells that
could be interpreted as spreadsheet formulas are escaped. Empty summaries
return zero counts, without sample values. Continuity counts approved-leave
classes whether or not a substitution has been assigned. Historical class
coverage is derived from the current timetable. Leave totals clip overlapping
requests to the selected dates (Sundays excluded).

## Daily job

- `GET /cron/cleanup` with `Authorization: Bearer <CRON_SECRET>`. Vercel calls it
  once a day at 02:30 IST. It removes old sessions and password-reset rows, copies
  leave policies into a year that has none (next year, from December), and sends
  HR reminders.
  → `{ status: 'ok', purged: { refreshSessions, passwordResetChallenges,
passwordResetThrottles }, policiesCreated, remindersSent }`.
  Errors: 503 `CRON_DISABLED` when `CRON_SECRET` is not set; 401 `UNAUTHORIZED`
  for a wrong one; 500 if the policy copy or the reminders fail (the clean-up has
  already run).

## Remote push — IOS-010

Disabled by default. See `mobile/ios-docs/REMOTE_PUSH.md` for approved-project,
signing and physical-device acceptance requirements. No public send/test endpoint.

- `GET /notifications/:id` (`notification.read`) → `{ data: Notification }` for
  the current user only; another user's ID is 404.
- `GET /notifications/push` (`notification.read`) →
  `{ data: { enabled, projectId: string | null } }` (the project UUID is public).
- `POST /notifications/push/devices` (`notification.read`) with strict
  `{ token, platform: "ios" | "android", projectId, refreshToken }` → 204.
  Requires a valid Expo token, configured project match and the caller's current,
  unrevoked refresh credential. User/session ownership comes from authentication,
  never from a supplied user ID. Returns 503 while disabled, 400 for invalid input
  or project mismatch, 401 for invalid/foreign refresh credentials, and 409 for
  more than ten devices. One token per session; token/account changes replace the
  previous association and remove old queued messages for that device.
- `DELETE /notifications/push/devices` (Bearer authentication) with strict
  `{ refreshToken }` → 204 idempotently removes only that user's matching session
  registration. Permission loss does not prevent unregistering. Neither route
  returns device tokens or refresh credentials.

Refresh rotation preserves registrations/outbox entries for the replacement
session. Confirmed logout and password-change revocation remove the relevant
registrations. Expired sessions and inactive accounts are pruned by the enabled
worker. Notification creation queues private generic payloads transactionally;
worker/provider errors do not roll back leave/substitution operations.

## New-password policy

All newly set passwords require at least 12 characters, one ASCII lowercase letter,
one ASCII uppercase letter, one digit, and one punctuation character or symbol.
Whitespace alone does not satisfy the symbol requirement. Maximum: 72 UTF-8 bytes
(a limit kept from bcrypt). The canonical implementation is `@campushr/password-policy`,
shared by API, website and mobile. It applies to email recovery, web/native own
password changes, HR user creation/reset and administrator seeding. Existing
passwords continue to be accepted by the unchanged sign-in contract.
