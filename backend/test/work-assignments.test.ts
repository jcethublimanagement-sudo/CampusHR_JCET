import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  createWorkAssignmentSchema,
  reviewWorkBodySchema,
} from '../src/modules/work-assignments/work-assignments.schema.js';
import { createWorkAssignmentService } from '../src/modules/work-assignments/work-assignments.service.js';
import type {
  WorkAssignmentRecord,
  WorkAssignmentRepository,
} from '../src/modules/work-assignments/work-assignments.repository.js';
import type { Access } from '../src/modules/auth/auth.service.js';
import { campusDay, campusTime } from '../src/common/campus-time.js';
import type {
  GroupNotifier,
  Notifier,
} from '../src/modules/notifications/notifications.service.js';

const DAY_MS = 86_400_000;
const DUE = new Date(campusDay().getTime() + 30 * DAY_MS).toISOString();
const EMP_CSE_1 = randomUUID();
const EMP_CSE_2 = randomUUID();
const EMP_ECE_1 = randomUUID();
type CapturedNotification = Parameters<Notifier['notifyEmployee']>[1];

function createMemoryWorkAssignmentRepository(): {
  repo: WorkAssignmentRepository;
  assignments: WorkAssignmentRecord[];
  notificationsSent: Array<{ employeeId: string; note: CapturedNotification }>;
  notifier: Notifier & GroupNotifier;
} {
  const assignments: WorkAssignmentRecord[] = [];
  const notificationsSent: Array<{
    employeeId: string;
    note: CapturedNotification;
  }> = [];

  const employees = [
    {
      id: EMP_CSE_1,
      employeeCode: 'JCET-CSE-001',
      firstName: 'Rohan',
      lastName: 'Sharma',
      departmentId: 1,
      status: 'ACTIVE',
    },
    {
      id: EMP_CSE_2,
      employeeCode: 'JCET-CSE-002',
      firstName: 'Pooja',
      lastName: 'Hegde',
      departmentId: 1,
      status: 'ACTIVE',
    },
    {
      id: EMP_ECE_1,
      employeeCode: 'JCET-ECE-001',
      firstName: 'Vikram',
      lastName: 'Kulkarni',
      departmentId: 2,
      status: 'ACTIVE',
    },
  ];

  const repo: WorkAssignmentRepository = {
    async findAssignmentById(id) {
      return assignments.find((a) => a.id === id) ?? null;
    },
    async listAssignments(filters) {
      let filtered = [...assignments];
      if (filters.assignedToId) {
        filtered = filtered.filter(
          (a) => a.assignedToId === filters.assignedToId,
        );
      }
      if (filters.assignedById) {
        filtered = filtered.filter(
          (a) => a.assignedById === filters.assignedById,
        );
      }
      if (filters.departmentId) {
        filtered = filtered.filter(
          (a) => a.assignedTo?.departmentId === filters.departmentId,
        );
      }
      if (filters.status) {
        filtered = filtered.filter((a) => a.status === filters.status);
      }
      return { items: filtered, total: filtered.length };
    },
    async createAssignments(data, assignedToIds) {
      return assignedToIds.map((assignedToId) => {
        const emp = employees.find((e) => e.id === assignedToId);
        const record: WorkAssignmentRecord = {
          id: randomUUID(),
          title: data.title,
          description: data.description,
          category: data.category,
          priority: data.priority,
          status: 'ASSIGNED',
          assignedById: data.assignedById,
          assignedBy: {
            id: data.assignedById,
            email: 'principal@jcethbl.edu.in',
            role: { id: 3, name: 'Principal' },
            employee: {
              id: 'emp-principal',
              firstName: 'Suresh',
              lastName: 'Patil',
            },
          },
          assignedToId,
          assignedTo: {
            id: assignedToId,
            employeeCode: emp?.employeeCode ?? '',
            firstName: emp?.firstName ?? '',
            lastName: emp?.lastName ?? '',
            departmentId: emp?.departmentId ?? 1,
            phone: '9876543210',
            email: 'faculty@jcethbl.edu.in',
          },
          dueDate: data.dueDate,
          attachmentUrl: data.attachmentUrl ?? null,
          attachmentName: data.attachmentName ?? null,
          submissionNotes: null,
          submissionAttachmentUrl: null,
          submittedAt: null,
          reviewedAt: null,
          reviewFeedback: null,
          completedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        assignments.push(record);
        return record;
      });
    },
    async updateAssignment(id, from, data) {
      const a = assignments.find((item) => item.id === id);
      if (a?.status !== from) return null;
      Object.assign(a, data, { updatedAt: new Date() });
      return a;
    },
    async findEmployeeById(id) {
      return employees.find((e) => e.id === id) ?? null;
    },
    async countMetrics(options) {
      let filtered = [...assignments];
      if (options?.assignedToId) {
        filtered = filtered.filter(
          (a) => a.assignedToId === options.assignedToId,
        );
      }
      if (options?.departmentId) {
        filtered = filtered.filter(
          (a) => a.assignedTo?.departmentId === options.departmentId,
        );
      }
      return {
        assigned: filtered.filter((a) => a.status === 'ASSIGNED').length,
        inProgress: filtered.filter((a) => a.status === 'IN_PROGRESS').length,
        submitted: filtered.filter((a) => a.status === 'SUBMITTED').length,
        completed: filtered.filter((a) => a.status === 'COMPLETED').length,
      };
    },
  };

  const notifier: Notifier & GroupNotifier = {
    async notifyEmployee(employeeId, note) {
      notificationsSent.push({ employeeId, note });
    },
    async notifyEmployees(alerts) {
      notificationsSent.push(
        ...alerts.map(({ employeeId, ...note }) => ({ employeeId, note })),
      );
    },
    async notifyRole() {},
    async notifyUsers(where, note) {
      notificationsSent.push({ employeeId: `user:${where.id}`, note });
    },
  };

  return { repo, assignments, notificationsSent, notifier };
}

const principalAccess: Access = {
  scope: 'all',
  userId: randomUUID(),
  employeeId: 'emp-principal',
  departmentId: null,
};

const hodCseAccess: Access = {
  scope: 'department',
  userId: randomUUID(),
  employeeId: 'emp-hod-cse',
  departmentId: 1,
};

const facultyCseAccess: Access = {
  scope: 'own',
  userId: randomUUID(),
  employeeId: EMP_CSE_1,
  departmentId: 1,
};

test('Principal can assign work to any faculty and sends real-time notification', async () => {
  const { repo, notifier, notificationsSent } =
    createMemoryWorkAssignmentRepository();
  const service = createWorkAssignmentService(repo, notifier);

  const [assignment] = await service.createAssignments(principalAccess, {
    title: 'Prepare NBA Criterion 3 Document',
    description: 'Compile student performance metrics for 2024-2026 batches.',
    category: 'NBA_NAAC',
    priority: 'HIGH',
    assignedToIds: [EMP_CSE_1],
    dueDate: DUE,
  });

  assert.ok(assignment);
  assert.equal(assignment.title, 'Prepare NBA Criterion 3 Document');
  assert.equal(assignment.status, 'ASSIGNED');
  assert.equal(assignment.assignedToId, EMP_CSE_1);

  // Check notification dispatched
  assert.equal(notificationsSent.length, 1);
  assert.equal(notificationsSent[0]?.employeeId, EMP_CSE_1);
  assert.ok(notificationsSent[0]?.note.title.includes('NBA Criterion 3'));
});

test('HOD can assign work to own department but is forbidden from other departments', async () => {
  const { repo, notifier, assignments } =
    createMemoryWorkAssignmentRepository();
  const service = createWorkAssignmentService(repo, notifier);

  // HOD CSE assigns to CSE faculty -> Succeeds
  const cseTasks = await service.createAssignments(hodCseAccess, {
    title: 'Finalize 3rd Sem IA Question Papers',
    description: 'Ensure questions follow Bloom taxonomy.',
    assignedToIds: [EMP_CSE_2],
    dueDate: DUE,
  });
  assert.equal(cseTasks.length, 1);

  // HOD CSE attempts to assign to ECE faculty -> Throws 403
  await assert.rejects(
    () =>
      service.createAssignments(hodCseAccess, {
        title: 'Review ECE Lab Manual',
        description: 'Verify experiments.',
        assignedToIds: [EMP_ECE_1],
        dueDate: DUE,
      }),
    { code: 'FORBIDDEN' },
  );

  // One wrong name refuses the whole list, before anything is saved.
  await assert.rejects(
    service.createAssignments(hodCseAccess, {
      title: 'Review lab manuals',
      description: 'Verify experiments.',
      assignedToIds: [EMP_CSE_1, EMP_ECE_1],
      dueDate: DUE,
    }),
    { code: 'FORBIDDEN' },
  );
  assert.equal(assignments.length, 1);

  // Regular faculty cannot delegate official tasks
  await assert.rejects(
    () =>
      service.createAssignments(facultyCseAccess, {
        title: 'Review Question Paper',
        description: 'Peer review.',
        assignedToIds: [EMP_CSE_2],
        dueDate: DUE,
      }),
    { code: 'FORBIDDEN' },
  );
});

test('faculty can progress and submit work, and assigner can review and approve', async () => {
  const { repo, notifier } = createMemoryWorkAssignmentRepository();
  const service = createWorkAssignmentService(repo, notifier);

  const [task] = await service.createAssignments(principalAccess, {
    title: 'VTU LIC Audit Report',
    description: 'Prepare lab infrastructure report.',
    assignedToIds: [EMP_CSE_1],
    dueDate: DUE,
  });

  // Faculty marks In Progress
  const inProgress = await service.updateStatus(facultyCseAccess, task.id, {
    status: 'IN_PROGRESS',
  });
  assert.equal(inProgress.status, 'IN_PROGRESS');

  // Faculty submits work with notes
  const submitted = await service.updateStatus(facultyCseAccess, task.id, {
    status: 'SUBMITTED',
    submissionNotes: 'Uploaded report to shared Google Drive.',
    submissionAttachmentUrl: 'https://drive.google.com/audit-report.pdf',
  });
  assert.equal(submitted.status, 'SUBMITTED');
  assert.equal(
    submitted.submissionNotes,
    'Uploaded report to shared Google Drive.',
  );
  assert.ok(submitted.submittedAt);

  // Assigner approves work
  const completed = await service.reviewAssignment(principalAccess, task.id, {
    decision: 'APPROVE',
    feedback: 'Excellent thorough report. Approved.',
  });
  assert.equal(completed.status, 'COMPLETED');
  assert.ok(completed.completedAt);
  assert.equal(
    completed.reviewFeedback,
    'Excellent thorough report. Approved.',
  );
});

test('assignment totals and items follow the same department and employee scope', async () => {
  const { repo, notifier } = createMemoryWorkAssignmentRepository();
  const service = createWorkAssignmentService(repo, notifier);
  await service.createAssignments(principalAccess, {
    title: 'Review the lab schedule',
    description: 'Synthetic workload for two departments.',
    assignedToIds: [EMP_CSE_1, EMP_CSE_2, EMP_ECE_1],
    dueDate: DUE,
  });
  const department = await service.listAssignments(hodCseAccess, {
    view: 'all',
  });
  assert.equal(department.total, 2);
  assert.equal(department.metrics.assigned, 2);

  const own = await service.listAssignments(facultyCseAccess, { view: 'all' });
  assert.equal(own.total, 1);
  assert.equal(own.metrics.assigned, 1);

  const unassignedHod = await service.listAssignments(
    { ...hodCseAccess, departmentId: null },
    { view: 'all' },
  );
  assert.equal(unassignedHod.total, 0);
  assert.equal(unassignedHod.metrics.assigned, 0);
});

test('an HOD cannot open, update or review work of another department', async () => {
  const { repo, notifier } = createMemoryWorkAssignmentRepository();
  const service = createWorkAssignmentService(repo, notifier);
  const [ece, cse] = await service.createAssignments(principalAccess, {
    title: 'Audit file',
    description: 'Prepare the audit file.',
    assignedToIds: [EMP_ECE_1, EMP_CSE_1],
    dueDate: DUE,
  });
  for (const run of [
    () => service.findAssignment(hodCseAccess, ece!.id),
    () => service.updateStatus(hodCseAccess, ece!.id, { status: 'SUBMITTED' }),
    () =>
      service.reviewAssignment(hodCseAccess, ece!.id, { decision: 'APPROVE' }),
  ])
    await assert.rejects(run, { status: 403 });
  await service.updateStatus(facultyCseAccess, cse!.id, {
    status: 'SUBMITTED',
  });
  const reviewed = await service.reviewAssignment(hodCseAccess, cse!.id, {
    decision: 'REQUEST_REVISION',
  });
  assert.equal(reviewed.status, 'IN_PROGRESS');
});

test('the review body of apps installed earlier means the same decision', () => {
  const read = (body: unknown) => reviewWorkBodySchema.safeParse(body);
  assert.deepEqual(
    read({ status: 'COMPLETED', reviewFeedback: ' Well done ' }).data,
    { decision: 'APPROVE', feedback: 'Well done' },
  );
  assert.equal(
    read({ status: 'IN_PROGRESS' }).data?.decision,
    'REQUEST_REVISION',
  );
  const current = { decision: 'REQUEST_REVISION', feedback: 'Add marks' };
  assert.deepEqual(read(current).data, current);
  assert.equal(
    read({ ...current, status: 'COMPLETED' }).data?.decision,
    'REQUEST_REVISION',
  );
  for (const wrong of [
    undefined,
    {},
    { status: 'CANCELLED' },
    { status: 'COMPLETED', reviewFeedback: 'x'.repeat(501) },
    { status: 'COMPLETED', reviewFeedback: 5 },
    { decision: 'MAYBE', status: 'COMPLETED' },
  ])
    assert.equal(read(wrong).success, false, JSON.stringify(wrong));
});

test('nobody reviews their own work, and only submitted work is reviewed', async () => {
  const { repo, notifier, assignments } =
    createMemoryWorkAssignmentRepository();
  const service = createWorkAssignmentService(repo, notifier);
  const [task] = await service.createAssignments(principalAccess, {
    title: 'Audit file',
    description: 'Prepare the audit file.',
    assignedToIds: [EMP_CSE_1],
    dueDate: DUE,
  });
  const self = { ...hodCseAccess, employeeId: EMP_CSE_1 };
  const review = (access: Access, decision: 'APPROVE' | 'REQUEST_REVISION') =>
    service.reviewAssignment(access, task!.id, { decision });

  await assert.rejects(review(principalAccess, 'APPROVE'), { status: 409 });
  await service.updateStatus(self, task!.id, { status: 'SUBMITTED' });
  for (const access of [self, { ...self, scope: 'all' as const }])
    for (const decision of ['APPROVE', 'REQUEST_REVISION'] as const)
      await assert.rejects(review(access, decision), { status: 403 });
  assert.equal(assignments[0]!.status, 'SUBMITTED');

  assert.equal((await review(principalAccess, 'APPROVE')).status, 'COMPLETED');
  await assert.rejects(review(principalAccess, 'REQUEST_REVISION'), {
    status: 409,
  });
});

test('only the person given the work submits it, and the assigner hears', async () => {
  const { repo, notifier, notificationsSent } =
    createMemoryWorkAssignmentRepository();
  const service = createWorkAssignmentService(repo, notifier);
  const [task] = await service.createAssignments(principalAccess, {
    title: 'Audit file',
    description: 'Prepare the audit file.',
    // Chosen twice by mistake: still one piece of work.
    assignedToIds: [EMP_CSE_1, EMP_CSE_1],
    dueDate: DUE.slice(0, 10),
  });
  assert.equal(notificationsSent.length, 1);
  for (const access of [principalAccess, hodCseAccess])
    await assert.rejects(
      service.updateStatus(access, task!.id, { status: 'SUBMITTED' }),
      { status: 403 },
    );
  await service.updateStatus(facultyCseAccess, task!.id, {
    status: 'SUBMITTED',
  });
  assert.equal(
    notificationsSent.at(-1)!.employeeId,
    `user:${principalAccess.userId}`,
  );
  // Submitted work cannot go back to in progress by hand.
  await assert.rejects(
    service.updateStatus(facultyCseAccess, task!.id, { status: 'IN_PROGRESS' }),
    { status: 409 },
  );
});

test('the assigner can cancel work that is not finished', async () => {
  const { repo, notifier, notificationsSent } =
    createMemoryWorkAssignmentRepository();
  const service = createWorkAssignmentService(repo, notifier);
  const [task] = await service.createAssignments(principalAccess, {
    title: 'Audit file',
    description: 'Prepare the audit file.',
    assignedToIds: [EMP_CSE_1],
    dueDate: DUE.slice(0, 10),
  });
  for (const access of [facultyCseAccess, hodCseAccess])
    await assert.rejects(service.cancelAssignment(access, task!.id), {
      status: 403,
    });
  const cancelled = await service.cancelAssignment(principalAccess, task!.id);
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(notificationsSent.at(-1)!.note.kind, 'work.cancelled');
  await assert.rejects(service.cancelAssignment(principalAccess, task!.id), {
    status: 409,
  });
  await assert.rejects(
    service.updateStatus(facultyCseAccess, task!.id, { status: 'SUBMITTED' }),
    { status: 409 },
  );
});

test('a review that lands after someone else decided is refused', async () => {
  const { repo, notifier } = createMemoryWorkAssignmentRepository();
  const service = createWorkAssignmentService(repo, notifier);
  const [task] = await service.createAssignments(principalAccess, {
    title: 'Audit file',
    description: 'Prepare the audit file.',
    assignedToIds: [EMP_CSE_1],
    dueDate: DUE.slice(0, 10),
  });
  await service.updateStatus(facultyCseAccess, task!.id, {
    status: 'SUBMITTED',
  });
  const seen = { ...(await repo.findAssignmentById(task!.id))! };
  repo.findAssignmentById = async () => seen;
  await service.reviewAssignment(principalAccess, task!.id, {
    decision: 'REQUEST_REVISION',
  });
  await assert.rejects(
    service.reviewAssignment(principalAccess, task!.id, {
      decision: 'APPROVE',
    }),
    { status: 409 },
  );
});

test('a due date alone lasts until the end of that day in IST, and past days are refused', async () => {
  const { repo } = createMemoryWorkAssignmentRepository();
  const service = createWorkAssignmentService(repo);
  const assign = (dueDate: string) =>
    service.createAssignments(principalAccess, {
      title: 'Lab stock register',
      description: 'Update the lab stock register',
      assignedToIds: [EMP_CSE_1],
      dueDate,
    });
  const today = campusDay();
  const iso = today.toISOString().slice(0, 10);
  const [task] = await assign(iso);
  assert.deepEqual(task!.dueDate, campusTime(today, '23:59'));
  // Earlier today is still today.
  await assign(campusTime(today, '00:00').toISOString());
  const yesterday = new Date(today.getTime() - DAY_MS);
  for (const dueDate of [
    yesterday.toISOString().slice(0, 10),
    campusTime(yesterday, '23:59').toISOString(),
  ])
    await assert.rejects(assign(dueDate), { status: 400 });
});

test('work needs a real due date and https links', () => {
  const work = {
    title: 'Audit file',
    description: 'Prepare the audit file.',
    assignedToIds: [EMP_CSE_1],
    dueDate: DUE.slice(0, 10),
  };
  const isValid = (input: object) =>
    createWorkAssignmentSchema.safeParse(input).success;
  assert.ok(isValid(work));
  for (const attachmentUrl of ['', null, undefined])
    assert.ok(isValid({ ...work, attachmentUrl }));
  assert.ok(isValid({ ...work, attachmentUrl: 'https://drive.test/file' }));
  for (const dueDate of ['soon', '2026-02-30', ''])
    assert.equal(isValid({ ...work, dueDate }), false, dueDate);
  for (const attachmentUrl of [
    'javascript:alert(1)',
    'data:text/html,hi',
    'http://drive.test/file',
    'drive.test/file',
  ])
    assert.equal(isValid({ ...work, attachmentUrl }), false, attachmentUrl);
});
