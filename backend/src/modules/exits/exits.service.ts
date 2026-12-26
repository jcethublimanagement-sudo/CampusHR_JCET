import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import type { Access } from '../auth/auth.service.js';
import { employeeScope } from '../employees/employee.service.js';
import { show } from '../employees/service-history.js';
import type { NewNotification } from '../notifications/notifications.repository.js';
import type { Notifier } from '../notifications/notifications.service.js';
import { hasFullAccess } from '../auth/permissions.js';
import { PROTECTED_ROLES, SUPER_ADMIN } from '../users/users.service.js';
import { exitLetters } from './exits.letters.js';
import {
  exitNotFound,
  type ExitListRecord,
  type ExitRecord,
  type ExitRepository,
  type NewLeaver,
} from './exits.repository.js';
import {
  effectiveApprover,
  isOwnExit,
  mayDecide,
  maySeeReason,
  noticeOf,
  requiredApprover,
  type ExitFacts,
} from './exits.rules.js';
import {
  EXIT_SECTIONS,
  type ExitClearanceInput,
  type ExitDecisionInput,
  type ExitListQuery,
  type ExitRecordInput,
  type ExitResignInput,
  type ExitSection,
  type ExitUpdateInput,
} from './exits.schema.js';

/** The viewer's access for each kind of action; null when they have none. */
export type ExitGrants = Record<
  'request' | 'manage' | 'clear' | 'approve',
  Access | null
>;

const forbidden = (message: string) => new HttpError(403, 'FORBIDDEN', message);
const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);
const conflict = (message: string) => new HttpError(409, 'CONFLICT', message);
const exitChanged = () =>
  new HttpError(
    409,
    'EXIT_CHANGED',
    'This exit changed after you opened it. Check the latest details and try again.',
  );

const toDate = (date: string) => new Date(`${date}T00:00:00Z`);
const toDay = (date: Date) => date.toISOString().slice(0, 10);

const leaverFacts = (
  employee: ExitListRecord['employee'],
): ExitFacts['employee'] => ({
  id: employee.id,
  departmentId: employee.departmentId,
  loginRole: employee.user?.role.name,
  isHod: employee.headOf !== null,
});
const factsOf = (exit: ExitListRecord): ExitFacts => ({
  type: exit.type,
  approver: exit.approver,
  raisedById: exit.raisedById,
  employee: leaverFacts(exit.employee),
});

const APPROVERS = {
  HOD_OR_PRINCIPAL: 'their HOD or the Principal',
  PRINCIPAL: 'the Principal',
  SUPER_ADMIN: 'a Super Admin',
};
const SECTION_NAMES: Record<ExitSection, string> = {
  DEPARTMENT: 'Department',
  LIBRARY: 'Library',
  LABORATORY: 'Laboratory',
  IT: 'IT',
  ACCOUNTS: 'Accounts',
  HR_OFFICE: 'HR office',
};

const isOpen = (exit: ExitListRecord) =>
  exit.status === 'PENDING' || exit.status === 'APPROVED';
const isRaisedByLeaver = (exit: ExitListRecord) =>
  exit.raisedById !== null && exit.raisedById === exit.employee.user?.id;
const needsSuperAdmin = (exit: ExitListRecord) =>
  PROTECTED_ROLES.includes(exit.employee.user?.role.name ?? '');
const missingSections = (exit: ExitListRecord) =>
  EXIT_SECTIONS.filter(
    (section) =>
      !exit.clearances.some((row) => row.section === section && row.clearedAt),
  );

function assertInScope(access: Access, exit: ExitRecord) {
  const { id, departmentId } = exit.employee;
  const visible =
    access.scope === 'all' ||
    (access.scope === 'department' && departmentId === access.departmentId) ||
    (access.scope === 'own' && id === access.employeeId);
  if (!visible) throw exitNotFound();
}

