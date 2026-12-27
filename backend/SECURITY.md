# Backend Security

## Authentication

- Passwords are hashed with Argon2id (19 MiB, 2 passes, 1 lane; `src/common/password-hash.ts`),
  using Node's own `crypto.argon2`
- Logins from before still have a bcrypt hash. It is checked as before and saved
  again as Argon2id the next time the person signs in. Nobody is signed out, but
  an open reset code of theirs stops working
- A version of the API from before this change cannot read Argon2id hashes, so
  after rolling back, upgraded logins need a password reset
- Short-lived access tokens
- Refresh token rotation
- Logout token revocation strategy

## Browser and native sessions

Browser auth keeps refresh tokens in HttpOnly SameSite=Strict cookies. Native auth uses explicit `/auth/native/*` routes with refresh credentials in JSON; it rejects `Origin` and `Cookie` headers, sets `Cache-Control: no-store` and emits no cookies. This is transport separation, not device attestation.

Both reuse the same hashed session store, rotation/replay protection, revocation and login/password-attempt limits. Never log or include refresh credentials in URLs. Native secure-storage and restart requirements are documented in [NATIVE_SESSION.md](../mobile/ios-docs/NATIVE_SESSION.md); the native provider now uses this contract with refresh-only device-local secure storage and single-flight renewal.

## Authorization

- RBAC middleware (`requirePermission`). `test/route-guards.test.ts` calls every
  route and fails if a new one is open without being listed there
- Resource ownership checks
- Department-scope checks

## API Security

- Rate limiting on every route, each minute (`src/middleware/rate-limit.ts`): 300
  requests a person, of which 100 may be changes, and 1,000 an address for
  people who are signed out. Counted in memory by each server instance
- Five wrong passwords for one email or employee ID from one address close
  sign-in with it there for 15 minutes (the two are counted separately, so ten
  for one person). This, reset codes and sign-ups are counted in the database. Each
  try is counted before the password is checked, so guesses sent together get no
  extra ones. A new password starts the count afresh
- A wrong sign-in always costs one Argon2id and one bcrypt check, so the wait
  does not tell which accounts exist
- Signing in, renewing a session and signing out have an address allowance of
  their own, and so do the attendance machines. Someone on the campus network
  could still fill one on purpose; only a firewall rule stops that
- CORS policy
- Helmet
- Payload size limits
- Input validation
- SQL injection protection via ORM
- Every `/api/v1` reply is sent with `Cache-Control: no-store`

## Sensitive Data

Aadhaar, PAN, salary and bank details are **not stored**, so there is nothing to
encrypt or mask. Do not add them.

| Private information                                                                      | Who can read it                                                                                                      | What the audit log keeps                                                                 |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Personal details (`employee_personal_details`)                                           | HR Admin, the Principal, Super Admin and the person                                                                  | Each view of someone else's details, each change (field names only) and each import      |
| AISHE worksheet (CSV with personal details)                                              | HR Admin, the Principal and Super Admin                                                                              | Each download, with the date and number of teachers                                      |
| Probation, contract and retirement dates                                                 | HR Admin, Super Admin, the Principal and the person                                                                  | Each change, with the dates                                                              |
| Exit reason and decision note                                                            | HR Admin, Super Admin, the Principal and an HOD who may decide it. The leaver sees them only if they raised the exit | Type, dates, status and section. Only whether the reason or note changed, never the text |
| Maternity and paternity leave: reason, certificate number, cover note and decision notes | The applicant, HR Admin, Super Admin and that request's approver roles                                               | The request without these details                                                        |
| Appraisal confidential report and total out of 100                                       | The Principal, and the HOD while it waits for them or if they wrote that review                                      | The change of status only, never marks or notes                                          |

The substitution list never names the type of leave, whatever it is, because any HOD
whose class is affected can see it. Its number of days comes from the dates only.

The Principal and Super Admin can read the audit log, which is why it holds names
of fields and not their values.

- An HOD cannot see other people's personal details, including emergency
  contacts. The Principal can, by JCET's decision of 26 December 2026.
- Why an HOD is away is shown only to HR Admin, the Principal, Super Admin, that
  department's HOD and the Acting HOD. Everyone else sees the names and dates.
