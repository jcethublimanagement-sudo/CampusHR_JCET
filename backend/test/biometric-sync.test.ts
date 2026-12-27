import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { envSchema } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/error.js';
import { createAttendanceRouter } from '../src/modules/attendance/attendance.routes.js';
import { biometricImportPayloadSchema } from '../src/modules/attendance/attendance.schema.js';
import { createAuthService } from '../src/modules/auth/auth.service.js';
import { createMemoryAuthRepository } from './fakes.js';
import { createMemoryAttendanceRepository } from './attendance-memory.js';
import { createAttendanceService } from '../src/modules/attendance/attendance.service.js';

const hrAccess = {
  userId: 'hr-1',
  scope: 'all' as const,
  employeeId: null,
  departmentId: null,
};
const NOV_4 = new Date(Date.UTC(2026, 10, 4));

/** Sends one upload of AUTO scans at campus times on 4 November. */
function upload(
  service: ReturnType<typeof createAttendanceService>,
  ...times: string[]
) {
  return service.syncBiometricPunches({
    deviceId: 'ESSL:SN1',
    punches: times.map((time) => ({
      employeeCode: 'JCET-CSE-001',
      timestamp: `2026-11-04T${time}:00+05:30`,
      punchType: 'AUTO' as const,
    })),
  });
}
const campusHm = (date?: Date | null) =>
  date?.toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  }) ?? null;

test('separate uploads make the first scan check-in and the last check-out, in any order', async () => {
  for (const uploads of [
    [['09:00'], ['17:00']],
    [['17:00'], ['09:00']],
    [['13:00'], ['17:00'], ['09:00']],
    [['09:00', '13:00'], ['17:00']],
  ]) {
    const repo = createMemoryAttendanceRepository();
    const service = createAttendanceService(repo);
    for (const times of uploads) await upload(service, ...times);
    const day = await repo.findByEmployeeAndDate('emp-1', NOV_4);
    assert.equal(campusHm(day?.checkIn), '09:00', JSON.stringify(uploads));
    assert.equal(campusHm(day?.checkOut), '17:00', JSON.stringify(uploads));
    assert.equal(day?.status, 'PRESENT');
  }
});

test('a morning upload alone has no check-out, and a repeat scan does not add one', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);
  await upload(service, '09:00');
  await upload(service, '09:02');
  const day = await repo.findByEmployeeAndDate('emp-1', NOV_4);
  assert.equal(campusHm(day?.checkIn), '09:00');
  assert.equal(day?.checkOut, null);
  assert.equal(day?.status, 'PRESENT');
});

test('sending the machine history again changes nothing', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);
  await upload(service, '09:00', '17:00');
  const before = {
    ...(await repo.findByEmployeeAndDate('emp-1', NOV_4)),
  };
  for (const times of [['09:00', '17:00'], ['09:00'], ['17:00']]) {
    const again = await upload(service, ...times);
    assert.equal(again.recordsCreatedOrUpdated, 0);
  }
  assert.deepEqual(await repo.findByEmployeeAndDate('emp-1', NOV_4), before);
});

test('machine and file data never replace on duty, on leave or a day entered by hand', async () => {
  for (const [status, source] of [
    ['ON_DUTY', 'WEB'],
    ['ON_LEAVE', 'WEB'],
    ['ABSENT', 'MANUAL'],
  ] as const) {
    const repo = createMemoryAttendanceRepository();
    const service = createAttendanceService(repo);
    await repo.recordPunch({
      employeeId: 'emp-1',
      date: NOV_4,
      status,
      source,
    });
    const synced = await upload(service, '09:00', '17:00');
    const imported = await service.importBiometricRows(hrAccess, {
      deviceId: 'FILE',
      rows: [{ employeeCode: 'JCET-CSE-001', date: '2026-11-04' }],
    });
    assert.equal(synced.skippedCount, 1);
    assert.equal(imported.skippedCount, 1);
    const day = await repo.findByEmployeeAndDate('emp-1', NOV_4);
    assert.equal(day?.status, status);
    assert.equal(day?.source, source);
    assert.equal(day?.checkIn, null);
  }
});

