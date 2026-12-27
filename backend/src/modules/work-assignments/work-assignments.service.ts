import { campusDay, campusTime } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import type { Access } from '../auth/auth.service.js';
import type {
  GroupNotifier,
  Notifier,
} from '../notifications/notifications.service.js';
import {
  createWorkAssignmentSchema,
  queryWorkSchema,
  reviewWorkSchema,
  updateWorkStatusSchema,
  type CreateWorkAssignmentInput,
  type QueryWorkInput,
  type ReviewWorkInput,
  type UpdateWorkStatusInput,
} from './work-assignments.schema.js';
import type {
  WorkAssignmentRecord,
  WorkAssignmentRepository,
} from './work-assignments.repository.js';

export interface WorkAssignmentMetrics {
  assigned: number;
  inProgress: number;
  submitted: number;
  completed: number;
}

export interface WorkAssignmentService {
  createAssignments(
    access: Access,
    rawInput: CreateWorkAssignmentInput,
  ): Promise<WorkAssignmentRecord[]>;
  listAssignments(
    access: Access,
    rawQuery: QueryWorkInput,
  ): Promise<{
    items: WorkAssignmentRecord[];
    total: number;
    metrics: WorkAssignmentMetrics;
  }>;
  findAssignment(access: Access, id: string): Promise<WorkAssignmentRecord>;
  updateStatus(
    access: Access,
    id: string,
    rawInput: UpdateWorkStatusInput,
  ): Promise<WorkAssignmentRecord>;
  reviewAssignment(
    access: Access,
    id: string,
    rawInput: ReviewWorkInput,
    ip?: string,
  ): Promise<WorkAssignmentRecord>;
  cancelAssignment(
    access: Access,
    id: string,
    ip?: string,
  ): Promise<WorkAssignmentRecord>;
}

