import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Access } from '../auth/auth.service.js';
import { hasHodReviewer, type HodReviewer } from '../departments/acting-hod.js';
import type { RoleName } from '../auth/permissions.js';
import type { Notifier } from '../notifications/notifications.service.js';
import type {
  AcademicCalendarService,
  CalendarContext,
} from '../academic-calendar/academic-calendar.service.js';
import { coverDuring, type LostClass } from '../substitution/lost-cover.js';
import { lostCoverAlert } from '../substitution/substitution.service.js';
import { toEntryDto } from '../timetable/timetable.service.js';
import { toPolicySnapshot } from './leave-policy.repository.js';
import {
  policyNotApproved,
  type LeavePolicyService,
} from './leave-policy.service.js';
import { createLeaveRollover } from './leave-rollover.js';
import {
  APPROVER_CHAIN,
  applicationDay,
  countCalendarDays,
  countLeaveDays,
  daysByYear,
  hidePrivateDetails,
  isParentalLeave,
  needsApprovedPolicy,
  yearBalance,
} from './leave.rules.js';
import {
  assertNoOtherRecord,
  assertSemesterLimit,
  SEMESTER_LIMIT,
} from './semester-limit.js';
import { isWriteConflict } from '../../common/write-conflict.js';
import type { LeaveRepository, RequestRecord } from './leave.repository.js';
import type {
  BalanceQuery,
  LeaveApplyInput,
  LeaveListQuery,
  LeaveTypeInput,
  LeaveTypeUpdate,
} from './leave.schema.js';

const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);
const forbidden = (message: string) => new HttpError(403, 'FORBIDDEN', message);
const notFound = () =>
  new HttpError(404, 'NOT_FOUND', 'Leave request not found.');
const changed = () =>
  new HttpError(
    409,
    'ALREADY_DECIDED',
    'This request has just been decided or cancelled. Refresh to see it.',
  );

const DAY_MS = 24 * 60 * 60 * 1000;
/** No policy asks for more notice than this (leave.schema.ts allows 60). */
const NOTICE_WINDOW_DAYS = 366;

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const formatDays = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;

/**
 * `viewer` is whoever will read the result; see hidePrivateDetails.
 * `canDecide` tells the apps whether this request waits for the viewer.
 */
export function toRequestDto(
  record: RequestRecord,
  viewer: Pick<Access, 'employeeId' | 'role' | 'actingHod'>,
  canDecide = false,
) {
  const request = hidePrivateDetails(record, viewer);
  const req = request as Record<string, unknown>;
  const emp = request.employee as Record<string, unknown>;
  const designation = emp.designation as { category?: string } | undefined;
  const employeeCategory = designation?.category ?? 'TEACHING';

  return {
    id: request.id,
    employee: {
      id: request.employee.id,
      employeeCode: request.employee.employeeCode,
      name: `${request.employee.firstName} ${request.employee.lastName}`,
    },
    employeeCategory,
    department: request.department,
    leaveType: request.leaveType,
    policyId: (req.policyId as string | null) ?? null,
    policyVersion: (req.policyVersion as number | null) ?? null,
    policySnapshot:
      (req.policySnapshot as Record<string, unknown> | null) ?? null,
    startDate: isoDate(request.startDate),
    endDate: isoDate(request.endDate),
    halfDay: request.halfDay,
    days: request.days,
    reason: request.reason,
    status: request.status,
    approverRoles: request.approverRoles,
    pendingRole: request.pendingRole,
    dutyType: (req.dutyType as string | null) ?? null,
    organisation: (req.organisation as string | null) ?? null,
    location: (req.location as string | null) ?? null,
    referenceNumber: (req.referenceNumber as string | null) ?? null,
    attachmentName: (req.attachmentName as string | null) ?? null,
    attachmentUrl: (req.attachmentUrl as string | null) ?? null,
    restrictedHolidayId: (req.restrictedHolidayId as string | null) ?? null,
    vacationPeriodId: (req.vacationPeriodId as string | null) ?? null,
    coverageRequired:
      (req.coverageRequired as boolean | undefined) ??
      employeeCategory === 'TEACHING',
    operationalCoverageRole:
      (req.operationalCoverageRole as string | null) ?? null,
    operationalCoverageNote:
      (req.operationalCoverageNote as string | null) ?? null,
    affectsTimetable: employeeCategory === 'TEACHING',
    decisions: request.decisions.map((decision) => ({
      step: decision.step,
      role: decision.role,
      approved: decision.approved,
      note: decision.note,
      decidedAt: decision.decidedAt,
      decidedBy: decision.decider.employee
        ? `${decision.decider.employee.firstName} ${decision.decider.employee.lastName}`
        : decision.decider.email,
    })),
    createdAt: request.createdAt,
    canDecide,
  };
}

