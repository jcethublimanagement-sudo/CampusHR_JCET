# Database Schema

## Core Tables

### users

- id
- email
- password_hash
- role_id
- employee_id
- status
- last_login_at
- created_at
- updated_at

### refresh_sessions

- id
- user_id
- token_hash (SHA-256 of the refresh token; the token itself is never stored)
- expires_at
- revoked_at
- user_agent
- ip
- created_at
- last_used_at

### roles

- id
- name

### permissions

- id
- key
- description

### role_permissions

- role_id
- permission_id

### employees

Implemented (`backend/src/database/schema.prisma`).

- id (uuid)
- employee_code (unique, uppercase, e.g. JCET-CSE-021)
- first_name
- last_name
- email (unique, lowercase)
- phone (optional)
- department_id → departments (restrict delete)
- designation_id → designations (restrict delete)
- joining_date (date)
- employment_type (PERMANENT, CONTRACT, PROBATIONARY, VISITING)
- status (ACTIVE, ARCHIVED; archived records are kept)
- probation_end_date, contract_end_date, retirement_date (dates, optional; HR is
  reminded before each)
- qualification, specialization, experience_years (optional)
- created_at
- updated_at

Aadhaar and PAN are not stored anywhere in CampusHR.

### employee_personal_details

Implemented. Private; one row per employee, deleted with the employee. Every
field is optional. Who may read it: `SECURITY.md`.

- employee_id (primary key) → employees
- gender, date_of_birth, social_category, religious_community, has_disability
- teaching_since, highest_qualification_level, teaching_eligibility,
  discipline_category, discipline_group, non_teaching_years
- aicte_id, vtu_id, orcid_id, scopus_id
- address, blood_group
- emergency_contact_name, emergency_contact_relation, emergency_contact_phone
- created_at, updated_at

### employee_service_events

Implemented. Each row is the person's full post from its date onwards.

- id, employee_id → employees
- kind (PAST, JOINED, OPENING, CHANGED, LEFT)
- effective_date; unique (employee_id, effective_date, kind)
- department_id, designation_id, employment_type
- order_ref (office order number, optional)
- recorded_by_id → users, created_at

OPENING marks where records began for staff who were already in CampusHR. The
migration added it for active staff, and added OPENING and LEFT for archived staff
whose archiving is in the audit log. Archived staff without that entry have no
history until HR adds their leaving date. A leaving date before OPENING moves
OPENING back to that day, and correcting it to a later date moves OPENING forward
with it, at most to the day records began. It never moves any other entry.

### staff_reminders

Implemented. One row per reminder sent, so none is sent twice.

- id, employee_id → employees
- kind (PROBATION_END, CONTRACT_END, RETIREMENT, EXIT_OVERDUE)
- due_date; unique (employee_id, kind, due_date)
- created_at

### exit_requests

Implemented. An employee with an exit cannot be deleted.

- id (uuid), employee_id → employees
- type (RESIGNATION, RETIREMENT, CONTRACT_END, TERMINATION, DEATH)
- reason (private, see `SECURITY.md`)
- notice_date, notice_period_months (optional), last_working_day
- status (PENDING, APPROVED, REJECTED, WITHDRAWN, COMPLETED)
- approver (HOD_OR_PRINCIPAL, PRINCIPAL, SUPER_ADMIN; set when created)
- raised_by_id, decided_by_id → users; decided_at, decision_note (private)
- completed_at, letter_ref_no (unique, e.g. JCET/EXIT/2027/001)
- created_at, updated_at

One open exit per person is enforced by the API, not by a database constraint.

### exit_clearances

Implemented. No-dues ticks. No amounts are kept.

- id, exit_id → exit_requests, section; unique (exit_id, section)
- cleared_at, cleared_by_name, note
- recorded_by_id → users

### employee_trainings

Implemented.

- id (uuid), employee_id → employees
- title, organiser, mode (ONLINE, OFFLINE, HYBRID)
- start_date, end_date
- duration, duration_unit (HOURS, DAYS)
- certificate_number (optional; no file is kept)
- created_at, updated_at

### appraisals

Implemented. An employee with an appraisal cannot be deleted.

- id (uuid), employee_id → employees, academic_year_id → academic_years; unique
  (employee_id, academic_year_id)
- status (DRAFT, PENDING_HOD, PENDING_PRINCIPAL, FINAL)
- self_report (JSON)
- facts, scoring (JSON; the year's records and the maximum marks, copied when
  submitted)
- submitted_at, return_note
- hod_review (JSON), hod_reviewed_by_id → users, hod_reviewed_at
- final_review (JSON), finalised_by_id → users, finalised_at
- hod_confidential_score, hod_confidential_note, final_confidential_score,
  final_confidential_note (confidential, see `SECURITY.md`)
- created_at, updated_at

### departments

- id
- code (unique, fixed after creation; part of employee IDs)
- name (unique)
- hod_employee_id → employees (unique, cleared when the HOD is archived)
- created_at
- updated_at

