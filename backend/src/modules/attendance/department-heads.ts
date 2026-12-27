import type { PrismaClient } from '../../generated/prisma/client.js';
import { currentDelegation } from '../departments/acting-hod.js';

/**
 * Employees who are HOD: by their login, by the department's record, or as the
 * HOD an Acting HOD stands in for today. Nobody in their own department may
 * decide their requests, least of all the Acting HOD they appointed.
 */
export async function findHeadIds(
  prisma: PrismaClient,
  departmentId?: number,
): Promise<string[]> {
  const heads = await prisma.employee.findMany({
    where: {
      departmentId,
      OR: [
        { user: { role: { name: 'HOD' } } },
        { headOf: { isNot: null } },
        { hodDelegationsGiven: { some: currentDelegation() } },
      ],
    },
    select: { id: true },
  });
  return heads.map(({ id }) => id);
}
