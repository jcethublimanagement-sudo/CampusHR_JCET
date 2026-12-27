# User Roles & Permissions

## Super Admin

Full system access.

## HR Admin

Employee, job titles, attendance, recruitment, timetables, reports.

## Principal

Runs the whole college: every Super Admin and HR Admin power, plus the
Principal's own approvals (decided 26 December 2026).

## HOD

Department-scoped employee, leave, timetable, workload, substitution.

## Faculty

Own profile, attendance, leave, timetable (including adding their own classes),
workload.

## Non-Teaching Staff

Own profile, attendance, leave, notices.

## Permission Model

Permissions use:

```text
resource.action.scope
```

Scopes:

- **all** — every record in the institution.
- **department** — records of employees in the user's own department.
- **own** — records belonging to the signed-in user's employee record.

A wider scope covers the narrower ones: `leave.read.all` also allows reading
department and own leave. Each role is granted only its widest scope per action.

## Permission Matrix

Approved 13 October 2026. The server seeds these grants from
`backend/src/modules/auth/permissions.ts`; keep the two in step.

Added in December 2026 and waiting for the owner's approval: the Exits and
Appraisals rows, and Principal and HOD access to their own record
(`employee.update`, `employee.read_sensitive`).

`A` = all · `D` = own department · `O` = own records · `—` = no access.
The key is `resource.action.<scope>`, e.g. `leave.approve.department`.

