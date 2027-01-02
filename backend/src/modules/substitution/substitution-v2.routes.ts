import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { writeAudit } from '../../common/audit.js';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import type {
  ClassSwapStatus,
  Prisma,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/auth.js';
import type { Access, AuthService } from '../auth/auth.service.js';
import type { Notifier } from '../notifications/notifications.service.js';
import type { AcademicCalendarService } from '../academic-calendar/academic-calendar.service.js';
import { entrySelect } from '../timetable/timetable.repository.js';
import {
  assertSwapDates,
  assertSwapFree,
  swapPartiesSelect,
} from './class-swaps.js';
import { lostCover } from './lost-cover.js';
import { weekdayOf } from './substitution.rules.js';

const access = (res: Response) => res.locals.access as Access;

const uuid = (req: Request, name: string, what: string) => {
  const id = z.uuid().safeParse(req.params[name]);
  if (!id.success) throw new HttpError(404, 'NOT_FOUND', `${what} not found.`);
  return id.data;
};

export const fairnessQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(365).default(30),
  departmentId: z.coerce.number().int().positive().optional(),
});

export const createSwapSchema = z
  .object({
    requesterEntryId: z.uuid(),
    peerEntryId: z.uuid(),
    requesterDate: z.iso.date(),
    peerDate: z.iso.date(),
    reason: z.string().trim().min(5).max(500),
  })
  .strict();

