import { campusDay } from '../../common/campus-time.js';
import { escapeCsvCell } from '../../common/csv.js';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import type { Access } from '../auth/auth.service.js';
import { optionalHttpsLink } from '../https-link.js';
import { saveWithNextNumber } from '../number-taken.js';
import type { GroupNotifier } from '../notifications/notifications.service.js';
import {
  audienceUsers,
  canChangeCircular,
  canManageCircular,
  isLive,
  type CircularReader,
  type CircularTarget,
} from './circulars.audience.js';
import {
  createCircularSchema,
  queryCircularsSchema,
  updateCircularSchema,
  type CreateCircularInput,
  type QueryCircularsInput,
  type UpdateCircularInput,
} from './circulars.schema.js';
import type {
  CircularRecord,
  CircularRepository,
  ReadReceiptRecord,
} from './circulars.repository.js';

export interface CircularCompliance {
  circular: CircularRecord;
  eligibleCount: number;
  readCount: number;
  compliancePercentage: number;
  receipts: ReadReceiptRecord[];
}

export interface CircularService {
  listCirculars(
    access: Access,
    query: QueryCircularsInput,
  ): Promise<{ items: CircularRecord[]; total: number }>;
  findCircular(
    access: Access,
    id: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<CircularRecord>;
  createCircular(
    access: Access,
    input: CreateCircularInput,
    ip?: string,
  ): Promise<CircularRecord>;
  updateCircular(
    access: Access,
    id: string,
    input: UpdateCircularInput,
    ip?: string,
  ): Promise<CircularRecord>;
  acknowledgeRead(
    access: Access,
    id: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<{ acknowledged: boolean }>;
  getCompliance(access: Access, id: string): Promise<CircularCompliance>;
  exportReceiptsCsv(access: Access, id: string): Promise<string>;
}

const notFound = () => new HttpError(404, 'NOT_FOUND', 'Circular not found.');

const isUrgent = (circular: CircularRecord) =>
  circular.priority === 'URGENT' || circular.category === 'URGENT';

export function createCircularService(
  repo: CircularRepository,
  notifier?: GroupNotifier,
): CircularService {
  const readerOf = async (access: Access): Promise<CircularReader> => ({
    scope: access.scope,
    departmentId: access.departmentId,
    staffType: await repo.findStaffType(access.userId),
  });

  const present = (access: Access, circular: CircularRecord) => ({
    ...circular,
    canManage: canChangeCircular(access, circular),
    canSeeReads: canManageCircular(access, circular),
  });

  async function findManaged(access: Access, id: string) {
    const circular = await repo.findCircularById(id);
    if (!circular) throw notFound();
    if (!canManageCircular(access, circular)) {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'You can only manage circulars sent to your own department.',
      );
    }
    return circular;
  }

  async function assertTarget(access: Access, target: CircularTarget) {
    if (!canManageCircular(access, target)) {
      throw new HttpError(
        403,
        'FORBIDDEN',
        access.scope === 'department'
          ? 'HODs can only publish circulars to their own department.'
          : 'Faculty and staff cannot publish official circulars.',
      );
    }
    if (
      target.targetAudience === 'DEPARTMENT' &&
      (target.targetDepartmentId === null ||
        !(await repo.departmentExists(target.targetDepartmentId)))
    ) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        'Choose a valid department.',
      );
    }
  }

  function expiryDate(value: string): Date {
    const lastDay = campusDay(value);
    if (lastDay < campusDay()) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        'The last day must be today or later.',
      );
    }
    return lastDay;
  }

  /** Alerts everyone the circular is for, except the person who sent it. */
  async function tellAudience(
    access: Access,
    circular: CircularRecord,
    isCorrection = false,
  ) {
    if (!notifier || !isLive(circular)) return;
    const prefix = `${isUrgent(circular) ? '[URGENT] ' : ''}${isCorrection ? 'Corrected: ' : ''}`;
    await notifier.notifyUsers(
      { AND: [audienceUsers(circular), { id: { not: access.userId } }] },
      {
        kind: isCorrection ? 'circular.corrected' : 'circular.published',
        title: `${prefix}${circular.circularNumber}: ${circular.title}`,
        body:
          circular.content.slice(0, 150) +
          (circular.content.length > 150 ? '...' : ''),
        link: '/circulars',
      },
      { email: isUrgent(circular) },
    );
  }

  return {
    async listCirculars(access, rawQuery) {
      const query = queryCircularsSchema.parse(rawQuery);
      const { items, total } = await repo.listCirculars(
        { ...query, reader: await readerOf(access) },
        access.userId,
      );
      return { items: items.map((item) => present(access, item)), total };
    },

    async findCircular(access, id, meta) {
      const circular = await repo.findVisibleCircular(
        id,
        await readerOf(access),
        access.userId,
      );
      if (!circular) throw notFound();
      if (circular.hasRead) return present(access, circular);
      try {
        await repo.recordReadReceipt(id, access.userId, meta);
      } catch (error) {
        console.error('Circular read receipt was not saved.', error);
        return present(access, circular);
      }
      return present(access, {
        ...circular,
        hasRead: true,
        readAt: new Date(),
      });
    },

    async createCircular(access, rawInput, ip) {
      const input = createCircularSchema.parse(rawInput);
      const target = {
        targetAudience: input.targetAudience,
        targetDepartmentId:
          input.targetAudience === 'DEPARTMENT'
            ? (input.targetDepartmentId ?? null)
            : null,
      };
      await assertTarget(access, target);
      const expiresAt = input.expiresAt ? expiryDate(input.expiresAt) : null;

      const circular = await saveWithNextNumber(async () =>
        repo.createCircular(
          {
            circularNumber: await repo.getNextCircularNumber(),
            title: input.title,
            content: input.content,
            category: input.category,
            priority: input.priority,
            ...target,
            attachmentUrl: input.attachmentUrl ?? null,
            attachmentName: input.attachmentName ?? null,
            isPublished: input.isPublished,
            expiresAt,
            createdById: access.userId,
          },
          { actorUserId: access.userId, action: 'circular.create', ip },
        ),
      );
      await tellAudience(access, circular);
      return present(access, circular);
    },

    async updateCircular(access, id, rawInput, ip) {
      const input = updateCircularSchema.parse(rawInput);
      const existing = await findManaged(access, id);
      if (!canChangeCircular(access, existing)) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can only correct or withdraw circulars sent by your own department.',
        );
      }
      const targetAudience = input.targetAudience ?? existing.targetAudience;
      const target = {
        targetAudience,
        targetDepartmentId:
          targetAudience !== 'DEPARTMENT'
            ? null
            : input.targetDepartmentId === undefined
              ? existing.targetDepartmentId
              : input.targetDepartmentId,
      };
      const isTargetChanged =
        target.targetAudience !== existing.targetAudience ||
        target.targetDepartmentId !== existing.targetDepartmentId;
      if (isTargetChanged) await assertTarget(access, target);

      const oldLastDay = existing.expiresAt?.toISOString().slice(0, 10);
      const expiresAt =
        input.expiresAt && input.expiresAt !== oldLastDay
          ? expiryDate(input.expiresAt)
          : input.expiresAt === null
            ? null
            : undefined;

      // The form sends the saved link back; an old http one may stay.
      const attachmentUrl =
        input.attachmentUrl === existing.attachmentUrl
          ? undefined
          : parse(optionalHttpsLink, input.attachmentUrl);

      const updated = await repo.updateCircular(
        existing,
        {
          title: input.title,
          content: input.content,
          category: input.category,
          priority: input.priority,
          ...target,
          attachmentUrl,
          attachmentName: input.attachmentName,
          isPublished: input.isPublished,
          expiresAt,
        },
        {
          actorUserId: access.userId,
          action:
            existing.isPublished && input.isPublished === false
              ? 'circular.withdraw'
              : 'circular.update',
          ip,
        },
      );
      await tellAudience(access, updated, existing.isPublished);
      return present(access, updated);
    },

    async acknowledgeRead(access, id, meta) {
      const circular = await repo.findVisibleCircular(
        id,
        await readerOf(access),
        access.userId,
      );
      if (!circular) throw notFound();
      await repo.recordReadReceipt(id, access.userId, meta);
      return { acknowledged: true };
    },

    async getCompliance(access, id) {
      const circular = await findManaged(access, id);
      const [receipts, eligibleCount] = await Promise.all([
        repo.getReadReceipts(circular),
        repo.countEligibleAudience(circular),
      ]);

      const readCount = receipts.length;
      const compliancePercentage =
        eligibleCount > 0 ? Math.round((readCount / eligibleCount) * 100) : 100;

      return {
        circular,
        eligibleCount,
        readCount,
        compliancePercentage,
        receipts,
      };
    },

    async exportReceiptsCsv(access, id) {
      const compliance = await this.getCompliance(access, id);
      const rows = [
        [
          'Circular Number',
          'Title',
          'Category',
          'Target Audience',
          'Total Eligible Audience',
          'Total Acknowledged Readers',
          'Compliance %',
        ],
        [
          compliance.circular.circularNumber,
          compliance.circular.title,
          compliance.circular.category,
          compliance.circular.targetAudience,
          compliance.eligibleCount,
          compliance.readCount,
          `${compliance.compliancePercentage}%`,
        ],
        [],
        [
          'Employee Code',
          'Faculty / Staff Name',
          'Department',
          'Designation',
          'Email',
          'Read Timestamp',
          'IP Address',
        ],
      ];

      for (const r of compliance.receipts) {
        rows.push([
          r.user.employee?.employeeCode ?? 'SYSTEM',
          r.user.employee
            ? `${r.user.employee.firstName} ${r.user.employee.lastName}`
            : r.user.email,
          r.user.employee?.department?.name ?? 'Administrative Staff',
          r.user.employee?.designation?.name ?? 'Staff',
          r.user.email,
          new Date(r.readAt).toISOString(),
          r.ipAddress ?? '',
        ]);
      }

      return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    },
  };
}
