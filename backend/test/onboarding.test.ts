import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { campusDay } from '../src/common/campus-time.js';
import {
  createCandidateSchema,
  updateCandidateSchema,
} from '../src/modules/onboarding/onboarding.schema.js';
import {
  createOnboardingService,
  formatAppointmentLetter,
} from '../src/modules/onboarding/onboarding.service.js';
import type {
  OnboardingCandidateRecord,
  OnboardingRepository,
} from '../src/modules/onboarding/onboarding.repository.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import type { Access } from '../src/modules/auth/auth.service.js';
import type { Notifier } from '../src/modules/notifications/notifications.service.js';
import type { NewNotification } from '../src/modules/notifications/notifications.repository.js';

const principalAccess: Access = {
  scope: 'all',
  userId: randomUUID(),
  employeeId: randomUUID(),
  departmentId: null,
};

interface MemoryEmployee {
  id: string;
  employeeCode: string;
  email: string;
  probationEndDate?: Date;
}

function createMemoryOnboardingRepository(): {
  repo: OnboardingRepository;
  candidates: OnboardingCandidateRecord[];
  employees: MemoryEmployee[];
  users: Array<{ id: string; email: string; roleId: number }>;
  notifications: Array<{ employeeId: string; note: NewNotification }>;
  notifier: Notifier;
} {
  const candidates: OnboardingCandidateRecord[] = [];
  const employees: MemoryEmployee[] = [
    {
      id: randomUUID(),
      employeeCode: 'JCET-CSE-001',
      email: 'existing@jcet.ac.in',
    },
  ];
  const users: Array<{ id: string; email: string; roleId: number }> = [];
  const notifications: Array<{ employeeId: string; note: NewNotification }> =
    [];

  const departments = [
    { id: 1, code: 'CSE', name: 'Computer Science and Engineering' },
    { id: 2, code: 'ECE', name: 'Electronics and Communication Engineering' },
  ];

  const designations = [
    { id: 1, name: 'Assistant Professor', category: 'TEACHING' as const },
    { id: 2, name: 'Lab Assistant', category: 'NON_TEACHING' as const },
  ];

  const roles = [
    { id: 1, name: 'Faculty' },
    { id: 2, name: 'Non-Teaching Staff' },
  ];

  const notifier: Notifier = {
    async notifyEmployee(employeeId, note) {
      notifications.push({ employeeId, note });
    },
    async notifyRole() {},
  };

  const repo: OnboardingRepository = {
    async list(where: Prisma.OnboardingCandidateWhereInput, { skip, take }) {
      let filtered = [...candidates];
      const deptId =
        typeof where.departmentId === 'number'
          ? where.departmentId
          : (where.AND as Array<{ departmentId?: number }> | undefined)?.[0]
              ?.departmentId;
      if (deptId) {
        filtered = filtered.filter((c) => c.departmentId === deptId);
      }
      const status =
        (where.status as string) ??
        (where.AND as Array<{ status?: string }> | undefined)?.[1]?.status;
      if (status) {
        filtered = filtered.filter((c) => c.status === status);
      }
      return {
        rows: filtered.slice(skip, skip + take),
        total: filtered.length,
      };
    },

    async findById(id) {
      return candidates.find((c) => c.id === id) ?? null;
    },

    async findByEmail(email) {
      return (
        candidates.find((c) => c.email.toLowerCase() === email.toLowerCase()) ??
        null
      );
    },

    async getMetrics(where) {
      let filtered = [...candidates];
      if (where.departmentId) {
        filtered = filtered.filter(
          (c) => c.departmentId === where.departmentId,
        );
      }
      return {
        total: filtered.length,
        pending: filtered.filter((c) => c.status === 'OFFER_PENDING').length,
        issued: filtered.filter((c) => c.status === 'OFFER_ISSUED').length,
        accepted: filtered.filter(
          (c) =>
            c.status === 'OFFER_ACCEPTED' || c.status === 'DOCUMENTS_SUBMITTED',
        ).length,
        onboarded: filtered.filter((c) => c.status === 'ONBOARDED').length,
      };
    },

    async hasLogin() {
      return false;
    },

    async nextRefNo(year) {
      const prefix = `JCET/APPT/${year}/`;
      const matches = candidates.filter((c) =>
        c.appointmentRefNo.startsWith(prefix),
      );
      const nextNum = matches.length + 1;
      return `${prefix}${String(nextNum).padStart(3, '0')}`;
    },

    async create(data: Prisma.OnboardingCandidateCreateInput) {
      const deptId = (data.department as { connect: { id: number } }).connect
        .id;
      const desigId = (data.designation as { connect: { id: number } }).connect
        .id;
      const dept = departments.find((d) => d.id === deptId)!;
      const desig = designations.find((d) => d.id === desigId)!;
      const record: OnboardingCandidateRecord = {
        id: randomUUID(),
        appointmentRefNo: data.appointmentRefNo,
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email,
        phone: data.phone,
        departmentId: dept.id,
        department: dept,
        designationId: desig.id,
        designation: desig,
        employmentType:
          data.employmentType as OnboardingCandidateRecord['employmentType'],
        qualification: data.qualification,
        specialization: data.specialization ?? null,
        experienceYears: data.experienceYears ?? 0,
        expectedJoiningDate: data.expectedJoiningDate as Date,
        status: data.status as OnboardingCandidateRecord['status'],
        probationMonths: data.probationMonths ?? 12,
        noticePeriodMonths: data.noticePeriodMonths ?? 3,
        documentsChecklist:
          (data.documentsChecklist as Record<string, unknown>) ?? null,
        employeeId: null,
        issuedById: null,
        issuedAt: null,
        joinedAt: null,
        approvalStatus: 'PENDING',
        approvalNote: null,
        decidedById: null,
        decidedAt: null,
        notes: data.notes ?? null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      candidates.push(record);
      return record;
    },

    async update(id, data: Prisma.OnboardingCandidateUpdateInput) {
      const idx = candidates.findIndex((c) => c.id === id);
      if (idx === -1) throw new Error('Not found');
      const current = candidates[idx]!;
      const updated: OnboardingCandidateRecord = {
        ...current,
        firstName: (data.firstName as string) ?? current.firstName,
        lastName: (data.lastName as string) ?? current.lastName,
        email: (data.email as string) ?? current.email,
        phone: (data.phone as string) ?? current.phone,
        status:
          (data.status as OnboardingCandidateRecord['status']) ??
          current.status,
        documentsChecklist:
          (data.documentsChecklist as Record<string, unknown>) ??
          current.documentsChecklist,
        issuedById:
          (data.issuedBy as { connect?: { id?: string } } | undefined)?.connect
            ?.id ?? current.issuedById,
        issuedAt: data.issuedAt ? (data.issuedAt as Date) : current.issuedAt,
        notes: (data.notes as string) ?? current.notes,
        updatedAt: new Date(),
      };
      candidates[idx] = updated;
      return updated;
    },

    async decide(id, _seenUpdatedAt, decision) {
      const idx = candidates.findIndex((c) => c.id === id);
      if (candidates[idx]?.approvalStatus !== 'PENDING') return false;
      candidates[idx] = { ...candidates[idx]!, ...decision };
      return true;
    },

    async findDepartment(id) {
      return departments.find((d) => d.id === id) ?? null;
    },

    async findDesignation(id) {
      return designations.find((d) => d.id === id) ?? null;
    },

    async findRoleByName(name) {
      return roles.find((r) => r.name === name) ?? null;
    },

    async findEmployeeByEmail(email) {
      const emp = employees.find(
        (e) => e.email.toLowerCase() === email.toLowerCase(),
      );
      return emp ? { id: emp.id } : null;
    },

    async codesWithPrefix(prefix) {
      return employees
        .filter((e) => e.employeeCode.startsWith(prefix))
        .map((e) => e.employeeCode);
    },

    async completeOnboarding({ candidateId, employeeInput, userInput }) {
      const idx = candidates.findIndex((c) => c.id === candidateId);
      if (idx === -1) throw new Error('Candidate not found');

      const empId = randomUUID();
      const newEmp = {
        id: empId,
        employeeCode: employeeInput.employeeCode,
        email: employeeInput.email,
        probationEndDate: employeeInput.probationEndDate as Date | undefined,
      };
      employees.push(newEmp);

      if (userInput) {
        users.push({
          id: randomUUID(),
          email: userInput.email,
          roleId: (userInput as { role: { connect: { id: number } } }).role
            .connect.id,
        });
      }

      candidates[idx] = {
        ...candidates[idx]!,
        status: 'ONBOARDED',
        employeeId: empId,
        joinedAt: new Date(),
      };

      return {
        employee: newEmp,
        candidate: candidates[idx]!,
      };
    },
  };

  return { repo, candidates, employees, users, notifications, notifier };
}

test('formatAppointmentLetter generates non-financial terms without salary details', () => {
  const candidateRecord: OnboardingCandidateRecord = {
    id: randomUUID(),
    appointmentRefNo: 'JCET/APPT/2026/001',
    firstName: 'Ananya',
    lastName: 'Bhat',
    email: 'ananya.bhat@gmail.com',
    phone: '9876543210',
    departmentId: 1,
    department: {
      id: 1,
      code: 'CSE',
      name: 'Computer Science and Engineering',
    },
    designationId: 1,
    designation: { id: 1, name: 'Assistant Professor', category: 'TEACHING' },
    employmentType: 'PERMANENT',
    qualification: 'M.Tech, Ph.D (VLSI Design)',
    specialization: 'Embedded Systems',
    experienceYears: 4,
    expectedJoiningDate: new Date('2026-11-20T00:00:00Z'),
    status: 'OFFER_PENDING',
    probationMonths: 12,
    noticePeriodMonths: 3,
    documentsChecklist: null,
    employeeId: null,
    issuedById: null,
    issuedAt: null,
    joinedAt: null,
    approvalStatus: 'APPROVED',
    approvalNote: null,
    decidedById: null,
    decidedAt: null,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const letter = formatAppointmentLetter(candidateRecord);
  assert.equal(letter.refNo, 'JCET/APPT/2026/001');
  assert.equal(letter.candidateName, 'Ananya Bhat');
  assert.equal(letter.designation, 'Assistant Professor');
  assert.equal(letter.department, 'Computer Science and Engineering');
  assert.match(letter.institution.name, /Hubballi/);
  assert.equal(
    letter.institution.address,
    '404/4/5, Hebballi Road, Sai Nagar, Unkal, Hubballi – 580030, Karnataka',
  );
  assert.equal(letter.probationMonths, 12);
  assert.equal(letter.noticePeriodMonths, 3);
  assert.ok(letter.termsAndConditions.length >= 4);
  assert.ok(!JSON.stringify(letter).toLowerCase().includes('salary'));
});

test('HR Admin can create candidate and issue official appointment letter', async () => {
  const { repo, notifier } = createMemoryOnboardingRepository();
  const service = createOnboardingService(repo, notifier);

  const hrAccess: Access = {
    scope: 'all',
    userId: randomUUID(),
    employeeId: randomUUID(),
    departmentId: null,
  };

  const created = await service.create(hrAccess, {
    firstName: 'Ananya',
    lastName: 'Bhat',
    email: 'ananya.bhat@gmail.com',
    phone: '9876543210',
    departmentId: 1,
    designationId: 1,
    employmentType: 'PERMANENT',
    qualification: 'M.Tech, Ph.D (VLSI Design)',
    specialization: 'Embedded Systems',
    experienceYears: 4,
    expectedJoiningDate: '2026-11-20',
    probationMonths: 12,
    noticePeriodMonths: 3,
  });

  assert.equal(created.firstName, 'Ananya');
  assert.equal(
    created.appointmentRefNo,
    `JCET/APPT/${campusDay().getUTCFullYear()}/001`,
  );
  assert.equal(created.status, 'OFFER_PENDING');

  await service.decide(principalAccess, created.id, {
    decision: 'APPROVED',
    updatedAt: created.updatedAt.toISOString(),
  });

  // Issue official letter
  const issued = await service.issueLetter(hrAccess, created.id);
  assert.equal(issued.status, 'OFFER_ISSUED');
  assert.equal(issued.issuedById, hrAccess.userId);
  assert.equal(issued.letter.refNo, created.appointmentRefNo);
  assert.equal(issued.letter.candidateName, 'Ananya Bhat');
  assert.equal(
    issued.letter.institution.name,
    'Jain College of Engineering & Technology (JCET), Hubballi',
  );
});

test('HOD is scoped to own department when viewing candidates and cannot create candidates', async () => {
  const { repo, notifier } = createMemoryOnboardingRepository();
  const service = createOnboardingService(repo, notifier);

  const hrAccess: Access = {
    scope: 'all',
    userId: randomUUID(),
    employeeId: randomUUID(),
    departmentId: null,
  };

  // Add CSE candidate
  await service.create(hrAccess, {
    firstName: 'CSE',
    lastName: 'Prof',
    email: 'cse.prof@gmail.com',
    phone: '9999999991',
    departmentId: 1,
    designationId: 1,
    employmentType: 'PERMANENT',
    qualification: 'M.Tech',
    expectedJoiningDate: '2026-11-20',
  });

  // Add ECE candidate
  await service.create(hrAccess, {
    firstName: 'ECE',
    lastName: 'Prof',
    email: 'ece.prof@gmail.com',
    phone: '9999999992',
    departmentId: 2,
    designationId: 1,
    employmentType: 'PERMANENT',
    qualification: 'M.Tech',
    expectedJoiningDate: '2026-11-20',
  });

  const cseHodAccess: Access = {
    scope: 'department',
    userId: randomUUID(),
    employeeId: randomUUID(),
    departmentId: 1,
  };

  // HOD listing sees only CSE candidate
  const hodList = await service.list(cseHodAccess, {});
  assert.equal(hodList.data.length, 1);
  assert.equal(hodList.data[0]!.departmentId, 1);

  // HOD attempting to create candidate is forbidden
  await assert.rejects(
    () =>
      service.create(cseHodAccess, {
        firstName: 'Unauthorized',
        lastName: 'User',
        email: 'unauth@gmail.com',
        phone: '9999999993',
        departmentId: 1,
        designationId: 1,
        employmentType: 'PERMANENT',
        qualification: 'B.E.',
        expectedJoiningDate: '2026-11-20',
      }),
    { code: 'FORBIDDEN' },
  );
});

test('completing onboarding generates next employee code and creates Employee and User account', async () => {
  const { repo, employees, users, notifications, notifier } =
    createMemoryOnboardingRepository();
  const service = createOnboardingService(repo, notifier);

  const hrAccess: Access = {
    scope: 'all',
    userId: randomUUID(),
    employeeId: randomUUID(),
    departmentId: null,
  };

  const candidate = await service.create(hrAccess, {
    firstName: 'Kavita',
    lastName: 'Deshpande',
    email: 'kavita.deshpande@gmail.com',
    phone: '9888877776',
    departmentId: 1, // CSE
    designationId: 1, // Assistant Professor (TEACHING)
    employmentType: 'PERMANENT',
    qualification: 'Ph.D (Computer Science)',
    expectedJoiningDate: '2026-11-25',
  });

  await service.decide(principalAccess, candidate.id, {
    decision: 'APPROVED',
    updatedAt: candidate.updatedAt.toISOString(),
  });

  const completion = await service.complete(hrAccess, candidate.id, {
    createLoginAccount: true,
    temporaryPassword: 'Jcet@Password2026!',
    joiningDate: '2026-11-25',
  });

  // Since JCET-CSE-001 already exists, next should be JCET-CSE-002
  assert.equal(completion.employee.employeeCode, 'JCET-CSE-002');
  assert.equal(completion.candidate.status, 'ONBOARDED');
  assert.equal(employees.length, 2);
  assert.equal(users.length, 1);
  assert.equal(users[0]!.roleId, 1); // Faculty role

  // Welcome notification dispatched
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0]!.note.kind, 'onboarding_welcome');
  assert(notifications[0]!.note.body.includes('JCET-CSE-002'));
});