test('syncBiometricPunches processes check-in, check-out and status correctly', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);

  // 1. Sync batch of punches for JCET-CSE-001: 09:05 AM (check-in) and 17:15 PM (check-out)
  const result = await service.syncBiometricPunches({
    deviceId: 'JCET-BIO-01',
    location: 'Main Gate Terminal',
    punches: [
      {
        employeeCode: 'JCET-CSE-001',
        timestamp: '2026-11-04T09:05:00.000+05:30',
        punchType: 'AUTO',
        verificationType: 'FINGERPRINT',
      },
      {
        employeeCode: 'JCET-CSE-001',
        timestamp: '2026-11-04T17:15:00.000+05:30',
        punchType: 'AUTO',
        verificationType: 'FINGERPRINT',
      },
    ],
  });

  assert.equal(result.syncedCount, 2);
  assert.equal(result.unmatchedCount, 0);
  assert.equal(result.recordsCreatedOrUpdated, 1);
  assert.equal(result.deviceId, 'JCET-BIO-01');

  // Verify the record in repository
  const date = new Date(Date.UTC(2026, 10, 4));
  const record = await repo.findByEmployeeAndDate('emp-1', date);
  assert.ok(record);
  assert.equal(record.status, 'PRESENT');
  assert.equal(record.source, 'BIOMETRIC');
  assert.ok(record.checkIn);
  assert.ok(record.checkOut);
  assert.equal(record.checkIn.toISOString(), '2026-11-04T03:35:00.000Z');
  assert.equal(record.checkOut.toISOString(), '2026-11-04T11:45:00.000Z');
});

test('syncBiometricPunches marks LATE when punch is after grace period', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);

  // Work start 09:00 + 15m grace = 09:15 cutoff. Punch at 09:30 AM should be LATE.
  await service.syncBiometricPunches({
    deviceId: 'JCET-BIO-02',
    punches: [
      {
        employeeCode: 'JCET-CSE-001',
        timestamp: '2026-11-04T09:30:00.000+05:30',
        punchType: 'AUTO',
      },
      {
        employeeCode: 'JCET-CSE-001',
        timestamp: '2026-11-04T17:00:00.000+05:30',
        punchType: 'AUTO',
      },
    ],
  });

  const date = new Date(Date.UTC(2026, 10, 4));
  const record = await repo.findByEmployeeAndDate('emp-1', date);
  assert.ok(record);
  assert.equal(record.status, 'LATE');
});

test('syncBiometricPunches marks HALF_DAY when work duration is less than 4 hours', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);

  // Check-in at 09:00, check-out at 12:00 (3 hours < 4 hour half-day threshold)
  await service.syncBiometricPunches({
    deviceId: 'JCET-BIO-03',
    punches: [
      {
        employeeCode: 'JCET-CSE-001',
        timestamp: '2026-11-04T09:00:00.000+05:30',
        punchType: 'AUTO',
      },
      {
        employeeCode: 'JCET-CSE-001',
        timestamp: '2026-11-04T12:00:00.000+05:30',
        punchType: 'AUTO',
      },
    ],
  });

  const date = new Date(Date.UTC(2026, 10, 4));
  const record = await repo.findByEmployeeAndDate('emp-1', date);
  assert.ok(record);
  assert.equal(record.status, 'HALF_DAY');
});

test('syncBiometricPunches identifies and reports unmatched employee codes', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);

  const result = await service.syncBiometricPunches({
    deviceId: 'JCET-BIO-01',
    punches: [
      {
        employeeCode: 'JCET-CSE-001',
        timestamp: '2026-11-04T09:00:00.000+05:30',
        punchType: 'AUTO',
      },
      {
        employeeCode: 'NON_EXISTENT_CODE_999',
        timestamp: '2026-11-04T09:02:00.000+05:30',
        punchType: 'AUTO',
      },
    ],
  });

  assert.equal(result.syncedCount, 1);
  assert.equal(result.unmatchedCount, 1);
  assert.deepEqual(result.unmatchedCodes, ['NON_EXISTENT_CODE_999']);
});

test('importBiometricRows ingests batch log rows from external attendance systems', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);

  const result = await service.importBiometricRows(hrAccess, {
    deviceId: 'eTimeTrackLite_Export',
    rows: [
      {
        employeeCode: 'JCET-CSE-001',
        date: '2026-11-03',
        checkIn: '2026-11-03T08:55:00.000+05:30',
        checkOut: '2026-11-03T17:05:00.000+05:30',
        status: 'PRESENT',
        notes: 'Monthly batch log import',
      },
      {
        employeeCode: 'GHOST_STAFF',
        date: '2026-11-03',
      },
    ],
  });

  assert.equal(result.importedCount, 1);
  assert.equal(result.unmatchedCount, 1);
  assert.deepEqual(result.unmatchedCodes, ['GHOST_STAFF']);
  assert.equal(result.recordsCreatedOrUpdated, 1);

  const date = new Date(Date.UTC(2026, 10, 3));
  const record = await repo.findByEmployeeAndDate('emp-1', date);
  assert.ok(record);
  assert.equal(record.status, 'PRESENT');
  assert.equal(record.source, 'BIOMETRIC');
  assert.equal(record.notes, 'Monthly batch log import');
});

