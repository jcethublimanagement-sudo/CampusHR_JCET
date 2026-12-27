import { HttpError } from '../../common/http-error.js';
import type { Access } from '../auth/auth.service.js';
import type { Notifier } from '../notifications/notifications.service.js';
import type {
  HelpdeskCommentRecord,
  HelpdeskRepository,
  HelpdeskSummary,
  HelpdeskTicketRecord,
} from './helpdesk.repository.js';
import type {
  CreateCommentInput,
  CreateTicketInput,
  ListTicketsQuery,
  UpdateTicketInput,
} from './helpdesk.schema.js';

export interface HelpdeskService {
  list(
    access: Access,
    isManager: boolean,
    query: ListTicketsQuery,
  ): Promise<{ tickets: HelpdeskTicketRecord[]; summary: HelpdeskSummary }>;
  get(
    access: Access,
    isManager: boolean,
    id: string,
  ): Promise<HelpdeskTicketRecord>;
  create(
    access: Access,
    input: CreateTicketInput,
  ): Promise<HelpdeskTicketRecord>;
  update(
    access: Access,
    isManager: boolean,
    id: string,
    input: UpdateTicketInput,
  ): Promise<HelpdeskTicketRecord>;
  addComment(
    access: Access,
    isManager: boolean,
    id: string,
    input: CreateCommentInput,
  ): Promise<HelpdeskCommentRecord>;
}

function stripInternalComments(
  ticket: HelpdeskTicketRecord,
): HelpdeskTicketRecord {
  if (!ticket.comments) return ticket;
  const visible = ticket.comments.filter((c) => !c.isInternal);
  return {
    ...ticket,
    comments: visible,
    commentCount: visible.length,
  };
}

/** Told about new tickets and replies, so a college with no HR Admin still hears. */
const TICKET_ROLES = ['HR Admin', 'Super Admin'];

export function createHelpdeskService(
  repo: HelpdeskRepository,
  notifier?: Notifier,
): HelpdeskService {
  return {
    async list(access, isManager, query) {
      const restrictToSelf = !isManager || Boolean(query.mineOnly);
      return repo.list({
        createdById: restrictToSelf ? access.userId : undefined,
        // A count that includes hidden notes would give them away.
        publicCommentsOnly: !isManager,
        status: query.status,
        category: query.category,
        priority: query.priority,
        search: query.search,
      });
    },

    async get(access, isManager, id) {
      const ticket = await repo.findById(id);
      if (!ticket) {
        throw new HttpError(404, 'NOT_FOUND', 'Helpdesk ticket not found.');
      }
      if (!isManager && ticket.createdById !== access.userId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You do not have permission to view this helpdesk ticket.',
        );
      }
      return isManager ? ticket : stripInternalComments(ticket);
    },

    async create(access, input) {
      const ticket = await repo.create({
        subject: input.subject,
        description: input.description,
        category: input.category,
        priority: input.priority,
        createdById: access.userId,
      });

      if (notifier) {
        for (const role of TICKET_ROLES)
          await notifier
            .notifyRole(
              role,
              null,
              {
                kind: 'helpdesk.created',
                title: `New Helpdesk Ticket: ${ticket.ticketNumber}`,
                body: `${ticket.createdBy.name} raised a ${ticket.category.replace('_', ' ')} ticket: "${ticket.subject}".`,
                link: '/helpdesk',
              },
              access.employeeId ?? undefined,
            )
            .catch(() => {});
      }

      return ticket;
    },

    async update(access, isManager, id, input) {
      if (!isManager) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only HR Admin or Super Admin can update helpdesk tickets.',
        );
      }

      const existing = await repo.findById(id);
      if (!existing) {
        throw new HttpError(404, 'NOT_FOUND', 'Helpdesk ticket not found.');
      }

      if (input.assignedToId) {
        const exists = await repo.userExists(input.assignedToId);
        if (!exists) {
          throw new HttpError(
            400,
            'VALIDATION_ERROR',
            'Assigned user does not exist.',
          );
        }
      }

      const now = new Date();
      let resolvedAt = existing.resolvedAt;
      let closedAt = existing.closedAt;

      if (input.status === 'RESOLVED' && !resolvedAt) {
        resolvedAt = now;
      } else if (input.status === 'OPEN' || input.status === 'IN_PROGRESS') {
        resolvedAt = null;
        closedAt = null;
      }
      if (input.status === 'CLOSED') {
        closedAt = now;
        if (!resolvedAt) resolvedAt = now;
      }

      const updated = await repo.update(id, {
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(input.assignedToId !== undefined
          ? { assignedToId: input.assignedToId }
          : {}),
        ...(input.resolutionNote !== undefined
          ? { resolutionNote: input.resolutionNote }
          : {}),
        resolvedAt,
        closedAt,
      });

      if (
        notifier &&
        updated.createdBy.employeeId &&
        updated.createdById !== access.userId &&
        input.status &&
        input.status !== existing.status
      ) {
        await notifier
          .notifyEmployee(updated.createdBy.employeeId, {
            kind: 'helpdesk.updated',
            title: `Helpdesk Ticket ${updated.ticketNumber} Updated`,
            body: `Status changed to ${updated.status.replace('_', ' ')}${updated.resolutionNote ? `: ${updated.resolutionNote}` : '.'}`,
            link: '/helpdesk',
          })
          .catch(() => {});
      }

      return updated;
    },

    async addComment(access, isManager, id, input) {
      const ticket = await repo.findById(id);
      if (!ticket) {
        throw new HttpError(404, 'NOT_FOUND', 'Helpdesk ticket not found.');
      }
      if (!isManager && ticket.createdById !== access.userId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You do not have permission to comment on this helpdesk ticket.',
        );
      }
      if (ticket.status === 'CLOSED' && !isManager) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Closed tickets cannot receive new comments. Please open a new ticket.',
        );
      }

      const isInternal = isManager ? Boolean(input.isInternal) : false;
      const { comment, isReopened } = await repo.addComment(
        {
          ticketId: id,
          authorId: access.userId,
          body: input.body,
          isInternal,
        },
        // The requester replying to a resolved ticket still needs help.
        { reopen: !isInternal && ticket.createdById === access.userId },
      );

      if (notifier && !isInternal) {
        if (ticket.createdById === access.userId) {
          for (const role of TICKET_ROLES)
            await notifier
              .notifyRole(
                role,
                null,
                {
                  kind: 'helpdesk.comment',
                  title: `Reply on ${ticket.ticketNumber}`,
                  body: `${ticket.createdBy.name} replied on "${ticket.subject}".${isReopened ? ' The ticket is open again.' : ''}`,
                  link: '/helpdesk',
                },
                access.employeeId ?? undefined,
              )
              .catch(() => {});
        } else if (ticket.createdBy.employeeId) {
          await notifier
            .notifyEmployee(ticket.createdBy.employeeId, {
              kind: 'helpdesk.comment',
              title: `HR Reply on ${ticket.ticketNumber}`,
              body: `Support responded on "${ticket.subject}".`,
              link: '/helpdesk',
            })
            .catch(() => {});
        }
      }

      return comment;
    },
  };
}
