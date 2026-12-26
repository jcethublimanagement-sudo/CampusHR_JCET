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
  ): Promise<WorkAssignmentRecord>;
}

export function createWorkAssignmentService(
  repo: WorkAssignmentRepository,
  notifier?: Notifier & GroupNotifier,
): WorkAssignmentService {
  const isOwnDepartment = (access: Access, assignment: WorkAssignmentRecord) =>
    access.departmentId !== null &&
    assignment.assignedTo.departmentId === access.departmentId;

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

      const dueDate = new Date(input.dueDate);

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

      const createdAssignments: WorkAssignmentRecord[] = [];
      for (const employeeId of input.assignedToIds) {
        createdAssignments.push(
          await repo.createAssignment({
            title: input.title,
            description: input.description,
            category: input.category,
            priority: input.priority,
            assignedById: access.userId,
            assignedToId: employeeId,
            dueDate,
            attachmentUrl: input.attachmentUrl ?? null,
            attachmentName: input.attachmentName ?? null,
          }),
        );
      }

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

      const updateData: Parameters<typeof repo.updateAssignment>[1] = {
        status: input.status,
      };

      if (input.status === 'SUBMITTED') {
        updateData.submissionNotes = input.submissionNotes ?? null;
        updateData.submissionAttachmentUrl =
          input.submissionAttachmentUrl ?? null;
        updateData.submittedAt = new Date();
      }

      const updated = await repo.updateAssignment(id, updateData);

      // Notify the assigner when work is submitted
      if (input.status === 'SUBMITTED' && notifier) {
        const assignerEmpId = assignment.assignedBy.employee?.id;
        if (assignerEmpId) {
          await notifier.notifyEmployee(assignerEmpId, {
            kind: 'work.submitted',
            title: 'Work Submitted for Review',
            body: `${assignment.assignedTo.firstName} ${assignment.assignedTo.lastName} has submitted work for "${assignment.title}".`,
            link: `/work-assignments?assignment=${id}`,
          });
        }
      }

      return updated;
    },

    async reviewAssignment(access, id, rawInput) {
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
      const updated = await repo.updateAssignment(id, {
        status: isApprove ? 'COMPLETED' : 'IN_PROGRESS',
        reviewedAt: new Date(),
        completedAt: isApprove ? new Date() : null,
        reviewFeedback: input.feedback ?? null,
      });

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
  };
}
