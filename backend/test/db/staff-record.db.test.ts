import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import { createPrismaClient } from '../../src/database/prisma.js';
import { seedReferenceData } from '../../src/database/reference-data.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { defaultGrants, ROLES } from '../../src/modules/auth/permissions.js';
import { startTestApp } from './helpers.js';

const prisma = createPrismaClient(process.env.DATABASE_URL!);

before(() => seedReferenceData(prisma));
after(() => prisma.$disconnect());

class Rollback extends Error {}

/** Runs against the shared database and always undoes the changes. */
async function rolledBack(
  work: (tx: Prisma.TransactionClient) => Promise<void>,
) {
  await assert.rejects(
    prisma.$transaction(
      async (tx) => {
        await work(tx);
        throw new Rollback();
      },
      { timeout: 30_000 },
    ),
    Rollback,
  );
}

/** The data rows of a migration, without its table changes. */
async function runInserts(tx: Prisma.TransactionClient, migration: string) {
  const sql = readFileSync(
    new URL(
      `../../src/database/migrations/${migration}/migration.sql`,
      import.meta.url,
    ),
    'utf8',
  );
  const statements = sql.match(/^(?:INSERT INTO|DELETE FROM) [^;]+;/gm) ?? [];
  assert.ok(statements.length > 0, `${migration} has data`);
  for (const statement of statements) await tx.$executeRawUnsafe(statement);
}

const day = (value: string) => new Date(`${value}T00:00:00Z`);

async function addEmployee(
  tx: Prisma.TransactionClient,
  data: Partial<Prisma.EmployeeUncheckedCreateInput> = {},
) {
  const code = `SR-${randomUUID()}`.toUpperCase();
  const [department, designation] = [
    await tx.department.findUniqueOrThrow({ where: { code: 'CSE' } }),
    await tx.designation.findUniqueOrThrow({
      where: { name: 'Assistant Professor' },
    }),
  ];
  return tx.employee.create({
    data: {
      employeeCode: code,
      firstName: 'Record',
      lastName: 'Test',
      email: `${code.toLowerCase()}@jcet.test`,
      departmentId: department.id,
      designationId: designation.id,
      employmentType: 'CONTRACT',
      joiningDate: day('2020-06-01'),
      ...data,
    },
  });
}

test('service history starts from the current position of each employee', () =>
  rolledBack(async (tx) => {
    await tx.employeeServiceEvent.deleteMany();
    const archive = (resourceId: string, createdAt: string) =>
      tx.auditLog.create({
        data: {
          action: 'employee.archive',
          resource: 'employee',
          resourceId,
          createdAt: new Date(createdAt),
        },
      });
    const active = await addEmployee(tx);
    const future = await addEmployee(tx, { joiningDate: day('2099-07-01') });
    const archived = await addEmployee(tx, { status: 'ARCHIVED' });
    // 20:00 UTC is already the next day at the college.
    await archive(archived.id, '2026-02-10T20:00:00Z');
    await archive(archived.id, '2025-01-01T06:00:00Z');
    const neverJoined = await addEmployee(tx, {
      status: 'ARCHIVED',
      joiningDate: day('2026-08-01'),
    });
    await archive(neverJoined.id, '2026-07-01T06:00:00Z');
    const unknown = await addEmployee(tx, { status: 'ARCHIVED' });

    const historyOf = async (employeeId: string) =>
      (
        await tx.employeeServiceEvent.findMany({
          where: { employeeId },
          orderBy: [{ effectiveDate: 'asc' }, { kind: 'asc' }],
        })
      ).map((row) => [
        row.kind,
        row.effectiveDate.toISOString().slice(0, 10),
        row.departmentId,
        row.designationId,
        row.employmentType,
      ]);
    const post = [active.departmentId, active.designationId, 'CONTRACT'];
    const today = campusDay().toISOString().slice(0, 10);

    // The second run must change nothing.
    for (let run = 0; run < 2; run += 1) {
      await runInserts(tx, '20261225090000_staff_record');
      assert.deepEqual(await historyOf(active.id), [
        ['OPENING', today, ...post],
      ]);
      assert.deepEqual(await historyOf(future.id), [
        ['OPENING', '2099-07-01', ...post],
      ]);
      assert.deepEqual(await historyOf(archived.id), [
        ['OPENING', '2026-02-11', ...post],
        ['LEFT', '2026-02-11', ...post],
      ]);
      assert.deepEqual(await historyOf(neverJoined.id), [
        ['OPENING', '2026-08-01', ...post],
        ['LEFT', '2026-08-01', ...post],
      ]);
      assert.deepEqual(await historyOf(unknown.id), []);
    }
  }));