### designations

- id
- name (unique)
- level (lower is more senior)
- category (TEACHING, NON_TEACHING)

### attendance

- id
- employee_id
- date
- check_in
- check_out
- status
- source

### attendance_settings

One row: the work day, grace period and half-day and full-day hours, plus
`attendance_start_date` (nullable), the first day attendance is counted. While
it is null, nobody is worked out as absent.

### biometric_devices
- serial_number (primary key)
- last_contact_at

When each eSSL machine was last heard from. A machine appears after its first
contact.

### leave_types

Implemented. JCET's rules are data HR enters (`leave_type.manage`).

- id, code (unique, uppercase, e.g. CL), name (unique)
- yearly_quota (days; null = no limit, e.g. loss of pay)
- allow_half_day
- carry_forward_max (most unused days moving into the next year; 0 = none)
- active (retired types keep their history but take no new requests)
- created_at, updated_at
- Check: quota and carry-over are whole or half days, not negative.

Migration `20261225120000_new_leave_types` adds COMP_OFF, MATERNITY and PATERNITY
with a quota of 0. They work only through an approved leave policy.

Balances are not stored: a year's balance is the quota plus days carried in
(capped, counted from the joining year), minus approved and pending days.

### leave_requests

Implemented.

- id (uuid)
- employee_id → employees; department_id (the applicant's, when applying)
- leave_type_id → leave_types
- start_date, end_date (inclusive; the same calendar year, except maternity and
  paternity leave); half_day (FIRST | SECOND, one date only)
- days (working days in the academic calendar, or every date when the policy
  counts calendar days; 0.5 for a half day)
- reason
- status (PENDING | APPROVED | REJECTED | CANCELLED)
- approver_roles (the chain, fixed when applying); pending_role (who acts
  next; null once decided)
- created_at, updated_at

### leave_decisions

Implemented. One row per approval or rejection.

- id, request_id → leave_requests, step, role
- decider_user_id → users, approved, note, decided_at

### periods

Implemented. number (1–7), start_time, end_time ("HH:MM").

### subjects

- id
- code (unique VTU course code, uppercase)
- name
- department_id → departments
- semester (1–8)
- kind (THEORY, LAB)

### rooms

- id
- name (unique)
- kind (CLASSROOM, LAB)

### timetable_entries

Implemented.

- id (uuid)
- department_id, semester, section (e.g. A), batch (optional, e.g. A1)
- subject_id → subjects
- faculty_id → employees
- room_id → rooms
- day (MON–SAT)
- start_period, end_period (inclusive; a lab may span two)
- created_at, updated_at

### workload_thresholds

Implemented. Weekly hours themselves are not stored: they are summed from
`timetable_entries` (one period = one contact hour; theory vs lab by the
subject's kind).

- designation_id (primary key) → designations (teaching only)
- min_hours, max_hours (check: 0 ≤ min ≤ max); below min is underloaded,
  above max overloaded
- updated_at

Seeded: Professor 10–14, Associate Professor 12–16, Assistant Professor
14–18. The Principal changes them in the app.

### substitutions

Implemented. How each class missed through approved leave is covered.

- id (uuid)
- leave_request_id → leave_requests; timetable_entry_id → timetable_entries
  (deleting the class deletes its coverage)
- date; unique (timetable_entry_id, date)
- kind (SUBSTITUTE | NOT_NEEDED); substitute_id → employees (SUBSTITUTE only);
  note (the arrangement, required for NOT_NEEDED)
- assigned_by_user_id → users, created_at

### documents

- id
- employee_id
- type
- file_url
- verification_status
- expiry_date

### notifications

Implemented. Deleted with the user.

- id
- user_id
- kind (`leave.waiting`, `leave.approved`, `substitution.assigned`,
  `announcement`, …)
- title
- body
- link (web path to open, optional)
- read_at
- created_at

Indexed on (user_id, created_at) and (user_id, read_at).

### audit_logs

Implemented; written in the same transaction as each employee or department
change.

- id
- actor_user_id
- action
- resource
- resource_id
- before_json
- after_json
- created_at

## Remote push (IOS-010)

Migration `20261022120000_push_devices` adds:

- `push_devices`: UUID ID, unique Expo routing token, owned user ID, unique refresh
  session ID, approved Expo project UUID, `ios|android` platform, registration update timestamp. Deleting the
  user/session cascades; token rotation/account transfer updates ownership through
  the validated API. Tokens must never be returned in list APIs or logs.
- `push_deliveries`: UUID ID, notification/device foreign keys (cascade), unique
  notification/device pair, attempt count, next attempt/lease time, optional Expo
  ticket ID and creation time. Due-time indexing supports concurrent worker claims.

Logout/password changes remove devices for ended sessions. Refresh rotation moves
registrations to the replacement session while preserving queued jobs. The queue
never stores private message text separately. Applying this migration to a real
local/staging/production database remains an explicit deployment step.