/** For HR's changes and no-dues ticks. */
function assertNotOwn(access: Access, exit: ExitRecord) {
  assertInScope(access, exit);
  if (isOwnExit(access, factsOf(exit))) {
    throw forbidden('Someone else must do this for your own exit.');
  }
}

function assertMayDecide(access: Access, exit: ExitRecord) {
  assertInScope(access, exit);
  const facts = factsOf(exit);
  if (mayDecide(access, facts)) return;
  throw forbidden(
    isOwnExit(access, facts)
      ? 'You can’t decide your own exit.'
      : access.userId === exit.raisedById
        ? 'You recorded this exit, so someone else must decide it.'
        : `Only ${APPROVERS[effectiveApprover(facts)]} can decide this exit.`,
  );
}

function mayWithdraw(grants: ExitGrants, exit: ExitRecord) {
  const raisedByLeaver = isRaisedByLeaver(exit);
  if (grants.request && isOwnExit(grants.request, factsOf(exit))) {
    return raisedByLeaver;
  }
  return (
    grants.manage !== null &&
    !isOwnExit(grants.manage, factsOf(exit)) &&
    !raisedByLeaver
  );
}

function assertDates(
  exit: Pick<ExitRecord, 'type' | 'noticeDate' | 'lastWorkingDay'>,
  joiningDate: Date,
) {
  if (exit.lastWorkingDay < joiningDate) {
    throw invalid(
      `The last working day can’t be before the joining date, ${show(joiningDate)}.`,
    );
  }
  if (exit.type === 'RESIGNATION' && exit.lastWorkingDay < exit.noticeDate) {
    throw invalid(
      `The last working day can’t be before the notice date, ${show(exit.noticeDate)}.`,
    );
  }
}

function toListDto(exit: ExitListRecord) {
  const { employee } = exit;
  return {
    id: exit.id,
    type: exit.type,
    status: exit.status,
    noticeDate: toDay(exit.noticeDate),
    lastWorkingDay: toDay(exit.lastWorkingDay),
    // Withdrawn after approval, so it was cancelled.
    isCancelled: exit.status === 'WITHDRAWN' && exit.decidedAt !== null,
    approver: effectiveApprover(factsOf(exit)),
    clearedSections: EXIT_SECTIONS.length - missingSections(exit).length,
    totalSections: EXIT_SECTIONS.length,
    employee: {
      id: employee.id,
      employeeCode: employee.employeeCode,
      firstName: employee.firstName,
      lastName: employee.lastName,
      department: employee.department,
      designation: employee.designation.name,
    },
  };
}

type Handover = Awaited<ReturnType<ExitRepository['handover']>>;
const toHandoverDto = (handover: Handover) => ({
  ...handover,
  examDuties: handover.examDuties.map((duty) => ({
    ...duty,
    date: toDay(duty.date),
  })),
  work: handover.work.map((item) => ({
    ...item,
    dueDate: toDay(campusDay(item.dueDate)),
  })),
});

/** What the viewer may do now. The writes check the same rules again. */
function actionsOf(grants: ExitGrants, exit: ExitRecord) {
  const facts = factsOf(exit);
  const isOwn = (access: Access) => isOwnExit(access, facts);
  const manages = grants.manage !== null && !isOwn(grants.manage);
  const decides = grants.approve !== null && mayDecide(grants.approve, facts);
  const isApproved = exit.status === 'APPROVED';
  return {
    edit: manages && isOpen(exit),
    decide: decides && exit.status === 'PENDING',
    cancel: decides && isApproved,
    withdraw: exit.status === 'PENDING' && mayWithdraw(grants, exit),
    clearSections:
      !isApproved || !grants.clear || isOwn(grants.clear)
        ? []
        : grants.clear.scope === 'all'
          ? [...EXIT_SECTIONS]
          : ['DEPARTMENT' as const],
    complete:
      manages &&
      isApproved &&
      (!needsSuperAdmin(exit) || hasFullAccess(grants.manage?.role)),
    completeNeedsSuperAdmin:
      manages &&
      isApproved &&
      needsSuperAdmin(exit) &&
      !hasFullAccess(grants.manage?.role),
  };
}

