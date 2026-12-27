import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createEmployeeBulkImportHandler } from '../src/modules/employees/employee-bulk-import.js';
import {
  DEFAULT_INSTITUTION_SETTINGS,
  institutionSettingsSchema,
} from '../src/modules/settings/settings.schema.js';

test('settings saved with the removed rules still load, without them', () => {
  const { hrRules, ...rest } = DEFAULT_INSTITUTION_SETTINGS;
  const saved = institutionSettingsSchema.parse({
    ...rest,
    hrRules: { ...hrRules, workingHoursStart: '08:30 AM' },
  });
  assert.deepEqual(saved.hrRules, hrRules);
});

test('institutionSettingsSchema accepts defaults and rejects invalid workload bounds', () => {
  assert.equal(
    institutionSettingsSchema.safeParse(DEFAULT_INSTITUTION_SETTINGS).success,
    true,
  );
  assert.equal(
    institutionSettingsSchema.safeParse({
      ...DEFAULT_INSTITUTION_SETTINGS,
      hrRules: {
        ...DEFAULT_INSTITUTION_SETTINGS.hrRules,
        workloadAssistantProf: 99,
      },
    }).success,
    false,
  );
});

test('employee bulk import validates dry-run rows, skips duplicates, and commits valid rows', async () => {
  const created: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const mockPrisma = {
    department: {
      async findMany() {
        return [{ id: 1, code: 'CSE', name: 'Computer Science' }];
      },
    },
    designation: {
      async findMany() {
        return [{ id: 10, name: 'Assistant Professor' }];
      },
    },
    employee: {
      async findMany() {
        return [
          {
            employeeCode: 'JCET-CSE-001',
            email: 'existing@jcethbl.edu.in',
            biometricPin: '101',
          },
        ];
      },
    },
    // Only the transaction can write; test/db covers undoing a failed one.
    async $transaction(work: (tx: unknown) => Promise<unknown>) {
      const store =
        (list: Array<Record<string, unknown>>) =>
        async ({ data }: { data: (typeof list)[number] | typeof list }) => {
          list.push(...[data].flat());
        };
      return work({
        employee: { createMany: store(created) },
        employeeServiceEvent: { createMany: store(events) },
        auditLog: { create: store(audits) },
      });
    },
  } as unknown as PrismaClient;

  const handler = createEmployeeBulkImportHandler(mockPrisma);

  const rows = [
    {
      employeeCode: 'JCET-CSE-101',
      biometricPin: '105',
      firstName: 'Asha',
      lastName: 'Kulkarni',
      email: 'asha@jcethbl.edu.in',
      departmentCode: 'CSE',
      designationName: 'Assistant Professor',
      joiningDate: '2026-08-01',
    },
    {
      employeeCode: 'JCET-CSE-102',
      biometricPin: '101',
      firstName: 'PinDup',
      lastName: 'User',
      email: 'pindup@jcethbl.edu.in',
      departmentCode: 'CSE',
      designationName: 'Assistant Professor',
      joiningDate: '2026-08-01',
    },
    {
      employeeCode: 'JCET-CSE-001',
      firstName: 'Dup',
      lastName: 'User',
      email: 'dup@jcethbl.edu.in',
      departmentCode: 'CSE',
      designationName: 'Assistant Professor',
      joiningDate: '2026-08-01',
    },
    {
      employeeCode: 'JCET-BAD-002',
      firstName: 'Bad',
      lastName: 'Dept',
      email: 'bad@jcethbl.edu.in',
      departmentCode: 'UNKNOWN',
      designationName: 'Assistant Professor',
      joiningDate: '2026-08-01',
    },
  ];

  let statusCode = 0;
  let jsonBody: Record<string, unknown> | undefined;
  const makeRes = () =>
    ({
      locals: { access: { userId: 'admin-1', scope: 'all' } },
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(body: Record<string, unknown>) {
        jsonBody = body;
        return this;
      },
    }) as unknown as Response;

  // Dry run does not write
  await handler(
    { body: { dryRun: true, rows }, ip: '127.0.0.1' } as Request,
    makeRes(),
  );
  assert.equal(statusCode, 200);
  const dryData = (jsonBody as { data: Record<string, unknown> }).data;
  assert.equal(dryData.validOrCreatedCount, 1);
  assert.equal(dryData.skippedCount, 2);
  assert.equal(dryData.errorCount, 1);
  assert.equal(created.length, 0);
  assert.equal(audits.length, 0);

  // Commit writes only the 1 valid row with its biometricPin
  await handler(
    { body: { dryRun: false, rows }, ip: '127.0.0.1' } as Request,
    makeRes(),
  );
  assert.equal(statusCode, 201);
  assert.equal(created.length, 1);
  assert.equal(created[0]?.employeeCode, 'JCET-CSE-101');
  assert.equal(created[0]?.biometricPin, '105');
  assert.equal(events.length, 1);
  assert.partialDeepStrictEqual(events[0], {
    employeeId: created[0]?.id,
    kind: 'JOINED',
    recordedById: 'admin-1',
  });
  assert.equal(audits.length, 1);
  assert.partialDeepStrictEqual(audits[0], {
    action: 'employee.bulk_import',
    afterJson: { createdCount: 1, totalRows: 4 },
  });
});