| Permission                                      | Super Admin | HR Admin | Principal | HOD | Faculty | Non-Teaching Staff |
| ----------------------------------------------- | :---------: | :------: | :-------: | :-: | :-----: | :----------------: |
| **Employees**                                   |             |          |           |     |         |                    |
| `employee.read`                                 |      A      |    A     |     A     |  D  |    O    |         O          |
| `employee.create`                               |      A      |    A     |     A     |  —  |    —    |         —          |
| `employee.update` ¹                             |      A      |    A     |     A     |  O  |    O    |         O          |
| `employee.archive`                              |      A      |    A     |     A     |  —  |    —    |         —          |
| `employee.read_sensitive` (personal details)    |      A      |    A     |     A     |  O  |    O    |         O          |
| `academic_record.manage` (qualifications, publications, training) |      A      |    A     |     A     |  O  |    O    |         O          |
| **Departments**                                 |             |          |           |     |         |                    |
| `department.read`                               |      A      |    A     |     A     |  A  |    A    |         A          |
| `department.manage` (create, edit, assign HOD, job titles) |      A      |    A     |     A     |  —  |    —    |         —          |
| **Attendance**                                  |             |          |           |     |         |                    |
| `attendance.read`                               |      A      |    A     |     A     |  D  |    O    |         O          |
| `attendance.check_in`                           |      —      |    O     |     O     |  O  |    O    |         O          |
| `attendance.record` (manual entry)              |      A      |    A     |     A     |  —  |    —    |         —          |
| `attendance_settings.manage` (work timings)      |      A      |    A     |     A     |  —  |    —    |         —          |
| `attendance_correction.request`                 |      —      |    O     |     O     |  O  |    O    |         O          |
| `attendance_correction.approve`                 |      A      |    A     |     A     |  D  |    —    |         —          |
| **Leave**                                       |             |          |           |     |         |                    |
| `leave.apply`                                   |      —      |    O     |     O     |  O  |    O    |         O          |
| `leave.read`                                    |      A      |    A     |     A     |  D  |    O    |         O          |
| `leave.cancel` (own pending requests)           |      —      |    O     |     O     |  O  |    O    |         O          |
| `leave.approve` ²                               |      A      |    A     |     A     |  D  |    —    |         —          |
| `leave_type.manage` (types, balances, policy)   |      A      |    A     |     A     |  —  |    —    |         —          |
| `leave_policy.read`                             |      A      |    A     |     A     |  D  |    O    |         O          |
| `leave_policy.manage`                           |      A      |    A     |     A     |  —  |    —    |         —          |
| **On-duty (OD)**                                |             |          |           |     |         |                    |
| `on_duty.apply`                                 |      —      |    O     |     O     |  O  |    O    |         O          |
| `on_duty.read`                                  |      A      |    A     |     A     |  D  |    O    |         O          |
| `on_duty.approve`                               |      A      |    A     |     A     |  D  |    —    |         —          |
| **Timetable**                                   |             |          |           |     |         |                    |
| `timetable.read`                                |      A      |    A     |     A     |  D  |    O    |         —          |
| `timetable.manage` ⁵                            |      A      |    A     |     A     |  D  |    O    |         —          |
| **Faculty workload**                            |             |          |           |     |         |                    |
| `workload.read`                                 |      A      |    A     |     A     |  D  |    O    |         —          |
| `workload.configure` (thresholds)               |      A      |    —     |     A     |  —  |    —    |         —          |
| **Smart substitution**                          |             |          |           |     |         |                    |
| `substitution.read`                             |      A      |    —     |     A     |  D  |    O    |         —          |
| `substitution.assign`                           |      A      |    —     |     A     |  D  |    —    |         —          |
| **Exam duty**                                    |             |          |           |     |         |                    |
| `exam_duty.read`                                 |      A      |    A     |     A     |  D  |    O    |         —          |
| `exam_duty.manage`                               |      A      |    A     |     A     |  D  |    —    |         —          |
| **Faculty academic profile**                    |             |          |           |     |         |                    |
| `academic_profile.read`                         |      A      |    A     |     A     |  D  |    O    |         —          |
| `academic_profile.update`                       |      A      |    A     |     A     |  O  |    O    |         —          |
| **Academic calendar & holidays**                |             |          |           |     |         |                    |
| `academic_calendar.read`                        |      A      |    A     |     A     |  D  |    D    |         D          |
| `academic_calendar.manage`                      |      A      |    A     |     A     |  —  |    —    |         —          |
| **Notifications**                               |             |          |           |     |         |                    |
| `notification.read`                             |      O      |    O     |     O     |  O  |    O    |         O          |
| `announcement.send`                             |      A      |    A     |     A     |  D  |    —    |         —          |
| **Digital circulars**                            |             |          |           |     |         |                    |
| `circular.read`                                  |      A      |    A     |     A     |  A  |    A    |         A          |
| `circular.manage`                                |      A      |    A     |     A     |  D  |    —    |         —          |
| **Work delegation**                             |             |          |           |     |         |                    |
| `work_assignment.read`                           |      A      |    A     |     A     |  D  |    O    |         O          |
| `work_assignment.assign`                         |      A      |    A     |     A     |  D  |    —    |         —          |
| **Reports**                                     |             |          |           |     |         |                    |
| `report.read` (includes export)                 |      A      |    A     |     A     |  D  |    —    |         —          |
| **Recruitment** (Phase 6)                       |             |          |           |     |         |                    |
| `recruitment.read`                              |      A      |    A     |     A     |  D  |    —    |         —          |
| `recruitment.manage`                            |      A      |    A     |     A     |  —  |    —    |         —          |
| `recruitment.approve`                           |      —      |    —     |     A     |  D  |    —    |         —          |
| **Exits**                                       |             |          |           |     |         |                    |
| `exit.read`                                     |      A      |    A     |     A     |  D  |    O    |         O          |
| `exit.request` (own resignation)                |      —      |    O     |     O     |  O  |    O    |         O          |
| `exit.manage` (record, edit, complete)          |      A      |    A     |     A     |  —  |    —    |         —          |
| `exit.clear` (no-dues ticks)                    |      A      |    A     |     A     |  D  |    —    |         —          |
| `exit.approve` ⁴                                |      A      |    —     |     A     |  D  |    —    |         —          |
| **Appraisals**                                  |             |          |           |     |         |                    |
| `appraisal.submit`                              |      —      |    —     |     —     |  O  |    O    |         —          |
| `appraisal.read`                                |      —      |    A     |     A     |  D  |    O    |         —          |
| `appraisal.review`                              |      —      |    —     |     A     |  D  |    —    |         —          |
| **Helpdesk** (Phase 6)                          |             |          |           |     |         |                    |
| `helpdesk.create`                               |      O      |    O     |     O     |  O  |    O    |         O          |
| `helpdesk.manage`                               |      A      |    A     |     A     |  —  |    —    |         —          |
| **Administration**                              |             |          |           |     |         |                    |
| `user.manage` ³ (accounts, activate/deactivate) |      A      |    A     |     A     |  —  |    —    |         —          |
| `role.manage` (change role permissions)         |      A      |    —     |     A     |  —  |    —    |         —          |
| `settings.manage`                               |      A      |    —     |     A     |  —  |    —    |         —          |
| `audit_log.read`                                |      A      |    —     |     A     |  —  |    —    |         —          |