test('the migrations grant exactly what the permission matrix says', () =>
  rolledBack(async (tx) => {
    const changed = ['employee.update.own', 'employee.read_sensitive.own'];
    await tx.permission.deleteMany({
      where: {
        OR: [
          { key: { startsWith: 'exit.' } },
          { key: { startsWith: 'appraisal.' } },
        ],
      },
    });
    await tx.rolePermission.deleteMany({
      where: {
        role: { name: { in: ['Principal', 'HOD'] } },
        permission: { key: { in: changed } },
      },
    });
    // The Principal before 26 December 2026: none of HR's or IT's powers.
    const hrOnly = defaultGrants('HR Admin').filter((key) =>
      /\.(manage|create|update|archive|record|clear|read_sensitive)\.all$/.test(
        key,
      ),
    );
    const itOnly = ['timetable.manage', 'substitution.assign', 'role.manage'];
    await tx.rolePermission.deleteMany({
      where: {
        role: { name: 'Principal' },
        permission: {
          key: {
            in: [
              ...hrOnly.filter((key) => !/^(circular|exam_duty)/.test(key)),
              ...itOnly.map((key) => `${key}.all`),
              'settings.manage.all',
              'attendance_correction.approve.all',
            ],
          },
        },
      },
    });

    for (let run = 0; run < 2; run += 1) {
      await runInserts(tx, '20261225090000_staff_record');
      await runInserts(tx, '20261225110000_employee_exits');
      await runInserts(tx, '20261225140000_appraisals');
      await runInserts(tx, '20261226200000_principal_full_access');
      await runInserts(tx, '20261227120000_attendance_timings_permission');
      for (const name of ROLES) {
        const role = await tx.role.findUniqueOrThrow({
          where: { name },
          select: { permissions: { select: { permission: true } } },
        });
        assert.deepEqual(
          role.permissions.map((row) => row.permission.key).sort(),
          defaultGrants(name).sort(),
          name,
        );
      }
    }
  }));

test('the new leave types give no days until HR adds a policy', async () => {
  const types = await prisma.leaveType.findMany({
    where: { code: { in: ['MATERNITY', 'PATERNITY', 'COMP_OFF'] } },
    orderBy: { code: 'asc' },
  });
  assert.deepEqual(
    types.map((type) => [
      type.code,
      type.name,
      type.yearlyQuota,
      type.allowHalfDay,
      type.carryForwardMax,
      type.active,
    ]),
    [
      ['COMP_OFF', 'Compensatory Off', 0, true, 0, true],
      ['MATERNITY', 'Maternity Leave', 0, false, 0, true],
      ['PATERNITY', 'Paternity Leave', 0, false, 0, true],
    ],
  );
  assert.equal(
    await prisma.leavePolicy.count({
      where: { code: { in: types.map((type) => type.code) } },
    }),
    0,
  );
});

