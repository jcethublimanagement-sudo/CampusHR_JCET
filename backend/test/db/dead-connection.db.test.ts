import assert from 'node:assert/strict';
import { once } from 'node:events';
import net from 'node:net';
import { after, afterEach, beforeEach, test } from 'node:test';
import { createPrismaClient } from '../../src/database/prisma.js';

// A connection can die without either end being told. This relay stands between
// the app and the database and can go quiet, exactly as that looks to the app.
const SILENCE_MS = 1_000;
const database = new URL(process.env.DATABASE_URL!);
const relayed: Array<{ silent: boolean; app: net.Socket }> = [];
let silenceAt: RegExp | undefined;

const relay = net.createServer((app) => {
  const link = { silent: false, app };
  relayed.push(link);
  const db = net.connect(Number(database.port), database.hostname);
  app.on('data', (data) => {
    if (silenceAt?.test(data.toString('latin1'))) link.silent = true;
    if (!link.silent) db.write(data);
  });
  db.on('data', (data) => {
    if (!link.silent) app.write(data);
  });
  for (const [from, to] of [
    [app, db],
    [db, app],
  ] as const) {
    from.on('error', () => undefined);
    from.on('close', () => to.destroy());
  }
});
relay.listen(0, '127.0.0.1');
await once(relay, 'listening');
const url = new URL(database);
url.hostname = '127.0.0.1';
url.port = String((relay.address() as net.AddressInfo).port);

let prisma: ReturnType<typeof createPrismaClient>;
beforeEach(() => {
  silenceAt = undefined;
  relayed.length = 0;
  // One connection, so a lost one would block everything after it.
  prisma = createPrismaClient(url.href, 1, SILENCE_MS);
});
afterEach(async () => {
  // Without this, a lost time limit would hang here instead of failing a test.
  for (const { app } of relayed) app.destroy();
  await prisma.$disconnect();
});
after(() => relay.close());

const settlesIn = async (work: Promise<unknown>, ms: number) => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, 'still waiting');
  });
  const outcome = await Promise.race([
    work.then(
      () => 'answered',
      () => 'failed',
    ),
    late,
  ]);
  clearTimeout(timer);
  return outcome;
};
const ask = () => prisma.$queryRaw`SELECT 1`;

test('a query on a silently dead connection fails and the next one works', async () => {
  await ask();
  relayed[0]!.silent = true;

  assert.equal(await settlesIn(ask(), SILENCE_MS * 3), 'failed');
  assert.equal(await settlesIn(ask(), SILENCE_MS * 3), 'answered');
  assert.equal(relayed.length, 2, 'a new connection replaced the dead one');
});

test('a query waiting behind a dead connection is still answered', async () => {
  await ask();
  relayed[0]!.silent = true;

  const [first, second] = await Promise.all([
    settlesIn(ask(), SILENCE_MS * 3),
    settlesIn(ask(), SILENCE_MS * 4),
  ]);
  assert.deepEqual([first, second], ['failed', 'answered']);
});

for (const [when, statement] of [
  ['part-way through', /pg_backend_pid/],
  ['while it is being saved', /COMMIT/],
] as const)
  test(`a change whose connection dies ${when} is undone and frees its place`, async () => {
    await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS dead_connection_check (id int)`;
    await prisma.$executeRaw`DELETE FROM dead_connection_check`;
    silenceAt = statement;
    const change = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO dead_connection_check VALUES (1)`;
      await tx.$queryRaw`SELECT pg_backend_pid()`;
    });
    assert.equal(await settlesIn(change, SILENCE_MS * 4), 'failed');
    silenceAt = undefined;

    // Saved for good, not swept into the change that was cut off.
    await prisma.$executeRaw`INSERT INTO dead_connection_check VALUES (2)`;
    await prisma.$disconnect();
    prisma = createPrismaClient(url.href, 1, SILENCE_MS);
    const rows = await prisma.$queryRaw<
      Array<{ id: number }>
    >`SELECT id FROM dead_connection_check`;
    await prisma.$executeRaw`DROP TABLE dead_connection_check`;
    assert.deepEqual(rows, [{ id: 2 }]);
  });

test('a slow change that keeps working is left alone', async () => {
  const change = prisma.$transaction(
    async (tx) => {
      for (let i = 0; i < 5; i += 1) {
        await tx.$queryRaw`SELECT 1`;
        await new Promise((resolve) => setTimeout(resolve, SILENCE_MS / 2));
      }
    },
    { timeout: SILENCE_MS * 5 },
  );
  assert.equal(await settlesIn(change, SILENCE_MS * 6), 'answered');
});