const peerResponseSchema = z
  .object({
    accept: z.boolean(),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

const hodReviewSchema = z
  .object({
    approve: z.boolean(),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

export function classifyFairness(
  count: number,
  departmentAverage: number,
): 'HIGH_LOAD' | 'BALANCED' | 'AVAILABLE' {
  if (count === 0) return 'AVAILABLE';
  if (count >= Math.max(3, Math.ceil(departmentAverage * 1.5))) {
    return 'HIGH_LOAD';
  }
  return 'BALANCED';
}

const swapInclude = {
  department: { select: { id: true, code: true, name: true } },
  requesterEmployee: {
    select: { id: true, employeeCode: true, firstName: true, lastName: true },
  },
  peerEmployee: {
    select: { id: true, employeeCode: true, firstName: true, lastName: true },
  },
  requesterEntry: {
    select: {
      id: true,
      day: true,
      startPeriod: true,
      endPeriod: true,
      semester: true,
      section: true,
      subject: { select: { code: true, name: true } },
      room: { select: { name: true } },
    },
  },
  peerEntry: {
    select: {
      id: true,
      day: true,
      startPeriod: true,
      endPeriod: true,
      semester: true,
      section: true,
      subject: { select: { code: true, name: true } },
      room: { select: { name: true } },
    },
  },
} as const;

export function createSubstitutionV2Router(
  auth: AuthService,
  prisma: PrismaClient,
  calendar: AcademicCalendarService,
  notifier?: Notifier,
) {
  const canRead = requirePermission(auth, 'substitution.read');
  const canAssign = requirePermission(auth, 'substitution.assign');

  /** Moves a swap on, unless its status changed after it was read. */
  function moveSwap(
    { id, status }: { id: string; status: ClassSwapStatus },
    data: Prisma.ClassSwapRequestUncheckedUpdateManyInput,
    audit: { actorUserId: string; action: string; ip?: string },
    check?: (tx: Prisma.TransactionClient) => Promise<void>,
  ) {
    return prisma.$transaction(async (tx) => {
      await check?.(tx);
      const { count } = await tx.classSwapRequest.updateMany({
        where: { id, status },
        data,
      });
      if (count === 0) {
        throw new HttpError(
          409,
          'CONFLICT',
          'This swap request has changed. Refresh and try again.',
        );
      }
      const saved = await tx.classSwapRequest.findUniqueOrThrow({
        where: { id },
        include: swapInclude,
      });
      await writeAudit(tx, {
        ...audit,
        resource: 'class_swap_request',
        resourceId: id,
        before: { status },
        after: { status: saved.status },
      });
      return saved;
    });
  }

  return Router()
    .get('/fairness', ...canRead, async (req, res) => {
      const query = parse(fairnessQuerySchema, req.query);
      const actor = access(res);
      if (
        actor.scope === 'own' ||
        (actor.scope === 'department' && actor.departmentId === null)
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only the HOD, the Principal and HR see how cover is shared.',
        );
      }
      const deptId =
        actor.scope === 'all' ? query.departmentId : actor.departmentId;

      const since = new Date(Date.now() - query.days * 86_400_000);

      const faculty = await prisma.employee.findMany({
        where: {
          status: 'ACTIVE',
          designation: { category: 'TEACHING' },
          ...(deptId ? { departmentId: deptId } : {}),
        },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          department: { select: { id: true, code: true, name: true } },
          designation: { select: { name: true } },
        },
        orderBy: [{ department: { code: 'asc' } }, { firstName: 'asc' }],
      });

      const facultyIds = faculty.map((f) => f.id);
      const subs =
        facultyIds.length > 0
          ? await prisma.substitution.findMany({
              where: {
                substituteId: { in: facultyIds },
                kind: 'SUBSTITUTE',
                date: { gte: since },
              },
              select: {
                id: true,
                substituteId: true,
                date: true,
                timetableEntry: {
                  select: { startPeriod: true, endPeriod: true },
                },
              },
            })
          : [];
      const lost = await lostCover(prisma, subs);

      const stats = new Map<
        string,
        { count: number; periods: number; lastDate: Date | null }
      >();
      for (const s of subs) {
        if (!s.substituteId || lost.has(s.id)) continue;
        const cur = stats.get(s.substituteId) ?? {
          count: 0,
          periods: 0,
          lastDate: null,
        };
        cur.count += 1;
        cur.periods += Math.max(
          1,
          s.timetableEntry.endPeriod - s.timetableEntry.startPeriod + 1,
        );
        if (!cur.lastDate || s.date > cur.lastDate) cur.lastDate = s.date;
        stats.set(s.substituteId, cur);
      }

      const totalSubs = [...stats.values()].reduce(
        (sum, x) => sum + x.count,
        0,
      );
      const departmentAverage =
        faculty.length > 0
          ? Math.round((totalSubs / faculty.length) * 10) / 10
          : 0;

      const records = faculty
        .map((f) => {
          const st = stats.get(f.id) ?? {
            count: 0,
            periods: 0,
            lastDate: null,
          };
          return {
            employeeId: f.id,
            employeeCode: f.employeeCode,
            name: `${f.firstName} ${f.lastName}`.trim(),
            departmentCode: f.department.code,
            departmentName: f.department.name,
            designation: f.designation.name,
            substitutionCount: st.count,
            totalPeriodsCovered: st.periods,
            lastCoveredDate: st.lastDate
              ? st.lastDate.toISOString().slice(0, 10)
              : null,
            fairnessStatus: classifyFairness(st.count, departmentAverage),
          };
        })
        .sort((a, b) => b.substitutionCount - a.substitutionCount);

      res.json({
        data: {
          windowDays: query.days,
          departmentAverage,
          totalSubstitutions: totalSubs,
          records,
        },
      });
    })
    .get('/swaps', ...canRead, async (_req, res) => {
      const actor = access(res);
      const where =
        actor.scope === 'all'
          ? {}
          : actor.scope === 'department' && actor.departmentId
            ? { departmentId: actor.departmentId }
            : actor.employeeId
              ? {
                  OR: [
                    { requesterEmployeeId: actor.employeeId },
                    { peerEmployeeId: actor.employeeId },
                  ],
                }
              : { id: '00000000-0000-0000-0000-000000000000' };

      const rows = await prisma.classSwapRequest.findMany({
        where,
        include: swapInclude,
        orderBy: { createdAt: 'desc' },
        take: 100,
      });

      res.json({ data: rows });
    })
    .post('/swaps', ...canRead, async (req, res) => {
      const actor = access(res);
      if (!actor.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Your account must be linked to a faculty record to request a class swap.',
        );
      }
      const input = parse(createSwapSchema, req.body);
      if (input.requesterEntryId === input.peerEntryId) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Select a different colleague class to swap with.',
        );
      }

      const [reqEntry, peerEntry] = await Promise.all(
        [input.requesterEntryId, input.peerEntryId].map((id) =>
          prisma.timetableEntry.findUnique({
            where: { id },
            select: entrySelect,
          }),
        ),
      );

      if (!reqEntry || reqEntry.facultyId !== actor.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can only propose a swap for your own scheduled class.',
        );
      }
      if (!peerEntry) {
        throw new HttpError(404, 'NOT_FOUND', 'Colleague class not found.');
      }
      if (peerEntry.facultyId === actor.employeeId) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'You cannot swap a class with yourself.',
        );
      }
      if (peerEntry.departmentId !== reqEntry.departmentId) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Mutual class swaps must be within the same department.',
        );
      }

      const requesterDate = new Date(`${input.requesterDate}T00:00:00.000Z`);
      const peerDate = new Date(`${input.peerDate}T00:00:00.000Z`);
      if (weekdayOf(requesterDate) !== reqEntry.day) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Your class is not held on the date you chose.',
        );
      }
      if (weekdayOf(peerDate) !== peerEntry.day) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Your colleague’s class is not held on the date you chose.',
        );
      }

      await assertSwapDates(
        [requesterDate, peerDate],
        reqEntry.departmentId,
        calendar,
      );

      const id = randomUUID();
      const created = await prisma.$transaction(async (tx) => {
        await assertSwapFree(
          tx,
          {
            id,
            requesterDate,
            peerDate,
            requesterEmployee: reqEntry.faculty,
            peerEmployee: peerEntry.faculty,
            requesterEntry: reqEntry,
            peerEntry,
          },
          ['PENDING_PEER', 'PENDING_HOD', 'APPROVED'],
        );
        return tx.classSwapRequest.create({
          data: {
            id,
            departmentId: reqEntry.departmentId,
            requesterEmployeeId: reqEntry.facultyId,
            peerEmployeeId: peerEntry.facultyId,
            requesterEntryId: reqEntry.id,
            peerEntryId: peerEntry.id,
            requesterDate,
            peerDate,
            reason: input.reason,
          },
          include: swapInclude,
        });
      });

      if (notifier) {
        await notifier
          .notifyEmployee(peerEntry.facultyId, {
            kind: 'substitution.swap_requested',
            title: 'Mutual Class Swap Request',
            body: `${created.requesterEmployee.firstName} ${created.requesterEmployee.lastName} proposed swapping ${created.requesterEntry.subject.code} (${input.requesterDate}) with your ${created.peerEntry.subject.code} (${input.peerDate}).`,
            link: '/substitution?view=swaps',
          })
          .catch(() => {});
      }

      res.status(201).json({ data: created });
    })
    .patch('/swaps/:id/peer', ...canRead, async (req, res) => {
      const actor = access(res);
      const id = uuid(req, 'id', 'Class swap request');
      const input = parse(peerResponseSchema, req.body);

      const existing = await prisma.classSwapRequest.findUnique({
        where: { id },
        include: swapInclude,
      });
      if (!existing) {
        throw new HttpError(404, 'NOT_FOUND', 'Class swap request not found.');
      }
      if (existing.peerEmployeeId !== actor.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only the invited colleague can respond to this swap request.',
        );
      }
      if (existing.status !== 'PENDING_PEER') {
        throw new HttpError(
          409,
          'CONFLICT',
          'This swap request is no longer awaiting colleague confirmation.',
        );
      }

      const updated = await moveSwap(
        existing,
        {
          status: input.accept ? 'PENDING_HOD' : 'REJECTED',
          peerNote: input.note ?? null,
          peerRespondedAt: new Date(),
        },
        {
          actorUserId: actor.userId,
          action: input.accept ? 'class_swap.accept' : 'class_swap.decline',
          ip: req.ip,
        },
      );

      if (notifier) {
        if (input.accept) {
          // An HOD in the swap cannot decide it, so the Principal is told.
          const otherHods = await prisma.user.count({
            where: {
              status: 'ACTIVE',
              role: { name: 'HOD' },
              employee: {
                departmentId: existing.departmentId,
                id: {
                  notIn: [
                    existing.requesterEmployeeId,
                    existing.peerEmployeeId,
                  ],
                },
              },
            },
          });
          const reviewer = otherHods > 0 ? 'HOD' : 'Principal';
          await notifier
            .notifyRole(reviewer, existing.departmentId, {
              kind: 'substitution.swap_pending_hod',
              title: `Class Swap Awaiting ${reviewer} Approval`,
              body: `${existing.requesterEmployee.firstName} and ${existing.peerEmployee.firstName} agreed to swap classes.`,
              link: '/substitution?view=swaps',
            })
            .catch(() => {});
        } else {
          await notifier
            .notifyEmployee(existing.requesterEmployeeId, {
              kind: 'substitution.swap_declined',
              title: 'Class Swap Declined',
              body: `${existing.peerEmployee.firstName} ${existing.peerEmployee.lastName} declined your class swap proposal.`,
              link: '/substitution?view=swaps',
            })
            .catch(() => {});
        }
      }

      res.json({ data: updated });
    })
    .patch('/swaps/:id/review', ...canAssign, async (req, res) => {
      const actor = access(res);
      const id = uuid(req, 'id', 'Class swap request');
      const input = parse(hodReviewSchema, req.body);

      const existing = await prisma.classSwapRequest.findUnique({
        where: { id },
        include: swapInclude,
      });
      if (!existing) {
        throw new HttpError(404, 'NOT_FOUND', 'Class swap request not found.');
      }
      if (
        actor.scope === 'department' &&
        existing.departmentId !== actor.departmentId
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can only review swaps within your own department.',
        );
      }
      if (
        actor.employeeId === existing.requesterEmployeeId ||
        actor.employeeId === existing.peerEmployeeId
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You are part of this swap. Ask the Principal to decide it.',
        );
      }
      if (existing.status !== 'PENDING_HOD') {
        throw new HttpError(
          409,
          'CONFLICT',
          'This swap request is not awaiting HOD approval.',
        );
      }
      if (input.approve) {
        await assertSwapDates(
          [existing.requesterDate, existing.peerDate],
          existing.departmentId,
          calendar,
        );
      }

      const updated = await moveSwap(
        existing,
        {
          status: input.approve ? 'APPROVED' : 'REJECTED',
          hodNote: input.note ?? null,
          hodReviewedAt: new Date(),
          hodReviewedById: actor.userId,
        },
        {
          actorUserId: actor.userId,
          action: input.approve ? 'class_swap.approve' : 'class_swap.reject',
          ip: req.ip,
        },
        input.approve
          ? async (tx) => {
              const swap = await tx.classSwapRequest.findUniqueOrThrow({
                where: { id },
                select: swapPartiesSelect,
              });
              await assertSwapFree(tx, swap, ['APPROVED']);
            }
          : undefined,
      );

      if (notifier) {
        const title = input.approve
          ? 'Class Swap Approved'
          : 'Class Swap Rejected';
        const body = input.approve
          ? `Your mutual class swap (${existing.requesterEntry.subject.code} ↔ ${existing.peerEntry.subject.code}) has been approved.`
          : `Your mutual class swap was not approved${input.note ? `: ${input.note}` : '.'}`;
        await Promise.all([
          notifier
            .notifyEmployee(existing.requesterEmployeeId, {
              kind: 'substitution.swap_reviewed',
              title,
              body,
              link: '/substitution?view=swaps',
            })
            .catch(() => {}),
          notifier
            .notifyEmployee(existing.peerEmployeeId, {
              kind: 'substitution.swap_reviewed',
              title,
              body,
              link: '/substitution?view=swaps',
            })
            .catch(() => {}),
        ]);
      }

      res.json({ data: updated });
    })
    .patch('/swaps/:id/cancel', ...canRead, async (req, res) => {
      const actor = access(res);
      const id = uuid(req, 'id', 'Class swap request');
      const existing = await prisma.classSwapRequest.findUnique({
        where: { id },
      });
      if (!existing) {
        throw new HttpError(404, 'NOT_FOUND', 'Class swap request not found.');
      }
      if (existing.requesterEmployeeId !== actor.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only the requester can cancel this swap request.',
        );
      }
      if (
        existing.status !== 'PENDING_PEER' &&
        existing.status !== 'PENDING_HOD'
      ) {
        throw new HttpError(
          409,
          'CONFLICT',
          'Only pending swap requests can be cancelled.',
        );
      }

      const updated = await moveSwap(
        existing,
        { status: 'CANCELLED' },
        { actorUserId: actor.userId, action: 'class_swap.cancel', ip: req.ip },
      );
      res.json({ data: updated });
    });
}
