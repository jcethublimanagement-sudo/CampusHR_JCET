import type {
  CircularAudience,
  CircularCategory,
  CircularPriority,
  Prisma,
  PrismaClient,
  StaffCategory,
} from '../../generated/prisma/client.js';
import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import {
  audienceUsers,
  visibleCirculars,
  type CircularReader,
  type CircularTarget,
} from './circulars.audience.js';

type Audit = Pick<AuditEntry, 'actorUserId' | 'action' | 'ip'>;

export interface CircularRecord {
  id: string;
  circularNumber: string;
  title: string;
  content: string;
  category: CircularCategory;
  priority: CircularPriority;
  targetAudience: CircularAudience;
  targetDepartmentId: number | null;
  targetDepartment?: { id: number; code: string; name: string } | null;
  attachmentUrl: string | null;
  attachmentName: string | null;
  isPublished: boolean;
  publishedAt: Date;
  expiresAt: Date | null;
  createdById: string;
  createdBy?: {
    id: string;
    email: string;
    role?: { name: string };
    employee?: {
      id: string;
      firstName: string;
      lastName: string;
      department?: { id: number; name: string };
    } | null;
  };
  hasRead?: boolean;
  readAt?: Date | null;
  /** Whether the person asking may correct or withdraw it. */
  canManage?: boolean;
  /** Whether the person asking may see who has read it. */
  canSeeReads?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReadReceiptRecord {
  id: string;
  circularId: string;
  userId: string;
  readAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
  user: {
    id: string;
    email: string;
    employee?: {
      id: string;
      employeeCode: string;
      firstName: string;
      lastName: string;
      department?: { id: number; code: string; name: string };
      designation?: { id: number; name: string };
    } | null;
  };
}

export interface CircularRepository {
  findCircularById(id: string): Promise<CircularRecord | null>;
  /** The circular, if this reader may open it. */
  findVisibleCircular(
    id: string,
    reader: CircularReader,
    userId: string,
  ): Promise<CircularRecord | null>;
  findStaffType(userId: string): Promise<StaffCategory | null>;
  departmentExists(id: number): Promise<boolean>;
  listCirculars(
    filters: {
      category?: CircularCategory;
      priority?: CircularPriority;
      targetAudience?: CircularAudience;
      search?: string;
      reader: CircularReader;
      page?: number;
      pageSize?: number;
    },
    currentUserId?: string,
  ): Promise<{ items: CircularRecord[]; total: number }>;
  /** Saves the circular and its audit row together. */
  createCircular(
    data: {
      circularNumber: string;
      title: string;
      content: string;
      category: CircularCategory;
      priority: CircularPriority;
      targetAudience: CircularAudience;
      targetDepartmentId?: number | null;
      attachmentUrl?: string | null;
      attachmentName?: string | null;
      isPublished: boolean;
      expiresAt?: Date | null;
      createdById: string;
    },
    audit: Audit,
  ): Promise<CircularRecord>;
  /** The same for a change; 409 when `before` is no longer the latest. */
  updateCircular(
    before: CircularRecord,
    data: Partial<{
      title: string;
      content: string;
      category: CircularCategory;
      priority: CircularPriority;
      targetAudience: CircularAudience;
      targetDepartmentId: number | null;
      attachmentUrl: string | null;
      attachmentName: string | null;
      isPublished: boolean;
      expiresAt: Date | null;
    }>,
    audit: Audit,
  ): Promise<CircularRecord>;
  recordReadReceipt(
    circularId: string,
    userId: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<void>;
  /** Receipts of the people the circular is for; other readers are left out. */
  getReadReceipts(
    circular: CircularTarget & { id: string },
  ): Promise<ReadReceiptRecord[]>;
  countEligibleAudience(circular: CircularTarget): Promise<number>;
  getNextCircularNumber(): Promise<string>;
}

const circularSelect = {
  id: true,
  circularNumber: true,
  title: true,
  content: true,
  category: true,
  priority: true,
  targetAudience: true,
  targetDepartmentId: true,
  targetDepartment: { select: { id: true, code: true, name: true } },
  attachmentUrl: true,
  attachmentName: true,
  isPublished: true,
  publishedAt: true,
  expiresAt: true,
  createdById: true,
  createdBy: {
    select: {
      id: true,
      email: true,
      role: { select: { name: true } },
      employee: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          department: { select: { id: true, name: true } },
        },
      },
    },
  },
  createdAt: true,
  updatedAt: true,
} as const;

