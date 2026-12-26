import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  calculateWorkingDays,
  createOnDutyService,
} from '../src/modules/on-duty/on-duty.service.js';
import type {
  OnDutyRecord,
  OnDutyRepository,
} from '../src/modules/on-duty/on-duty.repository.js';
import type { Access } from '../src/modules/auth/auth.service.js';
import type { Notifier } from '../src/modules/notifications/notifications.service.js';

const FACULTY_CSE_ID = randomUUID();
const FACULTY_ECE_ID = randomUUID();
const HOD_CSE_ID = randomUUID();
/** Active HOD employees by department; ECE (2) has none. */
const HODS = [{ employeeId: HOD_CSE_ID, departmentId: 1 }];
const cseHod: Access = {
  scope: 'department',
  userId: randomUUID(),
  employeeId: HOD_CSE_ID,
  departmentId: 1,
};
type CapturedNotification = Parameters<Notifier['notifyEmployee']>[1];
type ScopeFilter = {
  employee?: { departmentId?: number };
  employeeId?: string;
  status?: OnDutyRecord['status'];
  AND?: ScopeFilter[];
};

function createMemoryOnDutyRepository(
  beforeAttendanceWrite: () => void = () => {},
): {
  repo: OnDutyRepository;
  requests: OnDutyRecord[];
  creditedAttendance: Array<{
    employeeId: string;
    date: Date;
    dutyTitle: string;
  }>;
  notifications: Array<{ target: string; note: CapturedNotification }>;
  notifier: Notifier;
} {
  const requests: OnDutyRecord[] = [];
  const creditedAttendance: Array<{
    employeeId: string;
    date: Date;
    dutyTitle: string;
  }> = [];
  const notifications: Array<{ target: string; note: CapturedNotification }> =
    [];

  const employees = [
    {
      id: FACULTY_CSE_ID,
      employeeCode: 'JCET-CSE-001',
      firstName: 'Amit',
      lastName: 'Patil',
      departmentId: 1,
      department: {
        id: 1,
        code: 'CSE',
        name: 'Computer Science and Engineering',
      },
      designation: {
        id: 1,
        name: 'Assistant Professor',
        category: 'TEACHING' as const,
      },
    },
    {
      id: FACULTY_ECE_ID,
      employeeCode: 'JCET-ECE-001',
      firstName: 'Neha',
      lastName: 'Kamat',
      departmentId: 2,
      department: {
        id: 2,
        code: 'ECE',
        name: 'Electronics and Communication Engineering',
      },
      designation: {
        id: 1,
        name: 'Associate Professor',
        category: 'TEACHING' as const,
      },
    },
  ];

  const notifier: Notifier = {
    async notifyEmployee(employeeId, note) {
      notifications.push({ target: `employee:${employeeId}`, note });
    },
    async notifyRole(role, departmentId, note) {
      notifications.push({ target: `role:${role}`, note });
    },
  };

  const repo: OnDutyRepository = {
    async list(rawWhere, { skip, take }) {
      const where = rawWhere as ScopeFilter;
      let filtered = [...requests];
      const deptId =
        where.employee?.departmentId ?? where.AND?.[0]?.employee?.departmentId;
      if (deptId) {
        filtered = filtered.filter((r) => r.employee.departmentId === deptId);
      }
      const empId = where.employeeId ?? where.AND?.[0]?.employeeId;
      if (empId) {
        filtered = filtered.filter((r) => r.employeeId === empId);
      }
      const status = where.status ?? where.AND?.[1]?.status;
      if (status) {
        filtered = filtered.filter((r) => r.status === status);
      }
      return {
        rows: filtered.slice(skip, skip + take),
        total: filtered.length,
      };
    },

    async findById(id) {
      return requests.find((r) => r.id === id) ?? null;
    },

    async getMetrics(rawWhere) {
      const where = rawWhere as ScopeFilter;
      let filtered = [...requests];
      const deptId = where.employee?.departmentId;
      if (deptId) {
        filtered = filtered.filter((r) => r.employee.departmentId === deptId);
      }
      const empId = where.employeeId;
      if (empId) {
        filtered = filtered.filter((r) => r.employeeId === empId);
      }
      return {
        total: filtered.length,
        pending: filtered.filter((r) => r.status === 'PENDING').length,
        recommended: filtered.filter((r) => r.status === 'RECOMMENDED').length,
        approved: filtered.filter((r) => r.status === 'APPROVED').length,
        rejected: filtered.filter((r) => r.status === 'REJECTED').length,
        valuation: filtered.filter((r) => r.category === 'UNIVERSITY_VALUATION')
          .length,
      };
    },

    async create(data) {
      const emp = employees.find((e) => e.id === data.employee.connect?.id);
      assert.ok(emp);
      const record: OnDutyRecord = {
        id: randomUUID(),
        employeeId: emp.id,
        employee: emp,
        category: data.category ?? 'UNIVERSITY_VALUATION',
        title: data.title,
        description: data.description,
        venue: data.venue,
        startDate: new Date(data.startDate),
        endDate: new Date(data.endDate),
        totalDays: data.totalDays,
        status: data.status ?? 'PENDING',
        attachmentUrl: data.attachmentUrl ?? null,
        attachmentName: data.attachmentName ?? null,
        attendanceCertificateUrl: null,
        hodReviewedById: null,
        hodReviewedAt: null,
        hodNote: null,
        finalApprovedById: null,
        finalApprovedAt: null,
        finalNote: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      requests.push(record);
      return record;
    },

    async update(id, data) {
      const idx = requests.findIndex((r) => r.id === id);
      if (idx === -1) throw new Error('Not found');
      const current = requests[idx]!;
      const updated: OnDutyRecord = {
        ...current,
        ...(data as Partial<OnDutyRecord>),
        updatedAt: new Date(),
      };
      requests[idx] = updated;
      return updated;
    },

    async transition(id, expectedStatus, data, attendance) {
      const current = requests.find((request) => request.id === id);
      if (current?.status !== expectedStatus) return null;
      if (attendance) beforeAttendanceWrite();
      const updated = await repo.update(id, data);
      if (attendance) {
        const { employeeId, dates, dutyTitle } = attendance;
        creditedAttendance.push(
          ...dates.map((date) => ({ employeeId, date, dutyTitle })),
        );
      }
      return updated;
    },

    async hasHodReviewer(departmentId, applicantEmployeeId) {
      return HODS.some(
        (h) =>
          h.departmentId === departmentId &&
          h.employeeId !== applicantEmployeeId,
      );
    },

    async findEmployee(id) {
      const emp = employees.find((e) => e.id === id);
      return emp
        ? {
            id: emp.id,
            employeeCode: emp.employeeCode,
            departmentId: emp.departmentId,
            firstName: emp.firstName,
            lastName: emp.lastName,
            designation: { category: 'TEACHING' as const },
          }
        : null;
    },
  };

  return { repo, requests, creditedAttendance, notifications, notifier };
}

test('calculateWorkingDays calculates Monday through Saturday and excludes Sundays', () => {
  // 2026-11-09 (Monday) to 2026-11-15 (Sunday) = 7 calendar days, 6 working days (Sunday skipped)
  const result = calculateWorkingDays('2026-11-09', '2026-11-15');
  assert.equal(result.totalDays, 6);
  assert.equal(result.dates.length, 6);
  for (const d of result.dates) {
    assert.notEqual(d.getUTCDay(), 0);
  }
});

test('faculty can apply for On-Duty and HOD can recommend it', async () => {
  const { repo, notifications, notifier } = createMemoryOnDutyRepository();
  const service = createOnDutyService(repo, notifier);

  const facultyAccess: Access = {
    scope: 'own',
    userId: randomUUID(),
    employeeId: FACULTY_CSE_ID,
    departmentId: 1,
  };

  const created = await service.apply(facultyAccess, {
    category: 'UNIVERSITY_VALUATION',
    title: 'VTU Central Valuation - Design of Machine Elements',
    description: 'Valuation of 5th semester exam answer scripts',
    venue: 'VTU Regional Evaluation Center, Belagavi',
    startDate: '2026-11-10',
    endDate: '2026-11-14',
    attachmentUrl: 'https://example.com/vtu-order.pdf',
    attachmentName: 'VTU_Relieving_Order.pdf',
  });

  assert.equal(created.status, 'PENDING');
  assert.equal(created.totalDays, 5);
  assert.equal(created.employeeId, FACULTY_CSE_ID);

  // Notification dispatched to HOD
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0]!.target, 'role:HOD');
  // The link opens this exact request, not just the On-Duty list.
  assert.equal(notifications[0]!.note.link, `/on-duty?request=${created.id}`);

  // HOD reviews and recommends
  const hodAccess: Access = {
    scope: 'department',
    userId: randomUUID(),
    employeeId: randomUUID(),
    departmentId: 1, // CSE HOD
  };

  const recommended = await service.review(hodAccess, created.id, {
    decision: 'RECOMMEND',
    note: 'Syllabus covered. Recommended for university valuation duty.',
  });

  assert.equal(recommended.status, 'RECOMMENDED');
  assert.equal(
    recommended.hodNote,
    'Syllabus covered. Recommended for university valuation duty.',
  );

  // Notification sent to Principal
  assert(notifications.some((n) => n.target === 'role:Principal'));
});

