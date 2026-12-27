// Who is told about an exam duty swap, in which words, and no swap once the
// day of the duty has passed.
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import { startTestApp } from './helpers.js';

const DAY_MS = 86_400_000;
const fromToday = (days: number) =>
  new Date(campusDay().getTime() + days * DAY_MS);
const iso = (date: Date) => date.toISOString().slice(0, 10);

describe('exam duty swaps (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let hod: Person, principal: Person, asha: Person, bala: Person, dev: Person;
  let sessionId: string;

  const dutyOn = (date: Date, extra = {}) =>
    t.prisma.examDuty.create({
      data: { sessionId, date, facultyId: asha.id, ...extra },
    });
  const ask = (id: string, who: Person, colleague = bala) =>
    t.request('POST', `/exam-duty/duties/${id}/swap-request`, who.token, {
      swapWithFacultyId: colleague.id,
      reason: 'University meeting that morning',
    });
  const decide = (id: string, who: Person, decision: string) =>
    t.request('POST', `/exam-duty/duties/${id}/swap-decide`, who.token, {
      decision,
    });
  const told = async (who: Person): Promise<string[]> =>
    (await t.request('GET', '/notifications', who.token)).data
      .filter((row: { kind: string }) => row.kind.startsWith('exam.duty'))
      .map((row: { body: string }) => row.body);

  before(async () => {
    t = await startTestApp();
    const person = (
      key: string,
      role: 'HOD' | 'Faculty' | 'Principal',
      department = 'CSE',
    ) =>
      t.person({
        key: `es${key}`,
        role,
        code: `ES-${key.toUpperCase()}`,
        department,
      });
    hod = await person('hod', 'HOD');
    principal = await person('principal', 'Principal');
    asha = await person('asha', 'Faculty');
    bala = await person('bala', 'Faculty');
    dev = await person('dev', 'Faculty', 'ECE');
    sessionId = (
      await t.prisma.examSession.create({
        data: {
          name: 'ES exam',
          academicYear: '2026-27',
          startDate: fromToday(-30),
          endDate: fromToday(30),
        },
      })
    ).id;
  });
  beforeEach(async () => {
    await t.prisma.notification.deleteMany({
      where: { user: { employee: { employeeCode: { startsWith: 'ES-' } } } },
    });
    await t.prisma.examDuty.deleteMany({ where: { sessionId } });
  });
  // The files share one database, and others count every person.
  after(async () => {
    try {
      const mine = { employeeCode: { startsWith: 'ES-' } };
      await t.prisma.examDuty.deleteMany({ where: { sessionId } });
      await t.prisma.examSession.deleteMany({ where: { id: sessionId } });
      await t.prisma.user.deleteMany({ where: { employee: mine } });
      await t.prisma.employee.deleteMany({ where: mine });
    } finally {
      await t.stop();
    }
  });

  test('the person on duty hears of a swap that their HOD proposes', async () => {
    const date = fromToday(5);
    const day = iso(date);
    const { id } = await dutyOn(date);
    const asked = await ask(id, hod);
    assert.equal(asked.status, 200, asked.error?.message);
    assert.deepEqual(await told(asha), [
      `Your exam duty on ${day} is proposed to move to esbala Test. It stays yours until the swap is approved.`,
    ]);
    assert.deepEqual(await told(bala), [
      `The exam duty of esasha Test on ${day} is proposed to move to you.`,
    ]);
    assert.deepEqual(await told(hod), [], 'they asked for it themselves');

    assert.equal((await decide(id, hod, 'APPROVED')).status, 200);
    assert.ok(
      (await told(asha)).includes(
        `Your exam duty on ${day} has been moved to esbala Test.`,
      ),
    );
    assert.equal((await told(asha)).length, 2);
    assert.deepEqual(await told(hod), []);
  });

  test('the approver reads whose duty would move, not who asked', async () => {
    const date = fromToday(5);
    const { id } = await dutyOn(date);
    assert.equal((await ask(id, hod, dev)).status, 200);
    assert.deepEqual(await told(principal), [
      `The exam duty of esasha Test on ${iso(date)} is proposed to move to esdev Test.`,
    ]);
    assert.equal((await decide(id, principal, 'REJECTED')).status, 200);
    assert.ok(
      (await told(asha)).includes(
        `The swap of your exam duty on ${iso(date)} was rejected.`,
      ),
    );
  });

  test('someone who asks for their own duty is not told that they asked', async () => {
    const { id } = await dutyOn(fromToday(5));
    assert.equal((await ask(id, asha)).status, 200);
    assert.deepEqual(await told(asha), []);
    assert.equal((await told(bala)).length, 1);
    assert.equal((await told(hod)).length, 1);
  });

  test('a duty that has passed cannot be swapped, only rejected', async () => {
    const past = fromToday(-1);
    const { id } = await dutyOn(past);
    for (const who of [asha, hod, principal]) {
      const refused = await ask(id, who);
      assert.equal(refused.status, 409);
      assert.equal(refused.error?.code, 'DUTY_PAST');
      assert.equal(
        refused.error?.message,
        `This exam duty was on ${iso(past)}, so it can no longer be swapped.`,
      );
    }
    assert.equal((await ask((await dutyOn(campusDay())).id, asha)).status, 200);

    const waiting = await dutyOn(past, {
      sessionTime: 'AFTERNOON',
      status: 'SWAP_REQUESTED',
      swapWithFacultyId: bala.id,
      swapStatus: 'PENDING',
    });
    const refused = await decide(waiting.id, hod, 'APPROVED');
    assert.equal(refused.status, 409);
    assert.equal(
      refused.error?.message,
      `This exam duty was on ${iso(past)}, so the swap can no longer be approved. Reject it instead.`,
    );
    const rejected = await decide(waiting.id, hod, 'REJECTED');
    assert.equal(rejected.status, 200, rejected.error?.message);
    assert.equal(rejected.data.facultyId, asha.id);
  });
});
