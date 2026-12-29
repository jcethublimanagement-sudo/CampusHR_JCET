import assert from 'node:assert/strict';
import test from 'node:test';
import { HttpError } from '../src/common/http-error.js';
import type { Access } from '../src/modules/auth/auth.service.js';
import type {
  HelpdeskCommentRecord,
  HelpdeskRepository,
  HelpdeskTicketRecord,
} from '../src/modules/helpdesk/helpdesk.repository.js';
import { createHelpdeskService } from '../src/modules/helpdesk/helpdesk.service.js';
import type { Notifier } from '../src/modules/notifications/notifications.service.js';

function createMemoryHelpdeskRepo(): HelpdeskRepository {
  const tickets = new Map<string, HelpdeskTicketRecord>();
  const comments = new Map<string, HelpdeskCommentRecord[]>();
  let seq = 0;

  const user = (id: string) => ({
    id,
    email: `${id}@jcet.edu`,
    employeeId: `emp-${id}`,
    name: `User ${id}`,
    departmentCode: 'CSE',
  });

  return {
    async list(filters) {
      const all = [...tickets.values()].filter(
        (t) => !filters.createdById || t.createdById === filters.createdById,
      );
      const summary = {
        open: all.filter((t) => t.status === 'OPEN').length,
        inProgress: all.filter((t) => t.status === 'IN_PROGRESS').length,
        resolved: all.filter((t) => t.status === 'RESOLVED').length,
        closed: all.filter((t) => t.status === 'CLOSED').length,
        total: all.length,
      };
      const filtered = all.filter((t) => {
        if (filters.status && t.status !== filters.status) return false;
        if (filters.category && t.category !== filters.category) return false;
        if (filters.priority && t.priority !== filters.priority) return false;
        if (
          filters.search &&
          !`${t.ticketNumber} ${t.subject} ${t.description}`
            .toLowerCase()
            .includes(filters.search.toLowerCase())
        ) {
          return false;
        }
        return true;
      });
      return { tickets: filtered, summary };
    },

    async findById(id) {
      const t = tickets.get(id);
      if (!t) return null;
      const list = comments.get(id) ?? [];
      return { ...t, comments: [...list], commentCount: list.length };
    },

    async create(data) {
      seq++;
      const id = `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
      const now = new Date();
      const record: HelpdeskTicketRecord = {
        id,
        ticketNumber: `HD-2026-${String(seq).padStart(4, '0')}`,
        subject: data.subject,
        description: data.description,
        category: data.category,
        priority: data.priority,
        status: 'OPEN',
        createdById: data.createdById,
        createdBy: user(data.createdById),
        assignedToId: null,
        assignedTo: null,
        resolutionNote: null,
        resolvedAt: null,
        closedAt: null,
        createdAt: now,
        updatedAt: now,
        commentCount: 0,
        comments: [],
      };
      tickets.set(id, record);
      comments.set(id, []);
      return record;
    },

    async update(id, data) {
      const existing = tickets.get(id)!;
      const updated: HelpdeskTicketRecord = {
        ...existing,
        ...data,
        assignedTo: data.assignedToId
          ? user(data.assignedToId)
          : existing.assignedTo,
        updatedAt: new Date(),
      };
      tickets.set(id, updated);
      const list = comments.get(id) ?? [];
      return { ...updated, comments: [...list], commentCount: list.length };
    },

    async addComment(data, { reopen }) {
      const list = comments.get(data.ticketId) ?? [];
      const comment: HelpdeskCommentRecord = {
        id: `comment-${list.length + 1}`,
        ticketId: data.ticketId,
        authorId: data.authorId,
        author: user(data.authorId),
        body: data.body,
        isInternal: data.isInternal,
        createdAt: new Date(),
      };
      list.push(comment);
      comments.set(data.ticketId, list);
      const ticket = tickets.get(data.ticketId)!;
      const isReopened = reopen && ticket.status === 'RESOLVED';
      if (isReopened)
        tickets.set(ticket.id, { ...ticket, status: 'OPEN', resolvedAt: null });
      return { comment, isReopened };
    },

    async userExists(userId) {
      return userId !== '00000000-0000-4000-8000-999999999999';
    },
  };
}

const facultyA: Access = {
  userId: 'user-fac-a',
  employeeId: 'emp-user-fac-a',
  departmentId: 1,
  scope: 'own',
};

const facultyB: Access = {
  userId: 'user-fac-b',
  employeeId: 'emp-user-fac-b',
  departmentId: 2,
  scope: 'own',
};

const hrAdmin: Access = {
  userId: 'user-hr',
  employeeId: 'emp-user-hr',
  departmentId: 1,
  scope: 'all',
};

test('faculty creates ticket, notifies HR, and cannot view or edit another user ticket', async () => {
  const notifiedRoles: string[] = [];
  const notifier: Notifier = {
    async notifyRole(role) {
      notifiedRoles.push(role);
    },
    async notifyEmployee() {},
  };

  const service = createHelpdeskService(createMemoryHelpdeskRepo(), notifier);
  const ticket = await service.create(facultyA, {
    subject: 'Biometric card not scanning at CSE gate',
    description: 'My staff ID card stopped working on the morning terminal.',
    category: 'ID_CARD',
    priority: 'HIGH',
  });

  assert.equal(ticket.status, 'OPEN');
  assert.deepEqual(notifiedRoles, ['HR Admin', 'Super Admin']);

  // Faculty B cannot see Faculty A's ticket in list or detail
  const listB = await service.list(facultyB, false, {});
  assert.equal(listB.tickets.length, 0);

  await assert.rejects(
    () => service.get(facultyB, false, ticket.id),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  );

  // Faculty A cannot update status directly
  await assert.rejects(
    () => service.update(facultyA, false, ticket.id, { status: 'RESOLVED' }),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  );
});

test('HR manager resolves ticket, notifies creator, and hides internal comments from staff', async () => {
  const notifiedEmployees: string[] = [];
  const notifier: Notifier = {
    async notifyRole() {},
    async notifyEmployee(employeeId) {
      notifiedEmployees.push(employeeId);
    },
  };

  const service = createHelpdeskService(createMemoryHelpdeskRepo(), notifier);
  const ticket = await service.create(facultyA, {
    subject: 'Attendance punch missing on 12 Dec',
    description: 'Morning check-in did not sync after power outage.',
    category: 'ATTENDANCE',
    priority: 'NORMAL',
  });

  // HR posts one internal note and one public reply
  await service.addComment(hrAdmin, true, ticket.id, {
    body: 'Verified raw biometric log on server.',
    isInternal: true,
  });
  await service.addComment(hrAdmin, true, ticket.id, {
    body: 'We have verified your log and updated your attendance record.',
    isInternal: false,
  });

  // Manager sees both comments; Faculty A sees only the public comment
  const hrView = await service.get(hrAdmin, true, ticket.id);
  assert.equal(hrView.comments?.length, 2);

  const staffView = await service.get(facultyA, false, ticket.id);
  assert.equal(staffView.comments?.length, 1);
  assert.equal(staffView.comments?.[0]?.isInternal, false);

  // Resolve and close
  const resolved = await service.update(hrAdmin, true, ticket.id, {
    status: 'RESOLVED',
    resolutionNote: 'Attendance log synced and marked PRESENT.',
  });
  assert.equal(resolved.status, 'RESOLVED');
  assert.ok(resolved.resolvedAt);
  assert.ok(notifiedEmployees.includes('emp-user-fac-a'));

  await service.update(hrAdmin, true, ticket.id, { status: 'CLOSED' });
  await assert.rejects(
    () =>
      service.addComment(facultyA, false, ticket.id, {
        body: 'Trying to comment on closed ticket',
        isInternal: false,
      }),
    (err: unknown) => err instanceof HttpError && err.status === 400,
  );
});