export function createCircularRepository(
  prisma: PrismaClient,
): CircularRepository {
  return {
    findCircularById(id) {
      return prisma.circular.findUnique({
        where: { id },
        select: circularSelect,
      });
    },

    async findVisibleCircular(id, reader, userId) {
      const circular = await prisma.circular.findFirst({
        where: { id, AND: visibleCirculars(reader) },
        select: {
          ...circularSelect,
          receipts: { where: { userId }, select: { readAt: true } },
        },
      });
      if (!circular) return null;
      const { receipts, ...rest } = circular;
      const readAt = receipts[0]?.readAt ?? null;
      return { ...rest, hasRead: readAt !== null, readAt };
    },

    async findStaffType(userId) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          employee: { select: { designation: { select: { category: true } } } },
        },
      });
      return user?.employee?.designation.category ?? null;
    },

    async departmentExists(id) {
      return (await prisma.department.count({ where: { id } })) > 0;
    },

    async listCirculars(filters, currentUserId) {
      const page = filters.page ?? 1;
      const pageSize = filters.pageSize ?? 20;
      const skip = (page - 1) * pageSize;

      const where: Prisma.CircularWhereInput = {
        AND: visibleCirculars(filters.reader),
      };

      if (filters.category) where.category = filters.category;
      if (filters.priority) where.priority = filters.priority;
      if (filters.targetAudience) where.targetAudience = filters.targetAudience;

      if (filters.search) {
        where.OR = [
          { title: { contains: filters.search, mode: 'insensitive' } },
          { circularNumber: { contains: filters.search, mode: 'insensitive' } },
          { content: { contains: filters.search, mode: 'insensitive' } },
        ];
      }

      const [items, total] = await Promise.all([
        prisma.circular.findMany({
          where,
          select: circularSelect,
          orderBy: { publishedAt: 'desc' },
          skip,
          take: pageSize,
        }),
        prisma.circular.count({ where }),
      ]);

      // If currentUserId provided, batch query which ones they have read
      let readCircularIds = new Set<string>();
      if (currentUserId && items.length > 0) {
        const receipts = await prisma.circularReadReceipt.findMany({
          where: {
            userId: currentUserId,
            circularId: { in: items.map((i) => i.id) },
          },
          select: { circularId: true },
        });
        readCircularIds = new Set(receipts.map((r) => r.circularId));
      }

      return {
        items: items.map((i) => ({
          ...i,
          hasRead: readCircularIds.has(i.id),
        })),
        total,
      };
    },

    createCircular(data, audit) {
      return prisma.$transaction(async (tx) => {
        const saved = await tx.circular.create({
          data,
          select: circularSelect,
        });
        await writeAudit(tx, {
          ...audit,
          resource: 'circular',
          resourceId: saved.id,
          after: saved,
        });
        return saved;
      });
    },

    updateCircular(before, data, audit) {
      return prisma.$transaction(async (tx) => {
        const saved = await tx.circular
          .update({
            // Only while it is as we read it, so `before` is true.
            where: { id: before.id, updatedAt: before.updatedAt },
            data,
            select: circularSelect,
          })
          .catch((error: unknown) => {
            throw (error as { code?: string }).code === 'P2025'
              ? new HttpError(
                  409,
                  'CIRCULAR_CHANGED',
                  'Someone else changed this circular at the same time. Refresh and try again.',
                )
              : error;
          });
        await writeAudit(tx, {
          ...audit,
          resource: 'circular',
          resourceId: saved.id,
          before,
          after: saved,
        });
        return saved;
      });
    },

    async recordReadReceipt(circularId, userId, meta) {
      await prisma.circularReadReceipt.upsert({
        where: {
          circularId_userId: { circularId, userId },
        },
        create: {
          circularId,
          userId,
          readAt: new Date(),
          ipAddress: meta?.ipAddress ?? null,
          userAgent: meta?.userAgent ?? null,
        },
        update: {},
      });
    },

    async getReadReceipts(circular) {
      return prisma.circularReadReceipt.findMany({
        where: { circularId: circular.id, user: audienceUsers(circular) },
        select: {
          id: true,
          circularId: true,
          userId: true,
          readAt: true,
          ipAddress: true,
          userAgent: true,
          user: {
            select: {
              id: true,
              email: true,
              employee: {
                select: {
                  id: true,
                  employeeCode: true,
                  firstName: true,
                  lastName: true,
                  department: { select: { id: true, code: true, name: true } },
                  designation: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
        orderBy: { readAt: 'desc' },
      });
    },

    countEligibleAudience(circular) {
      return prisma.user.count({ where: audienceUsers(circular) });
    },

    async getNextCircularNumber() {
      const year = campusDay().getUTCFullYear();
      const prefix = `JCET/CIR/${year}/`;
      const count = await prisma.circular.count({
        where: { circularNumber: { startsWith: prefix } },
      });
      const nextNum = String(count + 1).padStart(3, '0');
      return `${prefix}${nextNum}`;
    },
  };
}
