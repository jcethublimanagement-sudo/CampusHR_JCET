import { writeAudit } from '../../common/audit.js';
import { HttpError } from '../../common/http-error.js';
import type { Prisma } from '../../generated/prisma/client.js';

/** What the approver was shown, so nothing happens that they did not see. */
export interface SeenDepartment {
  hodDepartmentId?: number | undefined;
  replacesHodId?: string | null | undefined;
}

const changed = (message: string) => new HttpError(409, 'HOD_CHANGED', message);

/** Makes someone just approved the head of their department. */
export async function makeHead(
  tx: Prisma.TransactionClient,
  person: { id: string; department: { id: number; name: string } },
  seen: SeenDepartment,
  actorUserId: string,
  ip?: string,
) {
  const { id } = person.department;
  if (id !== seen.hodDepartmentId)
    throw changed(
      `Their staff record is in ${person.department.name}. Check this, then approve again.`,
    );
  // Two approvals for one department take turns here.
  await tx.$queryRaw`SELECT id FROM departments WHERE id = ${id} FOR UPDATE`;
  const department = await tx.department.findUniqueOrThrow({
    where: { id },
    select: {
      name: true,
      hod: { select: { id: true, firstName: true, lastName: true } },
    },
  });
  const { hod } = department;
  if (hod?.id === person.id) return;
  if (hod && hod.id !== seen.replacesHodId)
    throw changed(
      `${hod.firstName} ${hod.lastName} is now head of ${department.name}. Check this, then approve again to replace them.`,
    );
  // Someone moved here may still be named head of their old department.
  const old = await tx.department.findFirst({
    where: { hodEmployeeId: person.id },
    select: { id: true },
  });
  // The old post first: one person can head only one department.
  const changes = [
    ...(old ? [{ id: old.id, before: person.id, after: null }] : []),
    { id, before: hod?.id ?? null, after: person.id },
  ];
  for (const change of changes) {
    await tx.department.update({
      where: { id: change.id },
      data: { hodEmployeeId: change.after },
    });
    await writeAudit(tx, {
      actorUserId,
      action: 'department.update',
      resource: 'department',
      resourceId: String(change.id),
      before: { hodEmployeeId: change.before },
      after: { hodEmployeeId: change.after },
      ip,
    });
  }
}