/** Requests with at least one day in `month` (YYYY-MM). */
function overlapsMonth(month: string): Prisma.LeaveRequestWhereInput {
  const first = toDate(`${month}-01`);
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  );
  return { startDate: { lte: last }, endDate: { gte: first } };
}

/** Requests the user may read at their `leave.read` scope; null for none. */
function readScope(access: Access): Prisma.LeaveRequestWhereInput | null {
  const own = access.employeeId ? [{ employeeId: access.employeeId }] : [];
  switch (access.scope) {
    case 'all':
      return {};
    case 'department':
      return access.departmentId === null && own.length === 0
        ? null
        : {
            OR: [
              ...(access.departmentId === null
                ? []
                : [{ departmentId: access.departmentId }]),
              ...own,
            ],
          };
    case 'own':
      return own[0] ?? null;
  }
}

const categoryOf = (employee: object) =>
  (employee as { designation?: { category?: string } }).designation?.category ??
  'TEACHING';

/**
 * The step `access` may decide now, or null. `final` ends the request when
 * approved: the Principal's word is final, and HR Admin standing in for a
 * missing HOD is also the last approver.
 */
function stepFor(
  access: Access,
  role: string | undefined,
  request: Pick<
    RequestRecord,
    'status' | 'employeeId' | 'departmentId' | 'pendingRole'
  >,
  reviewers: HodReviewer[],
  /** HODs of the caller's department: nobody in it decides their leave. */
  heads: string[],
): { role: string; final: boolean } | null {
  const { pendingRole, departmentId, employeeId } = request;
  if (
    request.status !== 'PENDING' ||
    !pendingRole ||
    !role ||
    employeeId === access.employeeId
  )
    return null;
  if (
    pendingRole === 'HOD'
      ? (role === 'HOD' || access.actingHod) &&
        departmentId === access.departmentId &&
        !heads.includes(employeeId)
      : pendingRole === role
  )
    return { role: pendingRole, final: false };
  if (role === 'Principal') return { role, final: true };
  if (
    role === 'HR Admin' &&
    pendingRole === 'HOD' &&
    !hasHodReviewer(reviewers, departmentId, employeeId)
  )
    return { role, final: true };
  return null;
}

/** Requests at the HOD step that nobody in the department can take. */
function withoutHodWhere(
  reviewers: HodReviewer[],
): Prisma.LeaveRequestWhereInput {
  return {
    pendingRole: 'HOD',
    OR: [
      { departmentId: { notIn: reviewers.map((r) => r.departmentId) } },
      // The only reviewer cannot decide their own request.
      ...reviewers
        .filter((r) => !hasHodReviewer(reviewers, r.departmentId, r.employeeId))
        .map(({ departmentId, employeeId }) => ({ departmentId, employeeId })),
    ],
  };
}

type RequestDto = ReturnType<typeof toRequestDto>;

/** For notifications, which may show on a locked phone. */
const summary = (request: RequestDto) =>
  `${isParentalLeave(request.leaveType.code) ? 'Leave' : request.leaveType.name} · ${request.startDate === request.endDate ? request.startDate : `${request.startDate} to ${request.endDate}`} · ${formatDays(request.days)}`;

