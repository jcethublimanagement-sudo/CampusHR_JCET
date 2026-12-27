import { writeAudit, type AuditEntry } from '../../common/audit.js';
import type {
  Prisma,
  PrismaClient,
  WorkCategory,
  WorkPriority,
  WorkStatus,
} from '../../generated/prisma/client.js';

export interface WorkAssignmentRecord {
  id: string;
  title: string;
  description: string;
  category: WorkCategory;
  priority: WorkPriority;
  status: WorkStatus;
  assignedById: string;
  assignedBy: {
    id: string;
    email: string;
    role?: { id: number; name: string };
    employee?: {
      id: string;
      firstName: string;
      lastName: string;
      department?: { id: number; name: string };
    } | null;
  };
  assignedToId: string;
  assignedTo: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
    departmentId: number;
    department?: { id: number; code: string; name: string };
    designation?: { id: number; name: string };
    phone: string | null;
    email: string;
  };
  dueDate: Date;
  attachmentUrl: string | null;
  attachmentName: string | null;
  submissionNotes: string | null;
  submissionAttachmentUrl: string | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  reviewFeedback: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

type Audit = Pick<AuditEntry, 'actorUserId' | 'action' | 'ip'>;

export interface WorkAssignmentRepository {
  findAssignmentById(id: string): Promise<WorkAssignmentRecord | null>;
  listAssignments(filters: {
    assignedToId?: string;
    assignedById?: string;
    departmentId?: number;
    status?: WorkStatus;
    priority?: WorkPriority;
    category?: WorkCategory;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ items: WorkAssignmentRecord[]; total: number }>;
  /** Gives the same work to each person: everyone gets it, or nobody. */
  createAssignments(
    data: {
      title: string;
      description: string;
      category: WorkCategory;
      priority: WorkPriority;
      assignedById: string;
      dueDate: Date;
      attachmentUrl?: string | null;
      attachmentName?: string | null;
    },
    assignedToIds: string[],
  ): Promise<WorkAssignmentRecord[]>;
  /** Changes the work only while its status is still `from`; null if not. */
  updateAssignment(
    id: string,
    from: WorkStatus,
    data: Partial<{
      status: WorkStatus;
      submissionNotes: string | null;
      submissionAttachmentUrl: string | null;
      submittedAt: Date | null;
      reviewedAt: Date | null;
      reviewFeedback: string | null;
      completedAt: Date | null;
    }>,
    audit?: Audit,
  ): Promise<WorkAssignmentRecord | null>;
  findEmployeeById(id: string): Promise<{
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
    departmentId: number;
    status: string;
  } | null>;
  countMetrics(options?: {
    assignedToId?: string;
    assignedById?: string;
    departmentId?: number;
  }): Promise<{
    assigned: number;
    inProgress: number;
    submitted: number;
    completed: number;
  }>;
}

const CLOSED: WorkStatus[] = ['COMPLETED', 'CANCELLED'];

const workSelect = {
  id: true,
  title: true,
  description: true,
  category: true,
  priority: true,
  status: true,
  assignedById: true,
  assignedBy: {
    select: {
      id: true,
      email: true,
      role: { select: { id: true, name: true } },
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
  assignedToId: true,
  assignedTo: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      departmentId: true,
      department: { select: { id: true, code: true, name: true } },
      designation: { select: { id: true, name: true } },
      phone: true,
      email: true,
    },
  },
  dueDate: true,
  attachmentUrl: true,
  attachmentName: true,
  submissionNotes: true,
  submissionAttachmentUrl: true,
  submittedAt: true,
  reviewedAt: true,
  reviewFeedback: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export function createWorkAssignmentRepository(
  prisma: PrismaClient,
): WorkAssignmentRepository {
  return {
    async findAssignmentById(id) {
      return prisma.workAssignment.findUnique({
        where: { id },
        select: workSelect,
      });
    },

    async listAssignments(filters) {
      const page = filters.page ?? 1;
      const pageSize = filters.pageSize ?? 20;
      const skip = (page - 1) * pageSize;

      const where: Prisma.WorkAssignmentWhereInput = {};
      if (filters.assignedToId) where.assignedToId = filters.assignedToId;
      if (filters.assignedById) where.assignedById = filters.assignedById;
      if (filters.status) where.status = filters.status;
      if (filters.priority) where.priority = filters.priority;
      if (filters.category) where.category = filters.category;
      if (filters.departmentId) {
        where.assignedTo = { departmentId: filters.departmentId };
      }
      if (filters.search) {
        where.OR = [
          { title: { contains: filters.search, mode: 'insensitive' } },
          { description: { contains: filters.search, mode: 'insensitive' } },
        ];
      }

      // Open work first: Prisma cannot sort by a group of statuses, so the page
      // is filled from open work and then from completed or cancelled work.
      const open = { AND: [where, { status: { notIn: CLOSED } }] };
      const closed = { AND: [where, { status: { in: CLOSED } }] };
      const find = (
        group: Prisma.WorkAssignmentWhereInput,
        from: number,
        take: number,
      ) =>
        prisma.workAssignment.findMany({
          where: group,
          select: workSelect,
          // The id keeps equal work in one order, so no page repeats it.
          orderBy: [{ priority: 'desc' }, { dueDate: 'asc' }, { id: 'asc' }],
          skip: from,
          take,
        });
      const [openItems, openTotal, total] = await Promise.all([
        find(open, skip, pageSize),
        prisma.workAssignment.count({ where: open }),
        prisma.workAssignment.count({ where }),
      ]);
      const space = pageSize - openItems.length;
      const items =
        space > 0
          ? [
              ...openItems,
              ...(await find(closed, Math.max(0, skip - openTotal), space)),
            ]
          : openItems;

      return { items, total };
    },

    async createAssignments(data, assignedToIds) {
      return prisma.$transaction(
        assignedToIds.map((assignedToId) =>
          prisma.workAssignment.create({
            data: { ...data, assignedToId, status: 'ASSIGNED' },
            select: workSelect,
          }),
        ),
      );
    },

    async updateAssignment(id, from, data, audit) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.workAssignment.updateMany({
          where: { id, status: from },
          data,
        });
        if (count === 0) return null;
        const saved = await tx.workAssignment.findUniqueOrThrow({
          where: { id },
          select: workSelect,
        });
        if (audit) {
          await writeAudit(tx, {
            ...audit,
            resource: 'work_assignment',
            resourceId: id,
            before: { status: from },
            after: { status: saved.status, assignedToId: saved.assignedToId },
          });
        }
        return saved;
      });
    },

    async findEmployeeById(id) {
      return prisma.employee.findUnique({
        where: { id },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          departmentId: true,
          status: true,
        },
      });
    },

    async countMetrics(options) {
      const where: Prisma.WorkAssignmentWhereInput = {};
      if (options?.assignedToId) where.assignedToId = options.assignedToId;
      if (options?.assignedById) where.assignedById = options.assignedById;
      if (options?.departmentId)
        where.assignedTo = { departmentId: options.departmentId };

      const [assigned, inProgress, submitted, completed] = await Promise.all([
        prisma.workAssignment.count({
          where: { ...where, status: 'ASSIGNED' },
        }),
        prisma.workAssignment.count({
          where: { ...where, status: 'IN_PROGRESS' },
        }),
        prisma.workAssignment.count({
          where: { ...where, status: 'SUBMITTED' },
        }),
        prisma.workAssignment.count({
          where: { ...where, status: 'COMPLETED' },
        }),
      ]);

      return { assigned, inProgress, submitted, completed };
    },
  };
}