export function createExitService(repo: ExitRepository, notifier: Notifier) {
  // These are emailed too, so they never say the type, reason or note.
  const about = (exit: ExitRecord, title: string): NewNotification => ({
    kind: 'exit',
    title,
    body: `${exit.employee.firstName} ${exit.employee.lastName} (${exit.employee.employeeCode}), ${exit.employee.department.name}. Last working day: ${show(exit.lastWorkingDay)}.`,
    link: `/exits?exit=${exit.id}`,
  });

  async function tellApprovers(exit: ExitRecord, title: string) {
    const note = about(exit, title);
    const leaver = exit.employee.id;
    const approver = effectiveApprover(factsOf(exit));
    if (approver === 'SUPER_ADMIN') {
      await notifier.notifyRole(SUPER_ADMIN, null, note, leaver);
      return;
    }
    if (approver === 'HOD_OR_PRINCIPAL') {
      const { departmentId } = exit.employee;
      await notifier.notifyRole('HOD', departmentId, note, leaver);
    }
    await notifier.notifyRole('Principal', null, note, leaver);
  }

  const tellHr = (exit: ExitRecord, title: string) =>
    notifier.notifyRole('HR Admin', null, about(exit, title), exit.employee.id);

  async function tellLeaver(exit: ExitRecord, title: string) {
    if (exit.type === 'DEATH') return;
    await notifier.notifyEmployee(exit.employee.id, about(exit, title));
  }

  async function create(
    access: Access,
    employeeId: string,
    ip: string | undefined,
    build: (
      employee: NewLeaver,
    ) => Pick<
      ExitRecord,
      'type' | 'reason' | 'noticeDate' | 'lastWorkingDay' | 'noticePeriodMonths'
    >,
  ) {
    const exit = await repo.create(
      employeeId,
      { actorUserId: access.userId, ip },
      (employee) => {
        if (employee.status === 'ARCHIVED') {
          throw new HttpError(
            409,
            'ARCHIVED',
            'This person is already archived.',
          );
        }
        const data = build(employee);
        assertDates(data, employee.joiningDate);
        return {
          ...data,
          approver: requiredApprover(data.type, leaverFacts(employee)),
        };
      },
    );
    await tellApprovers(exit, 'Exit waiting for approval');
    return { id: exit.id };
  }

  return {
    async list(access: Access, query: ExitListQuery) {
      const scope = employeeScope(access);
      const page = { page: query.page, pageSize: query.pageSize };
      if (!scope) return { data: [], meta: { ...page, total: 0 } };
      const { rows, total } = await repo.list(scope, query);
      return { data: rows.map(toListDto), meta: { ...page, total } };
    },

    async get(access: Access, grants: ExitGrants, id: string) {
      const scope = employeeScope(access);
      const exit = scope && (await repo.findOne(id, scope));
      if (!exit) throw exitNotFound();
      const canSeeReason = maySeeReason(access, factsOf(exit));
      const { decidedBy } = exit;
      const actions = actionsOf(grants, exit);
      return {
        ...toListDto(exit),
        updatedAt: exit.updatedAt.toISOString(),
        joiningDate: toDay(exit.employee.joiningDate),
        noticePeriodMonths: exit.noticePeriodMonths,
        notice: noticeOf(exit),
        raisedByLeaver: isRaisedByLeaver(exit),
        canSeeReason,
        reason: canSeeReason ? exit.reason : null,
        decisionNote: canSeeReason ? exit.decisionNote : null,
        decidedAt: exit.decidedAt?.toISOString() ?? null,
        decidedBy:
          decidedBy &&
          (decidedBy.employee
            ? `${decidedBy.employee.firstName} ${decidedBy.employee.lastName}`
            : decidedBy.email),
        clearances: EXIT_SECTIONS.map((section) => {
          const row = exit.clearances.find((item) => item.section === section);
          return {
            section,
            clearedAt: row?.clearedAt?.toISOString() ?? null,
            clearedByName: row?.clearedByName ?? null,
            note: row?.note ?? null,
          };
        }),
        handover:
          isOpen(exit) || exit.status === 'COMPLETED'
            ? toHandoverDto(await repo.handover(exit))
            : null,
        letters: exitLetters(exit),
        // Only for people who can do something about it.
        isLoginStillOn:
          grants.manage !== null &&
          isOpen(exit) &&
          exit.lastWorkingDay < campusDay() &&
          exit.employee.user?.status === 'ACTIVE',
        actions,
      };
    },

    async resign(access: Access, input: ExitResignInput, ip?: string) {
      if (!access.employeeId) {
        throw invalid('Your login is not linked to an employee record.');
      }
      return create(access, access.employeeId, ip, (employee) => ({
        type: 'RESIGNATION',
        reason: input.reason,
        noticeDate: campusDay(),
        lastWorkingDay: toDate(input.lastWorkingDay),
        noticePeriodMonths:
          employee.onboardingRecord?.noticePeriodMonths ?? null,
      }));
    },

    async record(access: Access, input: ExitRecordInput, ip?: string) {
      if (input.employeeId === access.employeeId) {
        throw forbidden(
          'You can’t record your own exit. Submit a resignation instead.',
        );
      }
      return create(access, input.employeeId, ip, (employee) => ({
        type: input.type,
        reason: input.reason,
        noticeDate: toDate(input.noticeDate),
        lastWorkingDay: toDate(input.lastWorkingDay),
        noticePeriodMonths:
          input.noticePeriodMonths === undefined
            ? (employee.onboardingRecord?.noticePeriodMonths ?? null)
            : input.noticePeriodMonths,
      }));
    },

    async edit(
      access: Access,
      id: string,
      input: ExitUpdateInput,
      ip?: string,
    ) {
      const { before, after } = await repo.update(
        id,
        { actorUserId: access.userId, ip },
        'exit.update',
        (exit) => {
          assertNotOwn(access, exit);
          if (!isOpen(exit)) throw conflict('This exit is already closed.');
          if (Date.parse(input.updatedAt) !== exit.updatedAt.getTime()) {
            throw exitChanged();
          }
          const next = {
            noticeDate: input.noticeDate
              ? toDate(input.noticeDate)
              : exit.noticeDate,
            lastWorkingDay: input.lastWorkingDay
              ? toDate(input.lastWorkingDay)
              : exit.lastWorkingDay,
            noticePeriodMonths:
              input.noticePeriodMonths === undefined
                ? exit.noticePeriodMonths
                : input.noticePeriodMonths,
          };
          const isSame =
            next.noticeDate.getTime() === exit.noticeDate.getTime() &&
            next.lastWorkingDay.getTime() === exit.lastWorkingDay.getTime() &&
            next.noticePeriodMonths === exit.noticePeriodMonths;
          if (isSame) return null;
          assertDates({ type: exit.type, ...next }, exit.employee.joiningDate);
          return {
            ...next,
            // An approval covers only the details that were approved.
            ...(exit.status === 'APPROVED' && {
              status: 'PENDING',
              decidedById: null,
              decidedAt: null,
              decisionNote: null,
            }),
          };
        },
      );
      if (after === before) return;
      await tellApprovers(after, 'Exit changed and waiting for approval');
      if (before.status === 'APPROVED') {
        await tellLeaver(after, 'Your exit changed and needs approval again');
      } else if (
        after.lastWorkingDay.getTime() !== before.lastWorkingDay.getTime()
      ) {
        await tellLeaver(after, 'Your last working day changed');
      }
    },

    async decide(
      access: Access,
      id: string,
      input: ExitDecisionInput,
      ip?: string,
    ) {
      const { after } = await repo.update(
        id,
        { actorUserId: access.userId, ip },
        input.decision === 'APPROVED' ? 'exit.approve' : 'exit.reject',
        (exit) => {
          assertMayDecide(access, exit);
          if (
            exit.status !== 'PENDING' ||
            Date.parse(input.updatedAt) !== exit.updatedAt.getTime()
          ) {
            throw exitChanged();
          }
          return {
            status: input.decision,
            decisionNote: input.note ?? null,
            decidedById: access.userId,
            decidedAt: new Date(),
          };
        },
      );
      const result =
        input.decision === 'APPROVED' ? 'approved' : 'not approved';
      await tellHr(after, `Exit ${result}`);
      await tellLeaver(after, `Your exit is ${result}`);
    },

    async withdraw(grants: ExitGrants, id: string, ip?: string) {
      const access = grants.manage ?? grants.request;
      if (!access) throw forbidden('You don’t have permission to do this.');
      const { after } = await repo.update(
        id,
        { actorUserId: access.userId, ip },
        'exit.withdraw',
        (exit) => {
          assertInScope(access, exit);
          if (!mayWithdraw(grants, exit)) {
            throw forbidden(
              isRaisedByLeaver(exit)
                ? 'Only the person who resigned can withdraw this.'
                : 'HR recorded this exit, so another HR Admin must withdraw it.',
            );
          }
          if (exit.status !== 'PENDING') {
            throw conflict(
              'Only an exit waiting for approval can be withdrawn.',
            );
          }
          return { status: 'WITHDRAWN' };
        },
      );
      await tellApprovers(after, 'Exit withdrawn');
      if (!isRaisedByLeaver(after)) {
        await tellLeaver(after, 'Your exit is withdrawn');
      }
    },

    async cancel(access: Access, id: string, note: string, ip?: string) {
      const { after } = await repo.update(
        id,
        { actorUserId: access.userId, ip },
        'exit.cancel',
        (exit) => {
          assertMayDecide(access, exit);
          if (exit.status !== 'APPROVED') {
            throw conflict('Only an approved exit can be cancelled.');
          }
          return {
            status: 'WITHDRAWN',
            decisionNote: note,
            decidedById: access.userId,
            decidedAt: new Date(),
          };
        },
      );
      await tellHr(after, 'Exit cancelled');
      await tellLeaver(after, 'Your exit is cancelled');
    },

    async clear(
      access: Access,
      id: string,
      section: ExitSection,
      input: ExitClearanceInput,
      ip?: string,
    ) {
      await repo.setClearance(
        id,
        section,
        { actorUserId: access.userId, ip },
        {
          cleared: input.cleared,
          clearedByName: input.cleared ? input.clearedByName : null,
          note: input.note,
        },
        (exit) => {
          assertNotOwn(access, exit);
          if (access.scope !== 'all' && section !== 'DEPARTMENT') {
            throw forbidden('An HOD can only confirm the Department section.');
          }
          if (exit.status !== 'APPROVED') {
            throw conflict('No-dues are confirmed after the exit is approved.');
          }
        },
      );
    },

    async complete(access: Access, id: string, ip?: string) {
      await repo.complete(id, { actorUserId: access.userId, ip }, (exit) => {
        assertNotOwn(access, exit);
        if (needsSuperAdmin(exit) && !hasFullAccess(access.role)) {
          throw forbidden(
            `Only the Principal or a Super Admin can complete the exit of someone with a ${exit.employee.user?.role.name} login.`,
          );
        }
        if (exit.status !== 'APPROVED') {
          throw conflict('Only an approved exit can be completed.');
        }
        if (exit.lastWorkingDay > campusDay()) {
          throw conflict(
            `This exit can be completed from the last working day, ${show(exit.lastWorkingDay)}.`,
          );
        }
        const missing = missingSections(exit);
        if (missing.length > 0) {
          throw conflict(
            `No-dues are still open for: ${missing.map((section) => SECTION_NAMES[section]).join(', ')}.`,
          );
        }
      });
    },
  };
}

export type ExitService = ReturnType<typeof createExitService>;