¹ Own: phone, address, emergency contact, blood group, ORCID and Scopus ID. Everything else is HR.
² Faculty and staff → HOD → HR (`LEAVE_MANAGEMENT.md`). An HOD's own leave goes to the Principal.
  The Principal may decide any request at any step; that decision is final.
  When a department has no HOD or Acting HOD, faculty leave starts at HR, and HR
  can decide requests already waiting for the HOD.
³ Only the Principal or a Super Admin can create, change or assign Super Admin, Principal and HOD logins. HR Admin manages the rest.
⁴ Who approves an exit:

- Faculty and staff: their HOD or the Principal.
- An HOD, an HR Admin, or any termination: the Principal.
- The Principal: a Super Admin, who can decide no other exit, or another Principal.

⁵ Own: only classes where the signed-in person is the teacher, in any department.
  They cannot take over or hand over a class. When a class has substitution or
  swap records they can change only its room. Only HODs and admins add subjects and rooms.

### Rules

- The server enforces every permission. The web and mobile apps only hide what a
  user cannot do.
- Own-scope self-service (leave, attendance) needs an account linked
  to an employee record. A Super Admin system account without one has none.
- Granting or removing permissions, and changing a user's role, is audit-logged.
- **Acting HOD:** on the dates of an active delegation, the Acting HOD can see
  and decide their department's leave, on-duty and attendance corrections, as the
  HOD would (`leave.read`, `leave.approve`, `on_duty.read`, `on_duty.approve` and
  `attendance_correction.approve` for their department). Nothing else changes,
  including their role. They cannot decide their own requests; their own leave
  and on-duty skip the HOD step. The powers end after the last day, in India time.
- **Own requests:** nobody reviews work assigned to them, or decides an exam duty
  swap or gives the HOD approval for a class swap they are part of. The Principal
  can decide those; HR Admin can too for work and exam duty, not class swaps.
- **Exam duty swaps:** teaching staff can see the names, codes and departments of
  other active teachers to choose who takes over. An HOD decides swaps inside their
  department; one with another department goes to the Principal or HR Admin.
- **Work given to others:** only the person who gave it, or an admin, can cancel it,
  and only before it is completed. Nobody else can submit work for the person doing it.
- **Email changes:** changing a person's staff email also changes their sign-in email
  and signs them out. HR Admin cannot do this for an HOD, Principal or Super Admin.
- **Circulars:** an HOD corrects or withdraws only circulars sent by themselves or
  staff of their department, never one from the Principal or HR. They can still
  see who has read any circular sent to their department.
- **Job titles:** titles are added and renamed, never deleted. A title in use
  cannot switch between teaching and non-teaching, because leave rules depend on
  it. Principal, Professor, Associate Professor and Assistant Professor keep
  their names and type.
- **Exits:** nobody decides, clears, edits or completes their own exit, or decides
  one they recorded, except that the Principal may decide one they recorded for
  someone else. Only the Principal or a Super Admin completes or archives an HOD,
  Principal or Super Admin login.
- **Sudden exits:** turn off the login first, then finish the dues.
- **Confidential report:** read by the HOD who reviewed that appraisal and by the
  Principal. Super Admin has no screen for it, but could reset such a login's
  password. That is audit-logged and signs the person out.

### Decisions (approved 13 October 2026)

1. **Leave chain:** Faculty → HOD → HR. Non-Teaching Staff leave goes straight to
   HR. An HOD's leave goes to the Principal; the Principal's to Super Admin /
   management.
2. **Timetable** (changed 27 December 2026): faculty add, change and remove their
   own classes; HODs do it for their own department; HR Admin, the Principal and
   Super Admin do it for anyone. Non-Teaching Staff have no timetable access.
   The mobile app covers only a person's own classes. Managing anyone else's
   timetable is done on the web.
3. **Documents:** removed in December 2026; the app no longer stores uploaded files.
4. **Audit logs:** readable by Super Admin and the Principal only.
5. **Workload thresholds:** set by the Principal, following VTU norms.
6. **Super Admin:** an IT system account, not an employee, so it has no
   own-scope self-service.
7. **Principal** (26 December 2026): can do everything a Super Admin or HR Admin
   can, and may decide leave and on-duty before the HOD or HR does. Like everyone
   else, they cannot approve their own leave, on-duty or attendance, change
   their own leave balance, or change the role or status of their own login.
