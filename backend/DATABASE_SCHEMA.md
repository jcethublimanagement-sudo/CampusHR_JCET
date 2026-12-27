# Database Schema

The tables, columns, types and relations are in
[`schema.prisma`](src/database/schema.prisma), which is always current. This page
keeps only what the schema cannot say.

Migrations are in `src/database/migrations/` and run on each production deploy.
They must be additive and safe on a live database.

## Not stored

- Aadhaar, PAN, bank details and salary.
- Files. The `documents` table is left from the removed document feature.
- Refresh tokens and one-time codes: only their hashes are kept.
- Leave balances: a year's balance is worked out from the leave policy, the
  adjustments, and approved and pending days.
- Weekly teaching hours: they are summed from `timetable_entries`, where one
  period is one contact hour.

## Rules behind the tables

- **employees:** `employee_code` is unique and in capitals; `email` is unique and
  in lower case. Archived records are kept. Changing the email also changes
  `users.email`.
- **employee_personal_details:** private. Who may read it: [`SECURITY.md`](SECURITY.md).
- **employee_service_events:** each row is the person's full post from its date
  onwards. `OPENING` marks where records began for staff who were already in
  CampusHR. Archived staff whose archiving was not in the audit log have no history
  until HR adds their leaving date. A leaving date before `OPENING` moves `OPENING`
  back to that day, and correcting it to a later date moves `OPENING` forward with
  it, at most to the day records began. It never moves any other entry.
- **staff_reminders:** one row per reminder sent, so none is sent twice.
- **exit_requests:** the API, not the database, enforces one open exit per person.
  `approver` is set when the exit is created. `reason` and `decision_note` are
  private.
- **appraisals:** `facts` and `scoring` are copied when the appraisal is submitted.
- **departments:** `code` is fixed after creation, because it is part of employee
  IDs. The HOD is cleared when that person is archived.
- **attendance_settings:** one row. While `attendance_start_date` is null, nobody is
  worked out as absent.
- **biometric_devices:** when each eSSL machine was last heard from. A machine
  appears after its first contact.
- **leave_types:** retired types keep their history but take no new requests.
  `COMP_OFF`, `MATERNITY` and `PATERNITY` have a quota of 0 and work only through an
  approved leave policy.
- **leave_balance_adjustments:** the year-end rollover writes here, only for a year that
  has ended and only into the next one.
- **leave_requests:** `approver_roles` is fixed when applying. `days` counts working
  days, or every date when the policy counts calendar days.
- **substitutions:** deleting a class deletes its coverage.
- **push_devices:** tokens are never returned or logged. Deleting a user or session
  removes them.
- **push_deliveries:** hold no copy of the message text.
- **exam_duties:** one duty per person, date and session. No database rule stops two
  duties in one room; the API checks it.
- **account_requests:** deleted once decided; the audit log keeps the decision.
- **audit_logs:** written in the same transaction as the change. Indexed by date for
  the audit page.
