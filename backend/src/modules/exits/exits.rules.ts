// Who may do what with an exit (product/USER_ROLES.md, footnote 4). No
// database here.
import type {
  ExitApprover,
  ExitRequest,
  ExitType,
} from '../../generated/prisma/client.js';
import type { Access } from '../auth/auth.service.js';
import { hasFullAccess } from '../auth/permissions.js';
import { addMonths } from '../onboarding/onboarding.service.js';
import { SUPER_ADMIN } from '../users/users.service.js';

export type Viewer = Access;

export interface ExitFacts {
  type: ExitType;
  approver: ExitApprover;
  raisedById: string | null;
  employee: {
    id: string;
    departmentId: number;
    /** Role of their login, even if it is off; undefined if they have none. */
    loginRole: string | undefined;
    /** Whether they hold a department's HOD post. */
    isHod: boolean;
  };
}

const DAY_MS = 86_400_000;
// Weakest to strictest.
const STRICTNESS: ExitApprover[] = [
  'HOD_OR_PRINCIPAL',
  'PRINCIPAL',
  'SUPER_ADMIN',
];

export function requiredApprover(
  type: ExitType,
  { loginRole, isHod }: Pick<ExitFacts['employee'], 'loginRole' | 'isHod'>,
): ExitApprover {
  if (loginRole === 'Principal') return 'SUPER_ADMIN';
  if (
    type === 'TERMINATION' ||
    isHod ||
    ['HOD', 'HR Admin', SUPER_ADMIN].includes(loginRole ?? '')
  ) {
    return 'PRINCIPAL';
  }
  return 'HOD_OR_PRINCIPAL';
}

/** The stricter of the stored and current approver, so a role change can't weaken it. */
export function effectiveApprover(exit: ExitFacts): ExitApprover {
  const current = requiredApprover(exit.type, exit.employee);
  return STRICTNESS.indexOf(current) > STRICTNESS.indexOf(exit.approver)
    ? current
    : exit.approver;
}

export const isOwnExit = (viewer: Viewer, exit: ExitFacts) =>
  viewer.employeeId === exit.employee.id;

function isApprover(viewer: Viewer, exit: ExitFacts) {
  switch (effectiveApprover(exit)) {
    case 'SUPER_ADMIN':
      return hasFullAccess(viewer.role);
    case 'PRINCIPAL':
      return viewer.role === 'Principal';
    case 'HOD_OR_PRINCIPAL':
      return (
        viewer.role === 'Principal' ||
        (viewer.role === 'HOD' &&
          viewer.departmentId === exit.employee.departmentId)
      );
  }
}

/** Nobody decides their own exit; only the Principal decides one they recorded. */
export const mayDecide = (viewer: Viewer, exit: ExitFacts) =>
  !isOwnExit(viewer, exit) &&
  (viewer.userId !== exit.raisedById || viewer.role === 'Principal') &&
  isApprover(viewer, exit);

/** A leaver sees the reason only if they wrote it, whatever their role. */
export function maySeeReason(viewer: Viewer, exit: ExitFacts) {
  if (isOwnExit(viewer, exit)) return viewer.userId === exit.raisedById;
  return viewer.scope === 'all' || mayDecide(viewer, exit);
}

/** When a resignation's notice ends and how far short the last day is. */
export function noticeOf(
  exit: Pick<
    ExitRequest,
    'type' | 'noticeDate' | 'noticePeriodMonths' | 'lastWorkingDay'
  >,
) {
  if (exit.type !== 'RESIGNATION' || exit.noticePeriodMonths === null) {
    return null;
  }
  const end = addMonths(exit.noticeDate, exit.noticePeriodMonths);
  return {
    endsOn: end.toISOString().slice(0, 10),
    shortByDays: Math.max(
      0,
      (end.getTime() - exit.lastWorkingDay.getTime()) / DAY_MS,
    ),
  };
}