export function createLeaveService(
  repo: LeaveRepository,
  notifier?: Notifier,
  calendarService?: AcademicCalendarService,
  policyService?: LeavePolicyService,
) {
  /** Tells whoever acts next that a request waits for them. */
  const notifyApprovers = (request: RequestDto) =>
    request.pendingRole && notifier
      ? notifier.notifyRole(
          request.pendingRole,
          request.department.id,
          {
            kind: 'leave.waiting',
            title: `Leave request from ${request.employee.name}`,
            body: summary(request),
            link: `/leave?tab=requests&request=${request.id}`,
          },
          request.employee.id,
        )
      : Promise.resolve();

  async function roleOf(userId: string) {
    return (await repo.user(userId))?.role.name;
  }

  /** For `stepFor`; only someone who takes the HOD step needs them. */
  async function headsNear(
    access: Access,
    role: string | undefined,
  ): Promise<string[]> {
    return (role === 'HOD' || access.actingHod) && access.departmentId !== null
      ? repo.headIds(access.departmentId)
      : [];
  }

  /** The requests as `access` sees them. */
  async function toDtos(access: Access, rows: RequestRecord[]) {
    const role = access.role ?? (await roleOf(access.userId));
    const reviewers =
      role === 'HR Admin' && rows.some((r) => r.pendingRole === 'HOD')
        ? await repo.hodReviewers()
        : [];
    const heads = rows.some((r) => r.pendingRole === 'HOD')
      ? await headsNear(access, role)
      : [];
    return rows.map((row) =>
      toRequestDto(
        row,
        access,
        stepFor(access, role, row, reviewers, heads) !== null,
      ),
    );
  }

  /** Pending requests the user decides next (never their own). */
  async function awaitingWhere(
    access: Access,
  ): Promise<Prisma.LeaveRequestWhereInput> {
    const role = (await roleOf(access.userId)) ?? '-';
    return {
      status: 'PENDING',
      OR: [
        ...(role === 'HOD' ? [] : [{ pendingRole: role }]),
        ...(role === 'HOD' || access.actingHod
          ? [
              {
                pendingRole: 'HOD',
                departmentId: access.departmentId ?? -1,
                employeeId: { notIn: await headsNear(access, role) },
              },
            ]
          : []),
        ...(role === 'HR Admin'
          ? [withoutHodWhere(await repo.hodReviewers())]
          : []),
        // Made before the applicant became HOD; nobody else may take the step.
        ...(role === 'Principal'
          ? [
              {
                pendingRole: 'HOD',
                employeeId: { in: await repo.headIds() },
              },
            ]
          : []),
      ],
      ...(access.employeeId ? { NOT: { employeeId: access.employeeId } } : {}),
    };
  }

  /** Working days in the range by the college calendar; 0.5 for a half day. */
  async function workingDays(
    start: Date,
    end: Date,
    halfDay: boolean,
    context: CalendarContext,
  ) {
    if (!calendarService) return countLeaveDays(start, end, halfDay);
    if (halfDay) {
      return (await calendarService.isWorkingDay(start, context)) ? 0.5 : 0;
    }
    return calendarService.getWorkingDaysBetween(start, end, context);
  }

  /**
   * Days of notice between now and `start`. Weekly offs and holidays do not
   * count, so Monday's leave cannot be applied for on Sunday. Vacation days do:
   * teachers can still apply for later leave during a vacation.
   */
  async function noticeDays(start: Date, context: CalendarContext) {
    const from = applicationDay();
    const until = new Date(
      Math.min(
        start.getTime() - DAY_MS,
        from.getTime() + NOTICE_WINDOW_DAYS * DAY_MS,
      ),
    );
    if (until < from) return 0;
    if (!calendarService) return countLeaveDays(from, until, false);
    const { days, outside } = await calendarService.countVacationDays(
      from,
      until,
      context,
    );
    return days + outside.length;
  }

  /** Vacation Leave days; refused outside the vacations HR declared. */
  async function vacationDays(
    start: Date,
    end: Date,
    halfDay: boolean,
    context: CalendarContext,
  ) {
    if (!calendarService) return countLeaveDays(start, end, halfDay);
    const { days, outside } = await calendarService.countVacationDays(
      start,
      end,
      context,
    );
    if (outside.length > 0) {
      throw invalid(
        `Vacation Leave can be taken only inside a vacation that HR has declared. ${outside[0]} is not in one.`,
      );
    }
    return halfDay ? days / 2 : days;
  }

  /** The active restricted holiday on `date` that this person may take. */
  async function restrictedHolidayOn(
    date: Date,
    calendar: AcademicCalendarService,
    { employeeType }: CalendarContext,
  ) {
    const holiday = (
      await calendar.getRestrictedHolidays(date, date, { employeeType })
    ).find(({ active }) => active);
    if (!holiday) {
      throw invalid(
        `${isoDate(date)} is not a restricted holiday. Choose one from HR's list.`,
      );
    }
    return holiday;
  }

  async function assertTypeFree(
    input: { code?: string; name?: string },
    exceptId?: number,
  ) {
    const clash = await repo.findTypeConflict(input.code, input.name, exceptId);
    if (clash) {
      throw new HttpError(
        409,
        'ALREADY_EXISTS',
        clash.code === input.code
          ? `Leave type ${clash.code} already exists.`
          : `A leave type named ${clash.name} already exists.`,
      );
    }
  }

  /** Checks a request against the rules and counts its days. */
  async function checkRequest(access: Access, input: LeaveApplyInput) {
    const user = await repo.user(access.userId);
    const employee = user?.employee;
    if (!employee || employee.status !== 'ACTIVE') {
      throw forbidden('Your login is not linked to an active employee.');
    }
    const category = categoryOf(employee);
    const roleChain = APPROVER_CHAIN[user.role.name as RoleName];
    if (!roleChain) throw forbidden('Your role does not apply for leave.');
    // Whoever the department records as HOD needs no "HOD" login for this.
    const usualChain =
      roleChain[0] === 'HOD' &&
      (await repo.headIds(employee.departmentId)).includes(employee.id)
        ? APPROVER_CHAIN.HOD!
        : roleChain;
    // Without an HOD, or when the applicant is standing in for them, the next
    // approver starts.
    const skipsHod =
      usualChain[0] === 'HOD' &&
      (access.actingHod ||
        !hasHodReviewer(
          await repo.hodReviewers(employee.departmentId),
          employee.departmentId,
          employee.id,
        ));
    const chain = skipsHod ? usualChain.slice(1) : usualChain;
    const type = await repo.findType(input.leaveTypeId);
    if (!type?.active) throw invalid('Choose a leave type in use.');
    if (input.halfDay && !type.allowHalfDay) {
      throw invalid(`${type.name} cannot be taken as a half day.`);
    }
    // Non-teaching staff use compensatory off instead of OOD and ODE.
    if (category === 'NON_TEACHING' && type.code in SEMESTER_LIMIT) {
      throw invalid(`${type.name} is for teaching staff only.`);
    }
    const start = toDate(input.startDate);
    const end = toDate(input.endDate);
    const context = {
      departmentId: employee.departmentId,
      employeeType: category,
    };
    const year = start.getUTCFullYear();
    const parental = isParentalLeave(type.code);
    if (end.getUTCFullYear() > (parental ? year + 1 : year)) {
      throw invalid(
        parental
          ? 'This leave can continue into the next year only.'
          : 'Leave across 31 December: apply separately for each year.',
      );
    }

    const policy = (
      await policyService?.getApplicablePolicies(
        access,
        employee.id,
        String(year),
        start,
      )
    )?.find((p) => p.code === type.code);
    if (
      policyService &&
      needsApprovedPolicy(type.code) &&
      policy?.approvalStatus !== 'APPROVED'
    ) {
      throw policyNotApproved(
        `${type.name} cannot be used on ${isoDate(start)}: no approved policy covers that date. Ask HR.`,
      );
    }

    // The policy decides whether Sundays and holidays count.
    const inCalendarDays = policy?.entitlementUnit === 'CALENDAR_DAYS';
    if (inCalendarDays && input.halfDay) {
      throw invalid(
        `${type.name} counts calendar days, so it cannot be taken as a half day.`,
      );
    }
    if (type.code === 'RH' && input.startDate !== input.endDate) {
      throw invalid('Apply for one restricted holiday at a time.');
    }
    const restrictedHoliday =
      type.code === 'RH' && calendarService
        ? await restrictedHolidayOn(start, calendarService, context)
        : null;
    const counted = await (type.code === 'VL' ? vacationDays : workingDays)(
      start,
      end,
      input.halfDay !== null,
      context,
    );
    const days = inCalendarDays ? countCalendarDays(start, end) : counted;
    if (days === 0)
      throw invalid('Those dates are all Sundays or non-working days.');

    let coverageRequired = input.coverageRequired ?? category === 'TEACHING';
    if (policyService) {
      if (policy) {
        if (
          start < policy.effectiveFrom ||
          // Maternity and paternity leave only has to start in the window.
          (!parental && policy.effectiveTo && end > policy.effectiveTo)
        ) {
          throw invalid(
            `Leave application dates fall outside the active policy window for ${policy.name} (${isoDate(policy.effectiveFrom)} to ${policy.effectiveTo ? isoDate(policy.effectiveTo) : 'open'}).`,
          );
        }

        if (!policy.active) {
          throw invalid(`${policy.name} is currently inactive for your role.`);
        }
        if (input.halfDay && !policy.halfDayAllowed) {
          throw invalid(`${policy.name} cannot be taken as a half day.`);
        }
        if (policy.minimumServiceDays) {
          const served = countCalendarDays(employee.joiningDate, start) - 1;
          if (served < policy.minimumServiceDays) {
            throw invalid(
              `${policy.name} needs at least ${policy.minimumServiceDays} days of service before the first day of leave.`,
            );
          }
        }
        if (
          policy.minimumNoticeDays > 0 &&
          (await noticeDays(start, context)) < policy.minimumNoticeDays
        ) {
          throw invalid(
            `Apply for ${policy.name} at least ${policy.minimumNoticeDays} working ${policy.minimumNoticeDays === 1 ? 'day' : 'days'} before, by 5 pm.`,
          );
        }
        if (
          policy.maximumConsecutiveDays !== null &&
          days > policy.maximumConsecutiveDays
        ) {
          throw invalid(
            `${policy.name} allows at most ${policy.maximumConsecutiveDays} consecutive days.`,
          );
        }
        if (category === 'TEACHING') {
          coverageRequired = policy.requiresAcademicCoverage;
        } else {
          coverageRequired = policy.requiresOperationalCoverage;
        }
      } else {
        const allYearPolicies = await policyService.getApplicablePolicies(
          access,
          employee.id,
          String(year),
        );
        if (allYearPolicies.some((p) => p.code === type.code)) {
          throw invalid(
            `No active policy covers the requested date ${isoDate(start)} for ${type.name}.`,
          );
        }
      }
    }
    return {
      user,
      employee,
      category,
      chain,
      type,
      start,
      end,
      year,
      policy,
      days,
      coverageRequired,
      restrictedHoliday,
    };
  }

  return {
    types() {
      return repo.types();
    },

    async createType(access: Access, input: LeaveTypeInput, ip?: string) {
      await assertTypeFree(input);
      return repo.saveType(null, input, {
        actorUserId: access.userId,
        action: 'leave_type.create',
        ip,
      });
    },

    async updateType(
      access: Access,
      id: number,
      input: LeaveTypeUpdate,
      ip?: string,
    ) {
      if (!(await repo.findType(id))) {
        throw new HttpError(404, 'NOT_FOUND', 'Leave type not found.');
      }
      await assertTypeFree(input, id);
      return repo.saveType({ id }, input, {
        actorUserId: access.userId,
        action: 'leave_type.update',
        ip,
      });
    },

    /** Days a request would take, or the reason it would be refused. */
    async preview(access: Access, input: LeaveApplyInput) {
      const { days } = await checkRequest(access, input);
      return { days };
    },

    /** Restricted holidays and vacations the applicant can still take. */
    async calendarOptions(access: Access) {
      const employee = (await repo.user(access.userId))?.employee;
      if (!employee || !calendarService) {
        return { restrictedHolidays: [], vacations: [] };
      }
      const today = campusDay();
      const until = toDate(`${today.getUTCFullYear() + 1}-12-31`);
      const context = {
        departmentId: employee.departmentId,
        employeeType: categoryOf(employee),
      };
      const [holidays, vacations] = await Promise.all([
        calendarService.getRestrictedHolidays(today, until, context),
        calendarService.getVacationPeriods(today, until, context),
      ]);
      return {
        restrictedHolidays: holidays
          .filter(({ active }) => active)
          .map(({ id, name, date }) => ({ id, name, date: isoDate(date) })),
        vacations,
      };
    },

    async apply(access: Access, input: LeaveApplyInput, ip?: string) {
      const {
        user,
        employee,
        category,
        chain,
        type,
        start,
        end,
        year,
        policy,
        days,
        coverageRequired,
        restrictedHoliday,
      } = await checkRequest(access, input);

      // Read the entitlement before opening the transaction. Recount requests
      // inside it so concurrent submissions are checked against current usage.
      const policyBalance =
        policyService && policy
          ? await policyService.calculateEmployeeBalance(
              access,
              employee.id,
              type.code,
              String(year),
              policy,
            )
          : null;

      try {
        const created = await repo.submit(
          {
            employeeId: employee.id,
            departmentId: employee.departmentId,
            leaveTypeId: type.id,
            policyId: policy?.id ?? null,
            policyVersion: policy?.version ?? null,
            policySnapshot: policy ? toPolicySnapshot(policy) : null,
            startDate: start,
            endDate: end,
            halfDay: input.halfDay,
            days,
            reason: input.reason,
            approverRoles: chain,
            pendingRole: chain[0]!,
            dutyType: input.dutyType,
            organisation: input.organisation,
            location: input.location,
            referenceNumber: input.referenceNumber,
            restrictedHolidayId:
              restrictedHoliday?.id ?? input.restrictedHolidayId,
            vacationPeriodId: input.vacationPeriodId,
            coverageRequired,
            operationalCoverageRole:
              category === 'NON_TEACHING' && coverageRequired
                ? (input.operationalCoverageRole ?? user.role.name ?? 'Staff')
                : null,
            operationalCoverageNote:
              category === 'NON_TEACHING' && coverageRequired
                ? (input.operationalCoverageNote ?? null)
                : null,
          } as Parameters<typeof repo.submit>[0],
          async (taken, tx) => {
            const overlap = taken.find(
              (other) => other.startDate <= end && start <= other.endDate,
            );
            if (overlap) {
              throw new HttpError(
                409,
                'OVERLAP',
                `You already have leave from ${isoDate(overlap.startDate)} to ${isoDate(overlap.endDate)}.`,
              );
            }
            await assertNoOtherRecord(
              tx,
              employee.id,
              'onDuty',
              { start, end },
              'You already have',
            );
            await assertSemesterLimit(
              tx,
              employee.id,
              { code: type.code },
              { start, end, days },
            );
            let remaining: number | null;
            if (policy && policyBalance) {
              const totals =
                policy.leaveTypeId === null
                  ? null
                  : daysByYear(taken, policy.leaveTypeId);
              const used = totals?.approved.get(year) ?? 0;
              const pending = policy.reservePendingBalance
                ? (totals?.pending.get(year) ?? 0)
                : 0;
              remaining =
                policyBalance.entitled === null
                  ? null
                  : policyBalance.entitled - used - pending;
            } else {
              remaining = yearBalance(
                type,
                daysByYear(taken, type.id),
                year,
                employee.joiningDate.getUTCFullYear(),
              ).remaining;
            }

            if (remaining !== null && days > remaining) {
              throw new HttpError(
                400,
                'INSUFFICIENT_BALANCE',
                `Only ${formatDays(remaining)} of ${type.name} left in ${year}; this request needs ${formatDays(days)}.`,
              );
            }
          },
          { actorUserId: access.userId, action: 'leave.apply', ip },
        );
        const [dto] = await toDtos(access, [created]);
        await notifyApprovers(dto!);
        return dto!;
      } catch (error) {
        if (isWriteConflict(error)) {
          throw new HttpError(
            409,
            'LEAVE_CHANGED',
            'Another of your requests was saved at the same time. Try again.',
          );
        }
        throw error;
      }
    },

    async list(access: Access, query: LeaveListQuery) {
      const scope = readScope(access);
      if (!scope && !query.awaitingMe) return [];
      const rows = await repo.list({
        AND: [
          query.awaitingMe ? await awaitingWhere(access) : scope!,
          query.status ? { status: query.status } : {},
          query.employeeId ? { employeeId: query.employeeId } : {},
          query.year
            ? {
                startDate: {
                  gte: toDate(`${query.year}-01-01`),
                  lte: toDate(`${query.year}-12-31`),
                },
              }
            : {},
          query.month ? overlapsMonth(query.month) : {},
        ],
      });
      return toDtos(access, rows);
    },

    async get(access: Access, id: string) {
      const request = await repo.find(id);
      const scope = readScope(access);
      const visible =
        request &&
        (scope
          ? (await repo.list({ AND: [scope, { id }] })).length > 0
          : false);
      if (!request || !visible) throw notFound();
      return (await toDtos(access, [request]))[0]!;
    },

    /**
     * The applicant's weekly classes, for anyone who may read the request. An
     * Acting HOD reads department leave but not the department timetable.
     */
    async applicantClasses(access: Access, id: string) {
      const request = await this.get(access, id);
      const employeeId = request.employee.id;
      const classes = await repo.classesOf(
        employeeId,
        access.scope === 'department' && employeeId !== access.employeeId
          ? (access.departmentId ?? undefined)
          : undefined,
      );
      return classes.map(toEntryDto);
    },

    /** Approves or rejects the step waiting for the caller. */
    async decide(
      access: Access,
      id: string,
      approved: boolean,
      note: string | undefined,
      ip?: string,
    ) {
      const request = await repo.find(id);
      if (!request) throw notFound();
      if (request.employeeId === access.employeeId) {
        throw forbidden('You cannot decide your own leave.');
      }
      if (request.status !== 'PENDING') throw changed();
      const role = await roleOf(access.userId);
      const heads = await headsNear(access, role);
      const turn = stepFor(
        access,
        role,
        request,
        role === 'HR Admin'
          ? await repo.hodReviewers(request.departmentId)
          : [],
        heads,
      );
      if (!turn) {
        if (
          request.pendingRole === 'HOD' &&
          heads.includes(request.employeeId)
        ) {
          throw forbidden('The Principal decides an HOD’s leave.');
        }
        throw forbidden(
          `This request is waiting for the ${request.pendingRole}${request.pendingRole === 'HOD' ? ` of ${request.department.code}` : ''}.`,
        );
      }
      const step = request.decisions.length;
      const next =
        approved && !turn.final
          ? (request.approverRoles[step + 1] ?? null)
          : null;
      let lostClasses: LostClass[] = [];
      const after = await repo.advance(
        request,
        {
          status: !approved ? 'REJECTED' : next ? 'PENDING' : 'APPROVED',
          pendingRole: next,
          decision: {
            step,
            role: turn.role,
            deciderUserId: access.userId,
            approved,
            note: note || null,
          },
        },
        {
          actorUserId: access.userId,
          action: approved ? 'leave.approve' : 'leave.reject',
          ip,
        },
        approved
          ? async (tx) => {
              await assertNoOtherRecord(
                tx,
                request.employeeId,
                'onDuty',
                { start: request.startDate, end: request.endDate },
                'This person also has',
              );
              if (!next) lostClasses = await coverDuring(tx, request);
            }
          : undefined,
      );
      if (!after) throw changed();
      const dto = (await toDtos(access, [after]))[0]!;
      const link = `/leave?tab=mine&request=${dto.id}`;
      if (notifier) {
        await notifier.notifyEmployee(dto.employee.id, {
          kind: `leave.${dto.status === 'PENDING' ? 'progress' : dto.status.toLowerCase()}`,
          title:
            dto.status === 'APPROVED'
              ? 'Leave approved'
              : dto.status === 'REJECTED'
                ? 'Leave rejected'
                : `Leave approved by the ${turn.role}`,
          body:
            dto.status === 'REJECTED'
              ? isParentalLeave(dto.leaveType.code)
                ? summary(dto)
                : `${summary(dto)}. ${note ?? ''}`.trim()
              : dto.status === 'PENDING'
                ? `${summary(dto)}. Now with the ${dto.pendingRole}.`
                : summary(dto),
          link,
        });
      }
      // Classes this person was covering need someone else.
      for (const departmentId of new Set(
        lostClasses.map(({ entry }) => entry.departmentId),
      )) {
        await notifier?.notifyRole(
          'HOD',
          departmentId,
          lostCoverAlert(
            dto.employee.name,
            lostClasses.filter(
              ({ entry }) => entry.departmentId === departmentId,
            ),
          ),
        );
      }
      await notifyApprovers(dto);
      return dto;
    },

    async cancel(access: Access, id: string, ip?: string) {
      const request = await repo.find(id);
      if (!request || request.employeeId !== access.employeeId) {
        throw notFound();
      }
      if (request.status !== 'PENDING') {
        throw new HttpError(
          409,
          'NOT_PENDING',
          'Only a request still waiting for approval can be cancelled.',
        );
      }
      const after = await repo.advance(
        request,
        { status: 'CANCELLED', pendingRole: null },
        { actorUserId: access.userId, action: 'leave.cancel', ip },
      );
      if (!after) throw changed();
      return toRequestDto(after, access);
    },

    /** Each leave type's balance for one employee and year. */
    async balances(access: Access, query: BalanceQuery) {
      const employeeId = query.employeeId ?? access.employeeId;
      if (!employeeId) throw invalid('Choose an employee.');
      const employee = await repo.employee(employeeId);
      const visible =
        employee &&
        (access.scope === 'all' ||
          employee.id === access.employeeId ||
          (access.scope === 'department' &&
            employee.departmentId === access.departmentId));
      if (!visible)
        throw new HttpError(404, 'NOT_FOUND', 'Employee not found.');
      const year = query.year ?? campusDay().getUTCFullYear();

      if (policyService) {
        const computedBalances = await policyService.calculateAllBalances(
          access,
          employee.id,
          String(year),
        );
        const types = await repo.types();
        return computedBalances.map((cb) => {
          const type = types.find((t) => t.code === cb.leaveCode) ?? {
            id: 0,
            code: cb.leaveCode,
            name: cb.leaveName,
            active: true,
          };
          return {
            leaveType: { id: type.id, code: cb.leaveCode, name: cb.leaveName },
            active: true,
            year,
            entitlementUnit: cb.entitlementUnit,
            entitled: cb.entitled,
            carriedIn: cb.carriedIn,
            used: cb.used,
            pending: cb.pending,
            remaining: cb.remaining,
            adjustments: cb.adjustments,
            allowHalfDay: cb.allowHalfDay,
            attachmentRequired: cb.attachmentRequired,
            requiresAcademicCoverage: cb.requiresAcademicCoverage,
            requiresOperationalCoverage: cb.requiresOperationalCoverage,
            attendanceStatus: cb.attendanceStatus,
            employeeCategory: cb.employeeCategory,
            policyId: cb.policyId,
            isPolicyBased: cb.isPolicyBased,
          };
        });
      }

      const taken = await repo.taken(employee.id);
      const firstYear = employee.joiningDate.getUTCFullYear();
      return (await repo.types())
        .map((type) => ({
          leaveType: { id: type.id, code: type.code, name: type.name },
          active: type.active,
          year,
          ...yearBalance(type, daysByYear(taken, type.id), year, firstYear),
        }))
        .filter((row) => row.active || row.used > 0 || row.pending > 0);
    },

    ...createLeaveRollover(repo, notifier, policyService),
  };
}

export type LeaveService = ReturnType<typeof createLeaveService>;
