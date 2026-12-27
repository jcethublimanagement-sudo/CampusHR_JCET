import type { PrismaClient } from '../../generated/prisma/client.js';
import { DEFAULT_ON_DUTY_LEAVE_MAPPING } from '../on-duty/on-duty.schema.js';

/** An On-Duty request as days of the leave type (OOD or ODE) it counts as. */
export interface OnDutyDays {
  employeeId: string;
  code: string;
  startDate: Date;
  days: number;
  status: 'PENDING' | 'APPROVED';
}

/**
 * Waiting and approved On-Duty requests, with the category mapping and the
 * statuses that `assertSemesterLimit` uses. Approving one writes no leave
 * request, so adding these to leave counts nothing twice.
 */
export async function loadOnDutyDays(
  prisma: PrismaClient,
  employeeIds: string[],
): Promise<OnDutyDays[]> {
  const [requests, mappings] = await Promise.all([
    prisma.onDutyRequest.findMany({
      where: {
        employeeId: { in: employeeIds },
        status: { in: ['PENDING', 'RECOMMENDED', 'APPROVED'] },
      },
      select: {
        employeeId: true,
        category: true,
        startDate: true,
        totalDays: true,
        status: true,
      },
    }),
    prisma.onDutyDutyMapping.findMany({ where: { active: true } }),
  ]);
  const codeOf: Record<string, string> = {
    ...DEFAULT_ON_DUTY_LEAVE_MAPPING,
    ...Object.fromEntries(
      mappings.map((row) => [row.dutyCategory, row.targetLeaveCode]),
    ),
  };
  return requests.map(
    ({ employeeId, category, startDate, totalDays, status }) => ({
      employeeId,
      code: codeOf[category] ?? 'OOD',
      startDate,
      days: totalDays,
      status: status === 'APPROVED' ? 'APPROVED' : 'PENDING',
    }),
  );
}
