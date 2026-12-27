import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { writeAudit } from '../../common/audit.js';
import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import { isWriteConflict } from '../../common/write-conflict.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/auth.js';
import type { Access, AuthService } from '../auth/auth.service.js';
import { hasFullAccess } from '../auth/permissions.js';
import type { Notifier } from '../notifications/notifications.service.js';

const access = (res: Response) => res.locals.access as Access;
const uuid = (req: Request, name: string) => {
  const id = z.uuid().safeParse(req.params[name]);
  if (!id.success) {
    throw new HttpError(404, 'NOT_FOUND', 'Delegation record not found.');
  }
  return id.data;
};

export const createDelegationSchema = z
  .object({
    departmentId: z.coerce.number().int().positive(),
    actingEmployeeId: z.uuid(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    reason: z.string().trim().max(400).optional(),
  })
  .strict()
  .refine((d) => d.startDate <= d.endDate, {
    path: ['endDate'],
    message: 'End date must be on or after start date.',
  })
  .refine((d) => campusDay(d.endDate) >= campusDay(), {
    path: ['endDate'],
    message: 'End date must be today or later.',
  });

const delegationInclude = {
  department: { select: { id: true, code: true, name: true } },
  hodEmployee: {
    select: { id: true, employeeCode: true, firstName: true, lastName: true },
  },
  actingEmployee: {
    select: { id: true, employeeCode: true, firstName: true, lastName: true },
  },
} as const;

/** Why the HOD is away can be private, so it is not for all staff. */
const maySeeReason = (
  actor: Access,
  row: {
    departmentId: number;
    hodEmployeeId: string | null;
    actingEmployeeId: string;
  },
) =>
  hasFullAccess(actor.role) ||
  actor.role === 'HR Admin' ||
  (actor.role === 'HOD' && actor.departmentId === row.departmentId) ||
  (actor.employeeId !== null &&
    [row.hodEmployeeId, row.actingEmployeeId].includes(actor.employeeId));

/** The stored status never changes when the dates pass, so work it out. */
const withStatusToday = <
  T extends { status: string; startDate: Date; endDate: Date },
>(
  row: T,
) => {
  const today = campusDay();
  if (row.status !== 'ACTIVE') return row;
  if (row.endDate < today) return { ...row, status: 'EXPIRED' };
  return row.startDate > today ? { ...row, status: 'UPCOMING' } : row;
};

/** Checks, saves and audits together, so two people cannot do it at once. */
async function change<T>(
  prisma: PrismaClient,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  try {
    return await prisma.$transaction(work, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
  } catch (error) {
    if (isWriteConflict(error)) {
      throw new HttpError(
        409,
        'CONFLICT',
        'Someone else changed the Acting HOD at the same time. Refresh and try again.',
      );
    }
    throw error;
  }
}

const notActive = () =>
  new HttpError(409, 'CONFLICT', 'This delegation is no longer active.');

export function createActingHodRouter(
  auth: AuthService,
  prisma: PrismaClient,
  notifier?: Notifier,
) {
  const canRead = requirePermission(auth, 'department.read');
  const canDelegate = requirePermission(auth, 'substitution.assign');

  return Router()
    .get('/', ...canRead, async (_req, res) => {
      const actor = access(res);
      const where =
        actor.scope === 'all'
          ? {}
          : actor.departmentId
            ? { departmentId: actor.departmentId }
            : {};

      const rows = await prisma.actingHodDelegation.findMany({
        where,
        include: delegationInclude,
        orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
        take: 100,
      });
      res.json({
        data: rows.map((row) =>
          withStatusToday(
            maySeeReason(actor, row) ? row : { ...row, reason: null },
          ),
        ),
      });
    })
    .post('/', ...canDelegate, async (req, res) => {
      const actor = access(res);
      const input = parse(createDelegationSchema, req.body);

      if (
        actor.scope === 'department' &&
        actor.departmentId !== input.departmentId
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can only delegate Acting HOD authority for your own department.',
        );
      }

      const [dept, actingEmp] = await Promise.all([
        prisma.department.findUnique({
          where: { id: input.departmentId },
          select: { id: true, code: true, name: true, hodEmployeeId: true },
        }),
        prisma.employee.findUnique({
          where: { id: input.actingEmployeeId },
          select: {
            id: true,
            departmentId: true,
            status: true,
            firstName: true,
            lastName: true,
          },
        }),
      ]);

      if (!dept) {
        throw new HttpError(404, 'NOT_FOUND', 'Department not found.');
      }
      const hodEmployeeId = dept.hodEmployeeId ?? actor.employeeId;
      if (!hodEmployeeId) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Assign a department HOD before creating an Acting HOD delegation.',
        );
      }
      if (!actingEmp || actingEmp.status !== 'ACTIVE') {
        throw new HttpError(
          404,
          'NOT_FOUND',
          'Selected Acting HOD employee was not found or is inactive.',
        );
      }
      if (actingEmp.departmentId !== dept.id) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Acting HOD must belong to the same department.',
        );
      }
      if (actingEmp.id === hodEmployeeId) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Cannot delegate Acting HOD authority to the current HOD.',
        );
      }

      const startDate = new Date(`${input.startDate}T00:00:00.000Z`);
      const endDate = new Date(`${input.endDate}T00:00:00.000Z`);

      const created = await change(prisma, async (tx) => {
        const overlap = await tx.actingHodDelegation.findFirst({
          where: {
            departmentId: dept.id,
            status: 'ACTIVE',
            startDate: { lte: endDate },
            endDate: { gte: startDate },
            // Someone who left or moved is no longer Acting HOD here.
            actingEmployee: { status: 'ACTIVE', departmentId: dept.id },
          },
          select: { id: true },
        });
        if (overlap) {
          throw new HttpError(
            409,
            'CONFLICT',
            'An active Acting HOD delegation already overlaps these dates for this department.',
          );
        }
        const saved = await tx.actingHodDelegation.create({
          data: {
            departmentId: dept.id,
            hodEmployeeId,
            actingEmployeeId: actingEmp.id,
            startDate,
            endDate,
            reason: input.reason ?? null,
            createdById: actor.userId,
          },
          include: delegationInclude,
        });
        await writeAudit(tx, {
          actorUserId: actor.userId,
          action: 'acting_hod.create',
          resource: 'ActingHodDelegation',
          resourceId: saved.id,
          ip: req.ip,
          after: saved,
        });
        return saved;
      });

      if (notifier) {
        await Promise.all([
          notifier
            .notifyEmployee(actingEmp.id, {
              kind: 'department.acting_hod_assigned',
              title: `Designated Acting HOD (${dept.code})`,
              body: `You have been designated Acting HOD for ${dept.name} from ${input.startDate} to ${input.endDate}.`,
              link: '/departments',
            })
            .catch(() => {}),
          notifier
            .notifyRole('Principal', null, {
              kind: 'department.acting_hod_assigned',
              title: `Acting HOD Assigned (${dept.code})`,
              body: `${actingEmp.firstName} ${actingEmp.lastName} is Acting HOD for ${dept.name} (${input.startDate} to ${input.endDate}).`,
              link: '/departments',
            })
            .catch(() => {}),
        ]);
      }

      res.status(201).json({ data: created });
    })
    .patch('/:id/revoke', ...canDelegate, async (req, res) => {
      const actor = access(res);
      const id = uuid(req, 'id');

      const existing = await prisma.actingHodDelegation.findUnique({
        where: { id },
        include: delegationInclude,
      });
      if (!existing) {
        throw new HttpError(404, 'NOT_FOUND', 'Delegation record not found.');
      }
      if (
        actor.scope === 'department' &&
        actor.departmentId !== existing.departmentId
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can only revoke delegations in your own department.',
        );
      }
      if (!['ACTIVE', 'UPCOMING'].includes(withStatusToday(existing).status)) {
        throw notActive();
      }

      const updated = await change(prisma, async (tx) => {
        const saved = await tx.actingHodDelegation
          .update({
            where: { id, status: 'ACTIVE' },
            data: { status: 'REVOKED', revokedAt: new Date() },
            include: delegationInclude,
          })
          .catch((error: unknown) => {
            // P2025: someone revoked it after we read it.
            throw (error as { code?: string }).code === 'P2025'
              ? notActive()
              : error;
          });
        await writeAudit(tx, {
          actorUserId: actor.userId,
          action: 'acting_hod.revoke',
          resource: 'ActingHodDelegation',
          resourceId: id,
          ip: req.ip,
          before: existing,
          after: saved,
        });
        return saved;
      });

      if (notifier) {
        await notifier
          .notifyEmployee(existing.actingEmployeeId, {
            kind: 'department.acting_hod_revoked',
            title: `Acting HOD Delegation Ended (${existing.department.code})`,
            body: `Your Acting HOD delegation for ${existing.department.name} has been ended.`,
            link: '/departments',
          })
          .catch(() => {});
      }

      res.json({ data: updated });
    });
}
