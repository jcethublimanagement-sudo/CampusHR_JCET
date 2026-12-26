import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createRelay } from '../../scripts/essl-relay.mjs';

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('the eSSL relay forwards only device routes, and fails when CampusHR is down', async () => {
  const seen: string[] = [];
  const campushr = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push(`${req.method} ${req.url} ${body}`);
    res.end('OK: 1');
  });
  const relay = createRelay(await listen(campushr), () => {});
  const base = await listen(relay);
  const punch = '101\t2026-12-25 09:00:00\t0\t15';

  try {
    const sent = await fetch(`${base}/iclock/cdata?SN=ABC&table=ATTLOG`, {
      method: 'POST',
      body: punch,
    });
    assert.equal(sent.headers.get('content-length'), '5');
    assert.equal(await sent.text(), 'OK: 1');
    assert.deepEqual(seen, [`POST /iclock/cdata?SN=ABC&table=ATTLOG ${punch}`]);

    assert.equal((await fetch(`${base}/api/v1/auth/login`)).status, 404);
    assert.equal(seen.length, 1);

    campushr.closeAllConnections();
    campushr.close();
    assert.equal((await fetch(`${base}/iclock/getrequest?SN=ABC`)).status, 502);
  } finally {
    relay.closeAllConnections();
    relay.close();
    campushr.close();
  }
});

test('the eSSL relay adds its own secret and drops one sent to it', async () => {
  const seen: unknown[] = [];
  const campushr = createServer((req, res) => {
    seen.push(req.headers['x-campushr-relay-secret']);
    res.end('OK');
  });
  const target = await listen(campushr);
  const relays = [
    createRelay(target, () => {}, 'relay-secret-for-tests'),
    createRelay(target, () => {}),
  ];
  try {
    for (const relay of relays)
      await fetch(`${await listen(relay)}/iclock/getrequest?SN=ABC`, {
        headers: { 'x-campushr-relay-secret': 'guess' },
      });
    assert.deepEqual(seen, ['relay-secret-for-tests', undefined]);
  } finally {
    for (const server of [...relays, campushr]) {
      server.closeAllConnections();
      server.close();
    }
  }
});