test('HOD is forbidden from reviewing On-Duty from another department', async () => {
  const { repo, notifier } = createMemoryOnDutyRepository();
  const service = createOnDutyService(repo, notifier);

  const eceFacultyAccess: Access = {
    scope: 'own',
    userId: randomUUID(),
    employeeId: FACULTY_ECE_ID,
    departmentId: 2,
  };

  const created = await service.apply(eceFacultyAccess, {
    category: 'CONFERENCE_SEMINAR',
    title: 'IEEE International Conference on VLSI',
    description: 'Oral paper presentation on low-power architectures',
    venue: 'IISc Bangalore',
    startDate: '2026-11-16',
    endDate: '2026-11-18',
  });

  const cseHodAccess: Access = {
    scope: 'department',
    userId: randomUUID(),
    employeeId: randomUUID(),
    departmentId: 1, // Department 1 (CSE), while request is in Department 2 (ECE)
  };

  await assert.rejects(
    () =>
      service.review(cseHodAccess, created.id, {
        decision: 'RECOMMEND',
      }),
    { code: 'FORBIDDEN' },
  );
});

test('Principal approval updates status to APPROVED and credits attendance records', async () => {
  const { repo, creditedAttendance, notifications, notifier } =
    createMemoryOnDutyRepository();
  const service = createOnDutyService(repo, notifier);

  const facultyAccess: Access = {
    scope: 'own',
    userId: randomUUID(),
    employeeId: FACULTY_CSE_ID,
    departmentId: 1,
  };

  const created = await service.apply(facultyAccess, {
    category: 'EXTERNAL_EXAMINER',
    title: 'VTU External Lab Examiner - Computer Networks Lab',
    description: 'Conducting final practical exams',
    venue: 'KLS GIT Belagavi',
    startDate: '2026-11-16', // Monday
    endDate: '2026-11-18', // Wednesday = 3 working days
  });

  const principalAccess: Access = {
    scope: 'all',
    userId: randomUUID(),
    employeeId: randomUUID(),
    departmentId: null,
  };
  await service.review(cseHod, created.id, { decision: 'RECOMMEND' });

  const approved = await service.review(principalAccess, created.id, {
    decision: 'APPROVE',
    note: 'Approved. Relieving order sanctioned.',
  });

  assert.equal(approved.status, 'APPROVED');
  assert.equal(approved.finalApprovedById, principalAccess.userId);

  // Verify attendance credit was triggered for all 3 days
  assert.equal(creditedAttendance.length, 3);
  for (const record of creditedAttendance) {
    assert.equal(record.employeeId, FACULTY_CSE_ID);
    assert(record.dutyTitle.includes('External Lab Examiner'));
  }

  // Verify faculty received instant approval notification
  assert(
    notifications.some(
      (n) =>
        n.target === `employee:${FACULTY_CSE_ID}` &&
        n.note.kind === 'on_duty_approved',
    ),
  );
});

