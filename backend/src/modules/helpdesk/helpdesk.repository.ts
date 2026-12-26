import { campusDay } from '../../common/campus-time.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type {
  HelpdeskCategory,
  HelpdeskPriority,
  HelpdeskStatus,
} from './helpdesk.schema.js';

export interface HelpdeskUserSummary {
  id: string;
  email: string;
  employeeId: string | null;
  name: string;
  departmentCode: string | null;
}

export interface HelpdeskCommentRecord {
  id: string;
  ticketId: string;
  authorId: string;
  author: HelpdeskUserSummary;
  body: string;
  isInternal: boolean;
  createdAt: Date;
}

export interface HelpdeskTicketRecord {
  id: string;
  ticketNumber: string;
  subject: string;
  description: string;
  category: HelpdeskCategory;
  priority: HelpdeskPriority;
  status: HelpdeskStatus;
  createdById: string;
  createdBy: HelpdeskUserSummary;
  assignedToId: string | null;
  assignedTo: HelpdeskUserSummary | null;
  resolutionNote: string | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  commentCount: number;
  comments?: HelpdeskCommentRecord[];
}

export interface HelpdeskSummary {
  open: number;
  inProgress: number;
  resolved: number;
  closed: number;
  total: number;
}

export interface HelpdeskRepository {
  list(filters: {
    createdById?: string;
    status?: HelpdeskStatus;
    category?: HelpdeskCategory;
    priority?: HelpdeskPriority;
    search?: string;
    /** Leaves internal notes out of the comment counts. */
    publicCommentsOnly?: boolean;
  }): Promise<{ tickets: HelpdeskTicketRecord[]; summary: HelpdeskSummary }>;
  findById(id: string): Promise<HelpdeskTicketRecord | null>;
  create(data: {
    subject: string;
    description: string;
    category: HelpdeskCategory;
    priority: HelpdeskPriority;
    createdById: string;
  }): Promise<HelpdeskTicketRecord>;
  update(
    id: string,
    data: {
      status?: HelpdeskStatus;
      priority?: HelpdeskPriority;
      assignedToId?: string | null;
      resolutionNote?: string | null;
      resolvedAt?: Date | null;
      closedAt?: Date | null;
    },
  ): Promise<HelpdeskTicketRecord>;
  /** `reopen` also opens the ticket again if it was resolved. */
  addComment(
    data: {
      ticketId: string;
      authorId: string;
      body: string;
      isInternal: boolean;
    },
    options: { reopen: boolean },
  ): Promise<{ comment: HelpdeskCommentRecord; isReopened: boolean }>;
  userExists(userId: string): Promise<boolean>;
}

const userSelect = {
  id: true,
  email: true,
  employeeId: true,
  employee: {
    select: {
      firstName: true,
      lastName: true,
      department: { select: { code: true } },
    },
  },
} as const;

type RawUser = {
  id: string;
  email: string;
  employeeId: string | null;
  employee: {
    firstName: string;
    lastName: string;
    department: { code: string } | null;
  } | null;
};

function mapUser(u: RawUser): HelpdeskUserSummary {
  const name = u.employee
    ? `${u.employee.firstName} ${u.employee.lastName}`.trim()
    : u.email;
  return {
    id: u.id,
    email: u.email,
    employeeId: u.employeeId,
    name,
    departmentCode: u.employee?.department?.code ?? null,
  };
}