- A view of someone else's details is recorded before the reply is sent. If it
  cannot be recorded, nothing is returned.
- Error messages about personal details never repeat the value that was sent.
- Exit notices are also emailed, so they never give the type, reason or note.
- No-dues notes are visible to everyone who can open that exit, including the
  leaver. Do not write anything private there.
- Super Admin has no screen for the confidential report, but could reset the
  password of a login that can read it. That is audit-logged and signs the person
  out.

Audit actions: `employee.personal_details.view`, `employee.personal_details.update`,
`employee.personal_details.import`, `employee.service_history.add`,
`employee.service_history.correct`, `employee.service_history.remove`,
`aishe.export`, `exit.create`, `exit.update`,
`exit.approve`, `exit.reject`, `exit.withdraw`, `exit.cancel`, `exit.clear`,
`exit.unclear`, `exit.complete`, `appraisal.start`, `appraisal.submit`,
`appraisal.review`, `appraisal.return`, `appraisal.finalise`, `appraisal.delete`,
`leave_adjustment.create`, `leave_policy.copy_year`.

Saving an appraisal draft, and adding or removing a training record, is not
audit-logged.

## Protected logins

Only the Principal or a Super Admin can archive, or complete the exit of, someone
whose login role is Super Admin, Principal or HOD. Only they can change those
logins, including the email.
Nobody can archive themselves, or decide, edit, clear or complete their own exit.
All of these answer 403.
The rule looks at the login role, not the HOD post. HR Admin can still edit the
rest of the employee record of these people; that change is audit-logged.

Changing the email on a staff record also changes the login's email. The person
is signed out everywhere and open reset codes stop working, so whoever holds the
old address cannot reset the password. The old address gets an email with the
time, without the new address (needs `RESEND_API_KEY`).

## Password reset and notices

- A new reset code does not cancel earlier ones. Each lasts 10 minutes, allows
  five tries, and stops working once the password or the email changes.
- The college's daily limit counts only emails to real accounts. When it is
  reached, the reply stays the same and no email is sent.
- Someone who knows a person's email can still use up that person's five
  requests an hour, and someone who knows many can still use up the daily limit.
- After a password change, a reset, or a new password from HR, the person gets an
  email with the time. It needs `RESEND_API_KEY`, and never has the password or a
  code.

## Attendance machines

The eSSL protocol has no real sign-in: a machine is known only by its serial
number, which anyone at the keypad can read. `ESSL_RELAY_SECRET` closes this for
machines that use the relay. See [ESSL_ADMS_SETUP.md](../deploy/ESSL_ADMS_SETUP.md)
for what remains. Staff cannot mark their own punch as a machine scan or an HR
entry.

## Audit

Mandatory audit logs for:

- Permission changes
- Employee changes
- Approvals

## Mobile attendance

IOS-006 adds optional explicit punch actions and a UTC date expectation. Conditional database writes prevent duplicate/concurrent explicit check-ins from turning into check-outs or overwriting recorded timestamps. Existing web toggle payloads remain supported. Own attendance/correction lists fail closed when the caller lacks an employee link; department lists fail closed without a department. An Acting HOD reads one more thing: the stored day of a correction that waits for their decision. An optional correction employee filter is combined with role scope, never used to bypass it. No migration or new permission is required.

## Remote push

Expo tokens are confidential routing credentials stored only in `push_devices`;
there is no token-list endpoint or token logging. Registration combines Bearer
permissions with the caller's current refresh-session ownership and approved
project validation. Bodies cannot set a user/session ID. Deregistration remains
available after notification permission loss. Revoked/expired/inactive sessions
and role permissions are checked before provider sends; refresh rotation transfers
registrations, and confirmed logout/password revocation removes them.

`push_deliveries` holds a notification/device association, attempts, lease and Expo
ticket ID, not a copy of private notification text. Lock-screen text is generic;
only opaque notification/recipient IDs leave the server. The app authenticates,
checks recipient ownership and fetches the owned notification before navigating.
Already accepted provider deliveries cannot be recalled, and offline logout cannot
confirm revocation. Document these limits and Expo/APNs data processing before
release. `PUSH_ENABLED` defaults off; enhanced Expo push security uses a server-only
`EXPO_ACCESS_TOKEN`. Never include it in mobile public configuration.