const facultyAccess: Access = {
  scope: 'own',
  userId: randomUUID(),
  employeeId: FACULTY_CSE_ID,
  departmentId: 1,
};
const principalAccess: Access = {
  scope: 'all',
  role: 'Principal',
  userId: randomUUID(),
  employeeId: null,
  departmentId: null,
};
const application = {
  category: 'EXTERNAL_EXAMINER' as const,
  title: 'External lab examination',
  description: 'Conducting final practical exams',
  venue: 'Regional test campus',
  startDate: '2026-11-16',
  endDate: '2026-11-18',
};

test('on-duty applications reject nonexistent dates instead of normalizing them', async () => {
  const { repo, requests } = createMemoryOnDutyRepository();
  const service = createOnDutyService(repo);
  await assert.rejects(
    service.apply(facultyAccess, {
      ...application,
      startDate: '2026-02-30',
      endDate: '2026-03-03',
    }),
    { name: 'ZodError' },
  );
  assert.equal(requests.length, 0);
});

test('a cancelled request cannot be approved or credited', async () => {
  const { repo, creditedAttendance, notifier } = createMemoryOnDutyRepository();
  const service = createOnDutyService(repo, notifier);
  const { id } = await service.apply(facultyAccess, application);
  await service.cancel(facultyAccess, id);

  await assert.rejects(
    service.review(principalAccess, id, { decision: 'APPROVE' }),
    { code: 'CONFLICT' },
  );
  assert.equal((await repo.findById(id))?.status, 'CANCELLED');
  assert.equal(creditedAttendance.length, 0);
});