export function createHelpdeskRepository(
  prisma: PrismaClient,
): HelpdeskRepository {
  return {
    async list(filters) {
      const baseScope = filters.createdById
        ? { createdById: filters.createdById }
        : {};

      const where = {
        ...baseScope,
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.category ? { category: filters.category } : {}),
        ...(filters.priority ? { priority: filters.priority } : {}),
        ...(filters.search
          ? {
              OR: [
                {
                  ticketNumber: {
                    contains: filters.search,
                    mode: 'insensitive' as const,
                  },
                },
                {
                  subject: {
                    contains: filters.search,
                    mode: 'insensitive' as const,
                  },
                },
                {
                  description: {
                    contains: filters.search,
                    mode: 'insensitive' as const,
                  },
                },
              ],
            }
          : {}),
      };

      const [rows, statusCounts] = await Promise.all([
        prisma.helpdeskTicket.findMany({
          where,
          include: {
            createdBy: { select: userSelect },
            assignedTo: { select: userSelect },
            _count: {
              select: {
                comments: filters.publicCommentsOnly
                  ? { where: { isInternal: false } }
                  : true,
              },
            },
          },
          orderBy: [{ createdAt: 'desc' }],
          take: 200,
        }),
        prisma.helpdeskTicket.groupBy({
          by: ['status'],
          where: baseScope,
          _count: { _all: true },
        }),
      ]);

      const summary: HelpdeskSummary = {
        open: 0,
        inProgress: 0,
        resolved: 0,
        closed: 0,
        total: 0,
      };
      for (const item of statusCounts) {
        const count = item._count._all;
        summary.total += count;
        if (item.status === 'OPEN') summary.open = count;
        else if (item.status === 'IN_PROGRESS') summary.inProgress = count;
        else if (item.status === 'RESOLVED') summary.resolved = count;
        else if (item.status === 'CLOSED') summary.closed = count;
      }

      return {
        tickets: rows.map((r) => ({
          id: r.id,
          ticketNumber: r.ticketNumber,
          subject: r.subject,
          description: r.description,
          category: r.category,
          priority: r.priority,
          status: r.status,
          createdById: r.createdById,
          createdBy: mapUser(r.createdBy),
          assignedToId: r.assignedToId,
          assignedTo: r.assignedTo ? mapUser(r.assignedTo) : null,
          resolutionNote: r.resolutionNote,
          resolvedAt: r.resolvedAt,
          closedAt: r.closedAt,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          commentCount: r._count.comments,
        })),
        summary,
      };
    },

    async findById(id) {
      const r = await prisma.helpdeskTicket.findUnique({
        where: { id },
        include: {
          createdBy: { select: userSelect },
          assignedTo: { select: userSelect },
          comments: {
            include: { author: { select: userSelect } },
            orderBy: { createdAt: 'asc' },
          },
        },
      });
      if (!r) return null;
      return {
        id: r.id,
        ticketNumber: r.ticketNumber,
        subject: r.subject,
        description: r.description,
        category: r.category,
        priority: r.priority,
        status: r.status,
        createdById: r.createdById,
        createdBy: mapUser(r.createdBy),
        assignedToId: r.assignedToId,
        assignedTo: r.assignedTo ? mapUser(r.assignedTo) : null,
        resolutionNote: r.resolutionNote,
        resolvedAt: r.resolvedAt,
        closedAt: r.closedAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        commentCount: r.comments.length,
        comments: r.comments.map((c) => ({
          id: c.id,
          ticketId: c.ticketId,
          authorId: c.authorId,
          author: mapUser(c.author),
          body: c.body,
          isInternal: c.isInternal,
          createdAt: c.createdAt,
        })),
      };
    },

    async create(data) {
      const year = campusDay().getUTCFullYear();
      const prefix = `HD-${year}-`;
      const existingCount = await prisma.helpdeskTicket.count({
        where: { ticketNumber: { startsWith: prefix } },
      });
      const seq = String(existingCount + 1).padStart(4, '0');
      const suffix = Math.random().toString(36).slice(2, 5).toUpperCase();
      const ticketNumber = `${prefix}${seq}-${suffix}`;

      const r = await prisma.helpdeskTicket.create({
        data: {
          ticketNumber,
          subject: data.subject,
          description: data.description,
          category: data.category,
          priority: data.priority,
          createdById: data.createdById,
        },
        include: {
          createdBy: { select: userSelect },
          assignedTo: { select: userSelect },
        },
      });

      return {
        id: r.id,
        ticketNumber: r.ticketNumber,
        subject: r.subject,
        description: r.description,
        category: r.category,
        priority: r.priority,
        status: r.status,
        createdById: r.createdById,
        createdBy: mapUser(r.createdBy),
        assignedToId: r.assignedToId,
        assignedTo: r.assignedTo ? mapUser(r.assignedTo) : null,
        resolutionNote: r.resolutionNote,
        resolvedAt: r.resolvedAt,
        closedAt: r.closedAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        commentCount: 0,
        comments: [],
      };
    },

    async update(id, data) {
      const r = await prisma.helpdeskTicket.update({
        where: { id },
        data,
        include: {
          createdBy: { select: userSelect },
          assignedTo: { select: userSelect },
          comments: {
            include: { author: { select: userSelect } },
            orderBy: { createdAt: 'asc' },
          },
        },
      });

      return {
        id: r.id,
        ticketNumber: r.ticketNumber,
        subject: r.subject,
        description: r.description,
        category: r.category,
        priority: r.priority,
        status: r.status,
        createdById: r.createdById,
        createdBy: mapUser(r.createdBy),
        assignedToId: r.assignedToId,
        assignedTo: r.assignedTo ? mapUser(r.assignedTo) : null,
        resolutionNote: r.resolutionNote,
        resolvedAt: r.resolvedAt,
        closedAt: r.closedAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        commentCount: r.comments.length,
        comments: r.comments.map((c) => ({
          id: c.id,
          ticketId: c.ticketId,
          authorId: c.authorId,
          author: mapUser(c.author),
          body: c.body,
          isInternal: c.isInternal,
          createdAt: c.createdAt,
        })),
      };
    },

    async addComment(data, { reopen }) {
      return prisma.$transaction(async (tx) => {
        const c = await tx.helpdeskComment.create({
          data,
          include: { author: { select: userSelect } },
        });
        const reopened = reopen
          ? await tx.helpdeskTicket.updateMany({
              where: { id: data.ticketId, status: 'RESOLVED' },
              data: { status: 'OPEN', resolvedAt: null },
            })
          : { count: 0 };
        return {
          comment: {
            id: c.id,
            ticketId: c.ticketId,
            authorId: c.authorId,
            author: mapUser(c.author),
            body: c.body,
            isInternal: c.isInternal,
            createdAt: c.createdAt,
          },
          isReopened: reopened.count === 1,
        };
      });
    },

    async userExists(userId) {
      const u = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      return Boolean(u);
    },
  };
}