test('every new table stores and returns a full row', () =>
  rolledBack(async (tx) => {
    const date = day('2026-05-04');
    const role = await tx.role.findUniqueOrThrow({
      where: { name: 'HR Admin' },
    });
    const { id: userId } = await tx.user.create({
      data: {
        email: `${randomUUID()}@jcet.test`,
        passwordHash: 'x',
        roleId: role.id,
      },
    });
    const employee = await addEmployee(tx, {
      probationEndDate: date,
      contractEndDate: date,
      retirementDate: date,
    });
    assert.deepEqual(employee.retirementDate, date);
    const employeeId = employee.id;

    const personal = {
      employeeId,
      gender: 'TRANSGENDER',
      dateOfBirth: date,
      socialCategory: 'OBC',
      religiousCommunity: 'OTHER',
      hasDisability: false,
      teachingSince: date,
      highestQualificationLevel: 'POST_DOCTORATE',
      teachingEligibility: 'PG_DIPLOMA',
      disciplineCategory: 'a',
      disciplineGroup: 'b',
      nonTeachingYears: 2,
      aicteId: 'c',
      vtuId: 'd',
      orcidId: 'e',
      scopusId: 'f',
      address: 'g',
      emergencyContactName: 'h',
      emergencyContactRelation: 'i',
      emergencyContactPhone: 'j',
      bloodGroup: 'k',
    } as const;
    assert.partialDeepStrictEqual(
      await tx.employeePersonalDetails.create({ data: personal }),
      personal,
    );

    // Same-day rows sort by kind, in this order.
    const kinds = ['PAST', 'JOINED', 'OPENING', 'CHANGED', 'LEFT'] as const;
    for (const kind of kinds.toReversed()) {
      await tx.employeeServiceEvent.create({
        data: {
          employeeId,
          kind,
          effectiveDate: date,
          departmentId: employee.departmentId,
          designationId: employee.designationId,
          employmentType: 'VISITING',
          orderRef: 'JCET/1',
          recordedById: userId,
        },
      });
    }
    const events = await tx.employeeServiceEvent.findMany({
      where: { employeeId },
      orderBy: { kind: 'asc' },
    });
    assert.deepEqual(
      events.map((event) => event.kind),
      kinds,
    );

    await tx.staffReminder.create({
      data: { employeeId, kind: 'EXIT_OVERDUE', dueDate: date },
    });

    const exit = {
      employeeId,
      type: 'RESIGNATION',
      reason: 'r',
      noticeDate: date,
      noticePeriodMonths: 3,
      lastWorkingDay: date,
      approver: 'SUPER_ADMIN',
      raisedById: userId,
      decidedById: userId,
      decidedAt: date,
      decisionNote: 'n',
      completedAt: date,
      letterRefNo: `T-${employeeId}`,
    } as const;
    const savedExit = await tx.exitRequest.create({
      data: {
        ...exit,
        clearances: {
          create: {
            section: 'LIBRARY',
            clearedAt: date,
            clearedByName: 'x',
            recordedById: userId,
            note: 'y',
          },
        },
      },
      include: { clearances: true },
    });
    assert.partialDeepStrictEqual(savedExit, { ...exit, status: 'PENDING' });
    assert.equal(savedExit.clearances.length, 1);

    const training = {
      employeeId,
      title: 't',
      organiser: 'o',
      mode: 'HYBRID',
      startDate: date,
      endDate: date,
      duration: 7.5,
      durationUnit: 'HOURS',
      certificateNumber: 'c',
    } as const;
    assert.partialDeepStrictEqual(
      await tx.trainingRecord.create({ data: training }),
      training,
    );

    const { id: academicYearId } = await tx.academicYear.create({
      data: { name: employeeId, startDate: date, endDate: date },
    });
    const appraisal = {
      employeeId,
      academicYearId,
      facts: { a: 1 },
      scoring: { b: 2 },
      submittedAt: date,
      returnNote: 'n',
      hodReview: { c: 3 },
      hodReviewedById: userId,
      hodReviewedAt: date,
      finalReview: { d: 4 },
      finalisedById: userId,
      finalisedAt: date,
      hodConfidentialScore: 8.5,
      hodConfidentialNote: 'e',
      finalConfidentialScore: 9,
      finalConfidentialNote: 'f',
    };
    assert.partialDeepStrictEqual(
      await tx.appraisal.create({ data: appraisal }),
      { ...appraisal, status: 'DRAFT', selfReport: {} },
    );
  }));

test('an HOD can change their own phone, but nothing else', async (t) => {
  const app = await startTestApp();
  t.after(async () => {
    const created = { employeeCode: 'JCET-SR-001' };
    await prisma.user.deleteMany({ where: { employee: created } });
    await prisma.employee.deleteMany({ where: created });
    await app.stop();
  });
  const hod = await app.person({
    key: 'sr-hod',
    role: 'HOD',
    code: 'JCET-SR-001',
    department: 'CSE',
  });
  const path = `/employees/${hod.id}`;
  const phone = '+91 98450 11222';
  const saved = await app.request('PATCH', path, hod.token, { phone });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.phone, phone);
  assert.equal(
    (await app.request('PATCH', path, hod.token, { firstName: 'X' })).status,
    403,
  );
});