const OPEN_STATUSES: WorkAssignmentRecord['status'][] = [
  'ASSIGNED',
  'IN_PROGRESS',
];

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function createWorkAssignmentService(
  repo: WorkAssignmentRepository,
  notifier?: Notifier & GroupNotifier,
): WorkAssignmentService {
  const isOwnDepartment = (access: Access, assignment: WorkAssignmentRecord) =>
    access.departmentId !== null &&
    assignment.assignedTo.departmentId === access.departmentId;

  /** Saves the change unless someone else changed the status first. */
  async function change(
    assignment: WorkAssignmentRecord,
    data: Parameters<typeof repo.updateAssignment>[2],
    audit?: Parameters<typeof repo.updateAssignment>[3],
  ) {
    const updated = await repo.updateAssignment(
      assignment.id,
      assignment.status,
      data,
      audit,
    );
    if (!updated) {
      throw new HttpError(
        409,
        'CONFLICT',
        'This work has changed. Refresh and try again.',
      );
    }
    return updated;
  }

  return {
    async createAssignments(access, rawInput) {
      const input = createWorkAssignmentSchema.parse(rawInput);
      if (access.scope === 'own') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Faculty cannot delegate official work to colleagues.',
        );
      }

      // A date alone (the mobile app) means until the end of that day in IST.
      const dueDate = DATE_ONLY.test(input.dueDate)
        ? campusTime(campusDay(input.dueDate), '23:59')
        : new Date(input.dueDate);
      // By day, not time: something due today can still be given out.
      if (campusDay(dueDate) < campusDay()) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Choose a due date of today or later.',
        );
      }

      // Check everyone first, so a refusal never leaves half the list assigned.
      for (const employeeId of input.assignedToIds) {
        const emp = await repo.findEmployeeById(employeeId);
        if (!emp || emp.status !== 'ACTIVE') {
          throw new HttpError(
            404,
            'NOT_FOUND',
            'One of the people you chose is not on the current staff list.',
          );
        }

        // HOD scope check
        if (
          access.scope === 'department' &&
          emp.departmentId !== access.departmentId
        ) {
          throw new HttpError(
            403,
            'FORBIDDEN',
            'You can only assign work to staff in your own department.',
          );
        }
      }

      const createdAssignments = await repo.createAssignments(
        {
          title: input.title,
          description: input.description,
          category: input.category,
          priority: input.priority,
          assignedById: access.userId,
          dueDate,
          attachmentUrl: input.attachmentUrl ?? null,
          attachmentName: input.attachmentName ?? null,
        },
        input.assignedToIds,
      );

      if (notifier) {
        const priorityTag =
          input.priority === 'URGENT'
            ? '🚨 [URGENT] '
            : input.priority === 'HIGH'
              ? '⚡ '
              : '';
        const dueStr = dueDate.toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          timeZone: 'Asia/Kolkata',
        });
        await notifier.notifyEmployees(
          createdAssignments.map((assignment) => ({
            employeeId: assignment.assignedToId,
            kind: 'work.assigned',
            title: `${priorityTag}New Work Assignment: ${input.title}`,
            body: `You have been assigned official work due by ${dueStr}. Tap to review instructions.`,
            link: `/work-assignments?assignment=${assignment.id}`,
          })),
        );
      }

      return createdAssignments;
    },

    async listAssignments(access, rawQuery) {
      const query = queryWorkSchema.parse(rawQuery);
      const filters: Parameters<typeof repo.listAssignments>[0] = {
        status: query.status,
        priority: query.priority,
        category: query.category,
        search: query.search,
        page: query.page,
        pageSize: query.pageSize,
      };

      const noAssignments = {
        items: [],
        total: 0,
        metrics: { assigned: 0, inProgress: 0, submitted: 0, completed: 0 },
      };
      if (
        query.view === 'assigned-to-me' ||
        (query.view === 'all' && access.scope === 'own')
      ) {
        if (!access.employeeId) return noAssignments;
        filters.assignedToId = access.employeeId;
      } else if (query.view === 'assigned-by-me') {
        filters.assignedById = access.userId;
      } else if (access.scope === 'department') {
        if (!access.departmentId) return noAssignments;
        filters.departmentId = access.departmentId;
      }

      const [result, metrics] = await Promise.all([
        repo.listAssignments(filters),
        repo.countMetrics({
          assignedToId: filters.assignedToId,
          assignedById: filters.assignedById,
          departmentId: filters.departmentId,
        }),
      ]);

      return {
        items: result.items,
        total: result.total,
        metrics,
      };
    },

    async findAssignment(access, id) {
      const assignment = await repo.findAssignmentById(id);
      if (!assignment) {
        throw new HttpError(404, 'NOT_FOUND', 'Work assignment not found.');
      }

      const isMine =
        assignment.assignedToId === access.employeeId ||
        assignment.assignedById === access.userId;
      if (
        access.scope !== 'all' &&
        !isMine &&
        !(access.scope === 'department' && isOwnDepartment(access, assignment))
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You are not authorized to view this work assignment.',
        );
      }

      return assignment;
    },

    async updateStatus(access, id, rawInput) {
      const input = updateWorkStatusSchema.parse(rawInput);
      const assignment = await repo.findAssignmentById(id);
      if (!assignment) {
        throw new HttpError(404, 'NOT_FOUND', 'Work assignment not found.');
      }

      // Only the assigned faculty or admin can update status
      if (
        access.scope === 'own' &&
        assignment.assignedToId !== access.employeeId
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only the assigned faculty can update task progress.',
        );
      }
      if (
        access.scope === 'department' &&
        assignment.assignedToId !== access.employeeId &&
        !isOwnDepartment(access, assignment)
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can only update work in your own department.',
        );
      }

      if (
        input.status === 'SUBMITTED' &&
        assignment.assignedToId !== access.employeeId
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only the person given this work can submit it.',
        );
      }
      if (!OPEN_STATUSES.includes(assignment.status)) {
        throw new HttpError(
          409,
          'CONFLICT',
          'This work was already submitted, completed or cancelled.',
        );
      }

      const updateData: Parameters<typeof repo.updateAssignment>[2] = {
        status: input.status,
      };

      if (input.status === 'SUBMITTED') {
        updateData.submissionNotes = input.submissionNotes ?? null;
        updateData.submissionAttachmentUrl =
          input.submissionAttachmentUrl ?? null;
        updateData.submittedAt = new Date();
      }

      const updated = await change(assignment, updateData);

      // Notify the assigner when work is submitted
      if (input.status === 'SUBMITTED' && notifier) {
        // By login: an admin who assigns work may have no staff record.
        await notifier.notifyUsers(
          { id: assignment.assignedById, status: 'ACTIVE' },
          {
            kind: 'work.submitted',
            title: 'Work Submitted for Review',
            body: `${assignment.assignedTo.firstName} ${assignment.assignedTo.lastName} has submitted work for "${assignment.title}".`,
            link: `/work-assignments?assignment=${id}`,
          },
        );
      }

      return updated;
    },

    async reviewAssignment(access, id, rawInput, ip) {
      const input = reviewWorkSchema.parse(rawInput);
      const assignment = await repo.findAssignmentById(id);
      if (!assignment) {
        throw new HttpError(404, 'NOT_FOUND', 'Work assignment not found.');
      }

      if (assignment.assignedToId === access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Someone else has to review your own work.',
        );
      }
      // Reviewer must be assigner or admin
      if (access.scope === 'own' && assignment.assignedById !== access.userId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only the assigner or administrator can review completed work.',
        );
      }
      if (
        access.scope === 'department' &&
        !isOwnDepartment(access, assignment)
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can only review work in your own department.',
        );
      }

      if (assignment.status !== 'SUBMITTED') {
        throw new HttpError(
          409,
          'CONFLICT',
          'This work is not waiting for review.',
        );
      }

      const isApprove = input.decision === 'APPROVE';
      const updated = await change(
        assignment,
        {
          status: isApprove ? 'COMPLETED' : 'IN_PROGRESS',
          reviewedAt: new Date(),
          completedAt: isApprove ? new Date() : null,
          reviewFeedback: input.feedback ?? null,
        },
        {
          actorUserId: access.userId,
          action: isApprove
            ? 'work_assignment.approve'
            : 'work_assignment.request_revision',
          ip,
        },
      );

      if (notifier) {
        await notifier.notifyEmployee(assignment.assignedToId, {
          kind: isApprove ? 'work.approved' : 'work.revision_requested',
          title: isApprove
            ? 'Work Assignment Completed & Approved'
            : 'Work Revision Requested',
          body: isApprove
            ? `Your work on "${assignment.title}" has been approved.`
            : `Feedback on "${assignment.title}": ${input.feedback || 'Please revise and resubmit.'}`,
          link: `/work-assignments?assignment=${id}`,
        });
      }

      return updated;
    },

    async cancelAssignment(access, id, ip) {
      const assignment = await repo.findAssignmentById(id);
      if (!assignment) {
        throw new HttpError(404, 'NOT_FOUND', 'Work assignment not found.');
      }
      const isAssigner = assignment.assignedById === access.userId;
      const isOwnWork = assignment.assignedToId === access.employeeId;
      if (!isAssigner && (access.scope !== 'all' || isOwnWork)) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only the person who gave this work can cancel it.',
        );
      }
      if (
        assignment.status === 'COMPLETED' ||
        assignment.status === 'CANCELLED'
      ) {
        throw new HttpError(
          409,
          'CONFLICT',
          'This work was already completed or cancelled.',
        );
      }

      const cancelled = await change(
        assignment,
        { status: 'CANCELLED' },
        {
          actorUserId: access.userId,
          action: 'work_assignment.cancel',
          ip,
        },
      );
      await notifier?.notifyEmployee(assignment.assignedToId, {
        kind: 'work.cancelled',
        title: 'Work Cancelled',
        body: `You no longer need to do "${assignment.title}".`,
        link: `/work-assignments?assignment=${id}`,
      });
      return cancelled;
    },
  };
}