test('completing onboarding dates the end of probation for probationary staff only', async () => {
  const { repo, employees, notifier } = createMemoryOnboardingRepository();
  const service = createOnboardingService(repo, notifier);
  const hrAccess: Access = {
    scope: 'all',
    userId: randomUUID(),
    employeeId: randomUUID(),
    departmentId: null,
  };

  const probationEnd = async (
    employmentType: 'PERMANENT' | 'CONTRACT' | 'PROBATIONARY',
    joiningDate: string,
    probationMonths: number,
  ) => {
    const candidate = await service.create(hrAccess, {
      firstName: 'Pavan',
      lastName: 'Naik',
      email: `${randomUUID()}@gmail.com`,
      phone: '9888877776',
      departmentId: 1,
      designationId: 1,
      employmentType,
      qualification: 'M.Tech',
      expectedJoiningDate: '2026-11-25',
      probationMonths,
    });
    await service.decide(principalAccess, candidate.id, {
      decision: 'APPROVED',
      updatedAt: candidate.updatedAt.toISOString(),
    });
    await service.complete(hrAccess, candidate.id, {
      createLoginAccount: false,
      joiningDate,
    });
    return employees.at(-1)!.probationEndDate?.toISOString().slice(0, 10);
  };

  // From the day they joined, not the day they were expected.
  assert.equal(
    await probationEnd('PROBATIONARY', '2026-12-01', 12),
    '2027-12-01',
  );
  assert.equal(
    await probationEnd('PROBATIONARY', '2026-08-31', 6),
    '2027-02-28',
  );
  assert.equal(
    await probationEnd('PROBATIONARY', '2027-08-31', 6),
    '2028-02-29',
  );
  assert.equal(
    await probationEnd('PROBATIONARY', '2028-02-29', 12),
    '2029-02-28',
  );
  assert.equal(await probationEnd('PERMANENT', '2026-12-01', 12), undefined);
  assert.equal(await probationEnd('CONTRACT', '2026-12-01', 12), undefined);

  await assert.rejects(probationEnd('PROBATIONARY', '2026-12-01', 1200));
});

test('a hire needs a phone number and experience the employee record accepts', () => {
  const { phone, experienceYears } = updateCandidateSchema.shape;
  for (const schema of [createCandidateSchema.shape.phone, phone]) {
    assert.equal(schema.safeParse('call office').success, false);
    assert.equal(schema.safeParse('').success, false);
    assert.equal(schema.safeParse('+91 98450 00000').success, true);
  }
  assert.equal(experienceYears.safeParse(75).success, false);
});
