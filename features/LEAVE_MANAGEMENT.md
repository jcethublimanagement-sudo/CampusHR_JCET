# Feature — Leave Management

## Capabilities

- Leave types
- Leave balances
- Apply leave
- Approve/reject
- Cancel
- Multi-level approval
- Leave calendar
- No file uploads; proofs stay on paper with the HR office
- Leave history

## Decisions (14 October 2026)

- **Leave year:** calendar year; balances renew on 1 January.
- **Approval:** every request goes Faculty → HOD → HR. Non-Teaching Staff → HR.
  An HOD's leave → Principal; the Principal's → Super Admin
  (`product/USER_ROLES.md`).
- **No HOD:** when a department has no active HOD and no Acting HOD, the request
  starts at HR. HR can also decide older requests still waiting for that HOD.
- **Acting HOD:** on their dates they take the HOD step for their department.
  Their own leave skips that step. The history shows the name of the person who
  decided.
- **New year:** the daily job copies this year's policies to next year in December,
  if next year has none. Adding one by hand for next year stops the copy, so HR must
  then add the rest.
- **Standardized Institutional Leave Categories (JCET):**
  - **CL — Casual Leave — 12**
  - **EL — Earned Leave — 10**
  - **SPL / ML — Special Leave / Medical Leave — configurable**
    *(Important: Do not describe ML as Maternity Leave. Maternity Leave has its own type, `MATERNITY`.)*
  - **OOD — On Official Duty — 12**
  - **ODE — Official / Examination Duty — 12**
  - **RH — Restricted Holiday — configurable**
  - **VL — Vacation Leave — configurable**
  - **COMP_OFF — Compensatory Off — only the days HR credits**
  - **MATERNITY, PATERNITY — days not yet decided by JCET**
- **On-Duty & Examination Duty Policy Integration:**
  Accredited duty category mapping managed by the Leave Policy Engine:
  - `UNIVERSITY_VALUATION` → **ODE**
  - `EXTERNAL_EXAMINER` → **ODE**
  - `CONFERENCE_SEMINAR` → **OOD**
  - `FDP_WORKSHOP` → **OOD**
  - `BOS_BOE_MEETING` → **OOD**
  - `OFFICIAL_COLLEGE_DUTY` → **OOD**
  - Internal Exam Duty remains an internal scheduling and invigilation feature.

## Compensatory off, maternity and paternity leave

These three types exist but cannot be used yet. Each needs a leave policy that is
marked **Approved** and active. Keep them unapproved until JCET confirms the rules.
Until then, an application or a credit is refused.

**Compensatory off**

- The policy gives 0 days a year. Staff get days only when HR records a credit under
  balance adjustments, in half days.
- The web form asks which day the person worked and adds it to the reason. The API
  does not check it.
- A credit belongs to one policy year. JCET still has to decide how long it is valid.

**Maternity and paternity**

- The policy must state the number of days. The form suggests calendar days, which
  count Sundays and holidays and do not allow half days.
- The leave may run into the next year. All its days count in the year it starts.
- It never carries forward, and the year-end rollover leaves it out.
- The reason, certificate number, cover note and decision notes are seen only by the
  applicant, HR Admin, Super Admin and that request's approvers. Notifications just say
  "Leave". The substitution list never names the type of any leave.
- CampusHR does not check who is entitled. The approvers do.
- Use the web app. The current mobile form refuses leave across 31 December and
  always asks for a reason.

## Configurable Leave Policy Engine

The centralized Leave Policy Engine is the single source of truth for:
- Leave types & annual entitlements
- Dual workforce applicability (Teaching Faculty vs Non-Teaching Staff)
- Balance calculation, carry forward limits, and lapse rules
- Half-day rules, advance notice rules, maximum consecutive days, and minimum service
- Counting in working days or calendar days
- A note of which leave needs a supporting document (kept with the policy, not enforced)
- Attendance classification (On Leave, Official Duty, Restricted Holiday, Vacation Leave)
- Coverage requirements:
  - **Teaching Faculty**: Interacts with Academic Calendar, Timetable, Class coverage, Smart Substitution, and Faculty Workload (`requiresAcademicCoverage = true`, `affectsTimetable = true`).
  - **Non-Teaching Staff**: Does NOT run faculty timetable logic (no subject matching, no teaching workload scoring, no substitution recommendation). Supports `requiresOperationalCoverage = true`.
- Academic Calendar integration:
  - Evaluates working days excluding Sundays and public holidays, while honoring special working days.
  - Validates Restricted Holiday (RH) requests against the approved institutional RH Master.
  - Validates Vacation Leave (VL) requests within declared vacation windows.
- Balance formula:
  $$\text{Remaining} = \text{Annual Entitlement} + \text{Carried In} + \text{Adjustments} - \text{Approved} - (\text{reservePending} \times \text{Pending})$$
  *(Rejected, cancelled, or withdrawn requests are never deducted).*

- Which policy applies: one for the person's group and department comes first, then
  their group, then their department, then the general one. The version decides only
  between policies of the same kind, so editing the general policy never replaces a
  group's.
- Balances belong to the year the leave starts in. The web form shows that year's
  balance, and approvers see the applicant's.

## Year-end rollover

- HR runs it for the whole college or one department. The Principal and HODs can
  preview it.
- It runs from 1 January, once the year has ended. Before that it can only be previewed.
- It writes the days carried forward and lapsed to the balance ledger. Next year's
  policy sets the limit, or this year's if there is none.
- Nobody is rolled over twice into the same year. A later run leaves out the people
  who already have ledger entries, and the result counts only the rest. If nothing is
  left to do, it is refused.
- The preview shows who is already done and counts only the people and days the next
  run will do. The CSV statement lists everyone.
- It refuses to run while a policy carries days forward but has no maximum, because
  balances read a blank maximum as no limit. Earned Leave starts that way, so HR must
  set its maximum under Leave types first.
- Someone with nothing to carry or lapse gets no ledger entry, so a later run looks at
  them again.

## Permissions & RBAC

- `leave_policy.read`: Super Admin (all), HR Admin (all), Principal (all), HOD (department), Faculty (own), Non-Teaching Staff (own).
- `leave_policy.manage`: Super Admin (all), HR Admin (all).
- Nobody can adjust their own leave balance, for any leave type. Adjustments are audit-logged.

## Validation

- Prevent invalid date ranges and reversed dates.
- Enforce advance notice periods (`minimumNoticeDays`), counted in working days. Vacation days count too; weekly offs and holidays do not.
- Enforce maximum consecutive days per policy (`maximumConsecutiveDays`).
- Enforce minimum service where a policy sets it (`minimumServiceDays`), counted to the first day of leave.
- Refuse leave across 31 December, except maternity and paternity.
- Medical certificates and other proofs are not uploaded or checked by CampusHR; the HR office checks the paper.
- Prevent negative leave balance for quota-based policies.
- Enforce dual workforce separation: timetable clash detection for Teaching, operational continuity routing for Non-Teaching.