test('an import leaves out rows with impossible times and says which', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);
  const employeeCode = 'JCET-CSE-001';
  const result = await service.importBiometricRows(hrAccess, {
    deviceId: 'CSV_IMPORT',
    rows: [
      {
        employeeCode,
        date: '2026-11-03',
        checkIn: '2026-11-03T17:00:00+05:30',
        checkOut: '2026-11-03T09:00:00+05:30',
      },
      {
        employeeCode,
        date: '2026-11-04',
        checkIn: '2026-11-03T09:00:00+05:30',
      },
      // Left before the college day starts: no invented check-in after it.
      {
        employeeCode,
        date: '2026-11-05',
        checkOut: '2026-11-05T07:00:00+05:30',
      },
    ],
  });
  assert.equal(result.importedCount, 1);
  assert.deepEqual(
    result.rejectedRows.map(({ date, problem }) => [date, problem]),
    [
      ['2026-11-03', 'Check-out is before check-in.'],
      [
        '2026-11-04',
        'Check-in and check-out must be on the same date as the record.',
      ],
    ],
  );
  const early = await repo.findByEmployeeAndDate(
    'emp-1',
    new Date('2026-11-05T00:00:00Z'),
  );
  assert.equal(early?.checkIn ?? null, null);
});

test('only allowed machines are listed, with no contact until one is heard', async () => {
  const service = createAttendanceService(createMemoryAttendanceRepository());
  assert.deepEqual(await service.getBiometricDevices([]), []);
  assert.deepEqual(await service.getBiometricDevices(['SN1']), [
    { serialNumber: 'SN1', lastContactAt: null },
  ]);
});

test('import times must say their time zone', () => {
  const parse = (checkIn: string) =>
    biometricImportPayloadSchema.safeParse({
      rows: [{ employeeCode: 'A', date: '2026-11-04', checkIn }],
    }).success;
  assert.equal(parse('2026-11-04T09:00:00+05:30'), true);
  assert.equal(parse('2026-11-04T09:00:00'), false);
  assert.equal(parse('morning'), false);
});

test('terminal sync requires an explicitly configured credential', async () => {
  const env = envSchema.parse({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://localhost/test',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
    CORS_ORIGIN: 'http://localhost:5173',
  });
  assert.equal(env.BIOMETRIC_SYNC_SECRET, undefined);
  const key = randomUUID();
  const auth = createAuthService(
    createMemoryAuthRepository([]).repo,
    env.JWT_ACCESS_SECRET,
  );
  const repo = createMemoryAttendanceRepository();
  const attendance = createAttendanceService(repo);
  const app = express();
  app.use(express.json());
  app.use(
    '/disabled',
    createAttendanceRouter(auth, attendance, env.BIOMETRIC_SYNC_SECRET),
  );
  app.use('/configured', createAttendanceRouter(auth, attendance, key));
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const submit = (mount: string, credential: string) =>
      fetch(`http://127.0.0.1:${address.port}/${mount}/biometric/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-biometric-key': credential,
        },
        body: JSON.stringify({
          deviceId: 'QA',
          punches: [
            {
              employeeCode: 'JCET-CSE-001',
              timestamp: '2026-11-04T09:05:00.000+05:30',
            },
          ],
        }),
      });
    assert.equal((await submit('disabled', key)).status, 401);
    assert.equal((await submit('configured', randomUUID())).status, 401);
    const accepted = await submit('configured', key);
    assert.equal(accepted.status, 200);
    const result = await accepted.json();
    assert.equal(result.data.syncedCount, 1);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('attendance days and lateness follow campus time (IST), not UTC', async () => {
  const repo = createMemoryAttendanceRepository();
  const service = createAttendanceService(repo);

  await service.syncBiometricPunches({
    deviceId: 'JCET-BIO-IST',
    punches: [
      // 09:10 IST is within the 09:00 + 15 minute grace: PRESENT, on 4 Nov.
      {
        employeeCode: 'JCET-CSE-001',
        timestamp: '2026-11-04T09:10:00.000+05:30',
        punchType: 'AUTO',
      },
      {
        employeeCode: 'JCET-CSE-001',
        timestamp: '2026-11-04T17:00:00.000+05:30',
        punchType: 'AUTO',
      },
      // 00:30 IST on 6 Nov is still 5 Nov in UTC; it belongs to 6 Nov.
      {
        employeeCode: 'JCET-CSE-001',
        timestamp: '2026-11-06T00:30:00.000+05:30',
        punchType: 'AUTO',
      },
    ],
  });

  const nov4 = await repo.findByEmployeeAndDate(
    'emp-1',
    new Date(Date.UTC(2026, 10, 4)),
  );
  assert.equal(nov4?.status, 'PRESENT');
  assert.equal(
    await repo.findByEmployeeAndDate('emp-1', new Date(Date.UTC(2026, 10, 5))),
    null,
  );
  assert.ok(
    await repo.findByEmployeeAndDate('emp-1', new Date(Date.UTC(2026, 10, 6))),
  );
});
