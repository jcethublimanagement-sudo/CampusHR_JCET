import { campusDay } from '../../common/campus-time.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';

/** All an Acting HOD gains, for their own department, during their dates. */
const ACTING_HOD_GRANTS = [
  'leave.read.department',
  'leave.approve.department',
  'on_duty.read.department',
  'on_duty.approve.department',
  'attendance_correction.approve.department',
];

export const withActingHodGrants = (permissions: string[]) => [
  ...new Set([...permissions, ...ACTING_HOD_GRANTS]),
];

/** Delegations in force today, in India time. They end by themselves. */
export function currentDelegation() {
  const today = campusDay();
  return {
    status: 'ACTIVE',
    startDate: { lte: today },
    endDate: { gte: today },
  } satisfies Prisma.ActingHodDelegationWhereInput;
}

/** What `isActingHod` needs to know about an employee. */
export const actingHodSelect = () =>
  ({
    status: true,
    departmentId: true,
    hodDelegationsReceived: {
      where: currentDelegation(),
      select: { departmentId: true },
    },
  }) satisfies Prisma.EmployeeSelect;

/** Whether this employee is Acting HOD of the department they work in now. */
export const isActingHod = (employee: {
  status: string;
  departmentId: number;
  hodDelegationsReceived: { departmentId: number }[];
}) =>
  employee.status === 'ACTIVE' &&
  employee.hodDelegationsReceived.some(
    (delegation) => delegation.departmentId === employee.departmentId,
  );

export interface HodReviewer {
  userId: string;
  employeeId: string;
  departmentId: number;
}

/** Active logins that can take the HOD step today: HODs and Acting HODs. */
export async function findHodReviewers(
  prisma: PrismaClient,
  departmentId?: number,
): Promise<HodReviewer[]> {
  const users = await prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      employee: { ...(departmentId === undefined ? {} : { departmentId }) },
      OR: [
        { role: { name: 'HOD' } },
        {
          employee: { hodDelegationsReceived: { some: currentDelegation() } },
        },
      ],
    },
    select: {
      id: true,
      role: { select: { name: true } },
      employee: { select: { id: true, ...actingHodSelect() } },
    },
  });
  return users.flatMap(({ id, role, employee }) =>
    employee && (role.name === 'HOD' || isActingHod(employee))
      ? [
          {
            userId: id,
            employeeId: employee.id,
            departmentId: employee.departmentId,
          },
        ]
      : [],
  );
}

/** Whether someone other than the applicant can take the HOD step. */
export const hasHodReviewer = (
  reviewers: HodReviewer[],
  departmentId: number,
  applicantEmployeeId: string,
) =>
  reviewers.some(
    (reviewer) =>
      reviewer.departmentId === departmentId &&
      reviewer.employeeId !== applicantEmployeeId,
  );
