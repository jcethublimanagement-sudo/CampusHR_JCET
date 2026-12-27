import { Router, type Response } from 'express';
import { writeAudit } from '../../common/audit.js';
import { parse } from '../../common/validate.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { requireAuth, requirePermission } from '../../middleware/auth.js';
import type { Access, AuthService } from '../auth/auth.service.js';
import type { NotificationPrefs } from '../notifications/notifications.service.js';
import {
  DEFAULT_INSTITUTION_SETTINGS,
  institutionSettingsSchema,
  type InstitutionSettings,
} from './settings.schema.js';

const access = (res: Response) => res.locals.access as Access;

export async function readNotificationPrefs(
  prisma: PrismaClient,
): Promise<NotificationPrefs> {
  const row = await prisma.institutionConfig.findUnique({
    where: { id: 'default' },
  });
  const parsed = row ? institutionSettingsSchema.safeParse(row.settings) : null;
  const data =
    parsed && parsed.success ? parsed.data : DEFAULT_INSTITUTION_SETTINGS;
  return {
    emailAlerts: data.notifications.emailAlerts,
    inAppNotifications: data.notifications.inAppNotifications,
  };
}

export function createSettingsRouter(auth: AuthService, prisma: PrismaClient) {
  const canManage = requirePermission(auth, 'settings.manage');

  return Router()
    .get('/', requireAuth(auth), async (_req, res) => {
      const [row, designations, activeYear] = await Promise.all([
        prisma.institutionConfig.findUnique({ where: { id: 'default' } }),
        prisma.designation
          .findMany({
            where: { category: 'TEACHING' },
            select: {
              id: true,
              name: true,
              workload: { select: { minHours: true, maxHours: true } },
            },
          })
          .catch(() => []),
        prisma.academicYear
          .findFirst({
            where: { isCurrent: true },
            select: {
              name: true,
              semesters: {
                orderBy: { startDate: 'desc' },
                select: { name: true, isCurrent: true },
              },
            },
          })
          .catch(() => null),
      ]);

      const parsed = row
        ? institutionSettingsSchema.safeParse(row.settings)
        : null;
      const base: InstitutionSettings =
        parsed && parsed.success ? parsed.data : DEFAULT_INSTITUTION_SETTINGS;

      const byName = new Map(
        designations.map((d) => [d.name.toLowerCase(), d.workload?.maxHours]),
      );
      const activeSemester = activeYear?.semesters.find(
        (semester) => semester.isCurrent,
      )?.name;

      const data: InstitutionSettings = {
        ...base,
        general: {
          ...base.general,
          academicYear: activeYear?.name ?? base.general.academicYear,
          currentSemester: activeSemester ?? base.general.currentSemester,
        },
        hrRules: {
          ...base.hrRules,
          workloadAssistantProf:
            byName.get('assistant professor') ??
            base.hrRules.workloadAssistantProf,
          workloadAssociateProf:
            byName.get('associate professor') ??
            base.hrRules.workloadAssociateProf,
          workloadProfessor:
            byName.get('professor') ?? base.hrRules.workloadProfessor,
        },
      };

      res.json({
        data,
        updatedAt: row?.updatedAt ?? null,
      });
    })
    .patch('/', ...canManage, async (req, res) => {
      const input = parse(institutionSettingsSchema, req.body);
      const actor = access(res);

      const targetCaps: Record<string, number> = {
        'assistant professor': input.hrRules.workloadAssistantProf,
        'associate professor': input.hrRules.workloadAssociateProf,
        professor: input.hrRules.workloadProfessor,
      };

      const saved = await prisma.$transaction(async (tx) => {
        const before = await tx.institutionConfig.findUnique({
          where: { id: 'default' },
        });
        const config = await tx.institutionConfig.upsert({
          where: { id: 'default' },
          create: {
            id: 'default',
            settings: input,
            updatedById: actor.userId,
          },
          update: {
            settings: input,
            updatedById: actor.userId,
          },
        });

        const designations = await tx.designation.findMany({
          where: { category: 'TEACHING' },
          select: {
            id: true,
            name: true,
            workload: { select: { minHours: true, maxHours: true } },
          },
        });
        const oldLimits: Record<string, unknown> = {};
        const newLimits: Record<string, unknown> = {};
        for (const { id, name, workload } of designations) {
          const maxHours = targetCaps[name.toLowerCase()];
          // Untouched caps keep whatever band the Workload page set.
          if (maxHours === undefined || maxHours === workload?.maxHours)
            continue;
          const minHours = Math.min(
            workload?.minHours ?? Math.max(4, maxHours - 4),
            maxHours,
          );
          await tx.workloadThreshold.upsert({
            where: { designationId: id },
            update: { minHours, maxHours },
            create: { designationId: id, minHours, maxHours },
          });
          oldLimits[name] = workload;
          newLimits[name] = { minHours, maxHours };
        }

        await writeAudit(tx, {
          actorUserId: actor.userId,
          action: 'settings.update',
          resource: 'InstitutionConfig',
          resourceId: 'default',
          ip: req.ip,
          before: { settings: before?.settings ?? null, limits: oldLimits },
          after: { settings: input, limits: newLimits },
        });
        return config;
      });

      res.json({
        data: input,
        updatedAt: saved.updatedAt,
      });
    });
}