test('a department can reject its recommendation without notifying twice about a recommendation', async () => {
  const { repo, notifications, notifier } = createMemoryOnDutyRepository();
  const service = createOnDutyService(repo, notifier);
  const hod: Access = {
    scope: 'department',
    userId: randomUUID(),
    employeeId: null,
    departmentId: 1,
  };
  const { id } = await service.apply(facultyAccess, application);

  await service.review(hod, id, { decision: 'RECOMMEND' });
  await assert.rejects(service.review(hod, id, { decision: 'RECOMMEND' }), {
    code: 'CONFLICT',
  });
  assert.equal(
    notifications.filter(({ note }) => note.kind === 'on_duty_recommended')
      .length,
    1,
  );
  assert.equal(
    (await service.review(hod, id, { decision: 'REJECT' })).status,
    'REJECTED',
  );
});

test('concurrent final decisions have a single winning transition', async () => {
  const { repo, creditedAttendance, notifications, notifier } =
    createMemoryOnDutyRepository();
  const service = createOnDutyService(repo, notifier);
  const { id } = await service.apply(facultyAccess, application);
  await service.review(cseHod, id, { decision: 'RECOMMEND' });
  const results = await Promise.allSettled([
    service.review(principalAccess, id, { decision: 'APPROVE' }),
    service.review({ ...principalAccess, userId: randomUUID() }, id, {
      decision: 'REJECT',
    }),
  ]);

  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1,
  );
  const failed = results.find((result) => result.status === 'rejected');
  assert.equal(failed?.reason.code, 'CONFLICT');
  const final = await repo.findById(id);
  assert.equal(creditedAttendance.length, final?.status === 'APPROVED' ? 3 : 0);
  assert.equal(
    notifications.filter((notice) => notice.target.startsWith('employee:'))
      .length,
    1,
  );
});

test('an attendance write failure leaves the application retryable', async () => {
  let failAttendance = true;
  const { repo, notifications, notifier } = createMemoryOnDutyRepository(() => {
    if (failAttendance) throw new Error('Synthetic attendance failure');
  });
  const service = createOnDutyService(repo, notifier);
  const { id } = await service.apply(facultyAccess, application);
  await service.review(cseHod, id, { decision: 'RECOMMEND' });

  await assert.rejects(
    service.review(principalAccess, id, { decision: 'APPROVE' }),
    /Synthetic attendance failure/,
  );
  assert.equal((await repo.findById(id))?.status, 'RECOMMENDED');
  assert(!notifications.some(({ note }) => note.kind === 'on_duty_approved'));

  failAttendance = false;
  const approved = await service.review(principalAccess, id, {
    decision: 'APPROVE',
  });
  assert.equal(approved.status, 'APPROVED');
});

test('only the Principal may decide before the HOD recommends', async () => {
  const { repo, creditedAttendance, notifier } = createMemoryOnDutyRepository();
  const service = createOnDutyService(repo, notifier);
  const { id } = await service.apply(facultyAccess, application);

  for (const decision of ['APPROVE', 'REJECT'] as const) {
    await assert.rejects(
      service.review({ ...principalAccess, role: 'HR Admin' }, id, {
        decision,
      }),
      { code: 'CONFLICT' },
    );
  }
  await assert.rejects(
    service.review(
      { ...principalAccess, employeeId: facultyAccess.employeeId },
      id,
      { decision: 'APPROVE' },
    ),
    { status: 403 },
    'never their own',
  );
  assert.equal((await repo.findById(id))?.status, 'PENDING');
  assert.equal(creditedAttendance.length, 0);

  const done = await service.review(principalAccess, id, {
    decision: 'APPROVE',
  });
  assert.equal(done.status, 'APPROVED');
  assert.ok(creditedAttendance.length > 0);
});

test('a request with no HOD above it goes straight to the Principal', async () => {
  const { repo, notifications, notifier } = createMemoryOnDutyRepository();
  const service = createOnDutyService(repo, notifier);
  const eceFaculty: Access = {
    ...facultyAccess,
    employeeId: FACULTY_ECE_ID,
    departmentId: 2,
  };

  const created = await service.apply(eceFaculty, application);

  assert.equal(created.status, 'RECOMMENDED');
  assert.equal(created.hodReviewedById ?? null, null);
  assert.deepEqual(
    notifications.map(({ target }) => target),
    ['role:Principal'],
  );
  const approved = await service.review(principalAccess, created.id, {
    decision: 'APPROVE',
  });
  assert.equal(approved.status, 'APPROVED');
});
