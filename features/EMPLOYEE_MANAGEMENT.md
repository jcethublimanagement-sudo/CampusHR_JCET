# Feature — Employee Management

## Capabilities

- Create employee
- Update employee
- View employee profile
- Archive/deactivate employee
- Assign department
- Assign designation
- Store qualifications
- Store experience
- Private personal details (no Aadhaar or PAN)
- Service history
- Probation, contract and retirement reminders
- Exit, from resignation to letters
- AISHE teacher worksheet
- Employee ID generation
- Search and filters

## Employee Profile Sections

- Personal
- Employment
- Academic
- Documents
- Attendance
- Leave
- Workload
- Research

## Personal details

Gender, date of birth, category, community, disability, teaching background,
AICTE and VTU numbers, address, emergency contact, blood group, ORCID and Scopus.

- HR Admin and Super Admin can read and change all of them. Opening someone
  else's details is recorded.
- Everyone can read their own, and can change their address, emergency contact,
  blood group, ORCID and Scopus ID. Faculty and non-teaching staff open theirs
  from **My Record** in the menu.
- The HOD and the Principal cannot see other people's.
- HR can fill in many people at once from a CSV file, up to 300 rows. A check runs
  first and saves nothing.
- HR can still fill in the details of someone who has left, for the AISHE worksheet.

Aadhaar and PAN are never stored. HR copies the PAN from the paper file when
filling in AISHE.

## Service history

Each change of department, designation or employment type adds a dated entry, with
an optional office order number. HR can also correct the latest entry, or add an
earlier post that was found late. For staff who were already in CampusHR, history
starts on the day this feature is deployed.

HR can correct the leaving date of an archived person, for example when they were
archived long after they left. A leaving date set by a completed exit cannot be
changed, because it is in their letters.

## Reminders

Once a day, HR Admins get an in-app notice, once for each date:

- probation ends within 30 days;
- contract ends within 60 days;
- retirement is within 180 days;
- an approved exit is past its last working day and the person is still active.

HR enters the dates. Completing the onboarding of someone on probation fills in
the probation date. Existing staff have no dates until HR adds them.

## Exit

1. The person resigns, or HR records the exit (resignation, retirement, contract
   end, termination or death).
2. The approver decides. For ordinary staff it is their HOD or the Principal. For
   an HOD, an HR Admin or any termination it is the Principal. For the Principal it
   is a Super Admin.
3. The six no-dues sections are ticked: department, library, laboratory, IT,
   accounts and HR office. No amounts are recorded.
4. The handover list shows classes, later exam duties, open work and the HOD post.
   It warns but does not stop the exit.
5. From the last working day, HR completes the exit. The person is archived, their
   login is turned off, and the relieving and experience letters can be printed.
   No relieving letter is made after a death.

Rules:

- Nobody approves, edits, clears or completes their own exit, or approves one they
  recorded.
- Changing the dates of an approved exit sends it back for approval, and the person
  is told. They are also told if HR withdraws an exit HR recorded. Nothing is sent
  after a death.
- The login stays on until HR completes the exit. If someone must stop using CampusHR
  at once, turn off the login first, then finish the exit.
- **Delete account** answers a deletion request (helpdesk ticket or email). First
  check the request came from that person, and record their exit. Then open their
  archived record and choose Delete account. It cannot be undone. The audit log and
  backups still hold older copies.
- **Archive** is only for a record added by mistake. It is refused while an exit is
  open, and nobody can archive themselves.
- Only a Super Admin can archive, or complete the exit of, someone with an HOD,
  Principal or Super Admin login.

## AISHE worksheet

HR Admin and Super Admin open it from **Accreditation → AISHE**. It lists each
teacher on the chosen date with what is missing, and downloads as CSV. For someone
who has left, a missing mobile number or highest qualification is added in the file,
because their main record can no longer be edited. Check the
column names and option wording on the live AISHE portal before using it.
