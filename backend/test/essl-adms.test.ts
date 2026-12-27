import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import type { AttendanceService } from '../src/modules/attendance/attendance.service.js';
import {
  createEsslAdmsRouter,
  parseAllowedSerials,
  parseEsslAttLog,
} from '../src/modules/attendance/essl-adms.routes.js';

test('parseEsslAttLog parses multi-line eSSL tab-separated punches into IST timestamps', () => {
  const payload = [
    '101\t2026-12-16 08:42:15\t0\t15\t0\t0',
    'JCET-CSE-002\t2026-12-16 17:10:00\t1\t1\t0\t0',
    'malformed-line',
    '',
  ].join('\r\n');

  const parsed = parseEsslAttLog(payload);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], {
    pin: '101',
    timestamp: '2026-12-16T08:42:15+05:30',
    punchType: 'AUTO',
    verificationType: 'FACE',
  });
  assert.deepEqual(parsed[1], {
    pin: 'JCET-CSE-002',
    timestamp: '2026-12-16T17:10:00+05:30',
    punchType: 'OUT',
    verificationType: 'FINGERPRINT',
  });
});

test('parseAllowedSerials normalizes comma-separated serial allowlist', () => {
  const set = parseAllowedSerials(' bwxp123 , BWXP456 ,, ');
  assert.equal(set.size, 2);
  assert.equal(set.has('BWXP123'), true);
  assert.equal(set.has('BWXP456'), true);
});

test('eSSL ADMS router enforces SN allowlist, answers handshake, and syncs ATTLOG via biometricPin', async (context) => {
  const warned = context.mock.method(console, 'warn', () => {});
  const syncedCalls: Array<Record<string, unknown>> = [];
  const mockAttendance = {
    async syncBiometricPunches(payload: Record<string, unknown>) {
      syncedCalls.push(payload);
      return { processed: 1, unmatchedCodes: ['999'] };
    },
  } as unknown as AttendanceService;

  const contacts: string[] = [];
  const mockPrisma = {
    employee: {
      async findMany() {
        return [{ employeeCode: 'JCET-CSE-001', biometricPin: '101' }];
      },
    },
    biometricDevice: {
      async upsert({ where }: { where: { serialNumber: string } }) {
        contacts.push(where.serialNumber);
        // The first save fails; the machine must still get its answer.
        if (contacts.length === 1) throw new Error('Database is asleep');
      },
    },
  } as unknown as PrismaClient;

  const app = express();
  app.use(
    '/iclock',
    createEsslAdmsRouter(mockAttendance, mockPrisma, 'SN-LBM01'),
  );

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  const base = `http://127.0.0.1:${port}`;

  try {
    // Unknown serial -> 403
    const badSn = await fetch(`${base}/iclock/cdata?SN=ROGUE-999`);
    assert.equal(badSn.status, 403);

    // Valid handshake -> 200 with TimeZone=330 and Realtime=1
    const handshake = await fetch(
      `${base}/iclock/cdata?SN=SN-LBM01&options=all`,
    );
    assert.equal(handshake.status, 200);
    const handshakeText = await handshake.text();
    assert.match(handshakeText, /GET OPTION FROM: SN-LBM01/);
    assert.match(handshakeText, /TimeZone=330/);
    assert.match(handshakeText, /Realtime=1/);
    assert.match(handshakeText, /^Delay=60$/m);

    // Valid ATTLOG push -> resolves PIN 101 to JCET-CSE-001 and returns OK: 1
    const pushRes = await fetch(
      `${base}/iclock/cdata?SN=SN-LBM01&table=ATTLOG&Stamp=123`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: '101\t2026-12-16 08:45:00\t0\t15\t0\t0\n',
      },
    );
    assert.equal(pushRes.status, 200);
    assert.equal(await pushRes.text(), 'OK: 1');
    assert.equal(syncedCalls.length, 1);
    const punches = syncedCalls[0]?.punches as Array<Record<string, unknown>>;
    assert.equal(punches[0]?.employeeCode, 'JCET-CSE-001');
    assert.equal(punches[0]?.verificationType, 'FACE');
    assert.equal(punches[0]?.deviceId, 'ESSL:SN-LBM01');

    // Someone can see that a PIN belongs to nobody.
    assert.match(
      String(warned.mock.calls[0]?.arguments[0]),
      /SN-LBM01.*PIN 999/,
    );

    // Heartbeat
    const hb = await fetch(`${base}/iclock/getrequest?SN=SN-LBM01`);
    assert.equal(hb.status, 200);
    assert.equal(await hb.text(), 'OK');

    // Retried after the failed save, then not written again on every poll,
    // and never for a serial that is not allowed.
    assert.deepEqual(contacts, ['SN-LBM01', 'SN-LBM01']);
  } finally {
    server.close();
  }
});

test('with a relay secret set, a known serial number alone is refused', async () => {
  const secret = 'relay-secret-for-tests';
  const contacts: string[] = [];
  const prisma = {
    biometricDevice: {
      async upsert({ where }: { where: { serialNumber: string } }) {
        contacts.push(where.serialNumber);
      },
    },
  } as unknown as PrismaClient;
  const app = express();
  app.use(
    '/iclock',
    createEsslAdmsRouter({} as AttendanceService, prisma, 'SN-1', secret),
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  const ask = async (method: string, path: string, sent?: string) =>
    (
      await fetch(`http://127.0.0.1:${port}/iclock/${path}?SN=SN-1`, {
        method,
        headers: sent ? { 'x-campushr-relay-secret': sent } : {},
      })
    ).status;
  try {
    for (const [method, path] of [
      ['GET', 'cdata'],
      ['POST', 'cdata'],
      ['GET', 'getrequest'],
      ['POST', 'devicecmd'],
    ] as const) {
      assert.equal(await ask(method, path), 403);
      assert.equal(await ask(method, path, 'wrong'), 403);
      assert.deepEqual(contacts, []);
    }
    assert.equal(await ask('GET', 'getrequest', secret), 200);
    assert.equal(await ask('POST', 'cdata', secret), 200);
  } finally {
    server.close();
  }
});
