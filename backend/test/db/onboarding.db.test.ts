// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createOnboardingRepository } from '../../src/modules/onboarding/onboarding.repository.js';
import { startTestApp } from './helpers.js';

describe('onboarding approval (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let hr: Person, hod: Person, otherHod: Person, principal: Person;
  let counter = 0;
  const tempPassword = 'Welcome-Test-2026';

  before(async () => {
    t = await startTestApp();
    hr = await t.person({
      key: 'obhr',
      role: 'HR Admin',
      code: 'OB-ADM-001',
      department: 'ADMIN',
    });
    hod = await t.person({
      key: 'obhod',
      role: 'HOD',
      code: 'OB-ME-001',
      department: 'ME',
    });
    otherHod = await t.person({
      key: 'obcehod',
      role: 'HOD',
      code: 'OB-CE-001',
      department: 'CE',
    });
    principal = await t.person({
      key: 'obprincipal',
      role: 'Principal',
      code: 'OB-ADM-002',
      department: 'ADMIN',
    });
  });
  after(async () => {
    // The test files share one database, and substitution lists only the best
    // 25 candidates, so staff left active here would crowd out that suite's own.
    await t.prisma.employee.updateMany({
      where: {
        OR: [
          { employeeCode: { startsWith: 'OB-' } },
          { email: { startsWith: 'new.hire' } },
        ],
      },
      data: { status: 'ARCHIVED' },
    });
    await t.stop();
  });

  async function addCandidate() {
    counter += 1;
    const created = await t.request('POST', '/onboarding', hr.token, {
      firstName: 'New',
      lastName: `Hire${counter}`,
      email: `new.hire${counter}@jcet.test`,
      phone: '9876543210',
      departmentId: await t.department('ME'),
      designationId: await t.designation('Assistant Professor'),
      employmentType: 'PERMANENT',
      qualification: 'M.Tech',
      expectedJoiningDate: '2027-01-15',
    });
    assert.equal(created.status, 201);
    return created.data;
  }
  const decide = (
    candidate: { id: string; updatedAt: string },
    person: Person,
    decision: 'APPROVED' | 'REJECTED' = 'APPROVED',
    note?: string,
  ) =>
    t.request('POST', `/onboarding/${candidate.id}/decision`, person.token, {
      decision,
      note,
      updatedAt: candidate.updatedAt,
    });
  const post = (id: string, action: string, body?: unknown) =>
    t.request('POST', `/onboarding/${id}/${action}`, hr.token, body);

  test('nothing moves forward until the hire is approved', async () => {
    const candidate = await addCandidate();
    assert.equal(candidate.approvalStatus, 'PENDING');

    assert.equal((await post(candidate.id, 'issue-letter')).status, 409);
    assert.equal(
      (
        await post(candidate.id, 'complete', {
          temporaryPassword: tempPassword,
        })
      ).status,
      409,
    );
    for (const status of [
      'OFFER_ISSUED',
      'OFFER_ACCEPTED',
      'DOCUMENTS_SUBMITTED',
    ]) {
      assert.equal(
        (await post(candidate.id, 'status', { status })).status,
        409,
        status,
      );
    }
    const viewed = await t.request(
      'GET',
      `/onboarding/${candidate.id}`,
      hr.token,
    );
    assert.equal(viewed.data.letter, null, 'no printable letter yet');
  });

  test('the department HOD or the Principal approves; HR and other HODs cannot', async () => {
    const first = await addCandidate();
    assert.equal((await decide(first, hr)).status, 403);
    assert.equal((await decide(first, otherHod)).status, 403);
    const approved = await decide(first, hod);
    assert.equal(approved.status, 200);
    assert.equal(approved.data.approvalStatus, 'APPROVED');
    assert.equal(approved.data.decidedBy.email, 'obhod@jcet.test');
    assert.equal((await decide(approved.data, principal)).status, 409);

    const second = await addCandidate();
    assert.equal((await decide(second, principal)).status, 200);
    assert.equal((await post(second.id, 'issue-letter')).status, 200);
    const done = await post(second.id, 'complete', {
      temporaryPassword: tempPassword,
    });
    assert.equal(done.status, 200);
    assert.equal(done.data.candidate.status, 'ONBOARDED');
  });

  test('approvers hear about a new hire and HR hears the decision', async () => {
    const candidate = await addCandidate();
    const latest = async (person: Person) =>
      (await t.request('GET', '/notifications', person.token)).data[0];
    for (const person of [hod, principal]) {
      const note = await latest(person);
      assert.equal(note.kind, 'onboarding_approval');
      assert.ok(note.body.includes(candidate.lastName));
    }
    await decide(candidate, hod, 'REJECTED', 'No vacancy');
    assert.match((await latest(hr)).body, /No vacancy/);
  });

  test('a rejection needs a reason, and an edit sends it back for approval', async () => {
    const candidate = await addCandidate();
    assert.equal((await decide(candidate, hod, 'REJECTED')).status, 400);
    const rejected = await decide(candidate, hod, 'REJECTED', 'Wrong post');
    assert.equal(rejected.data.approvalStatus, 'REJECTED');
    assert.equal(rejected.data.approvalNote, 'Wrong post');
    assert.equal((await post(candidate.id, 'issue-letter')).status, 409);

    const edited = await t.request(
      'PATCH',
      `/onboarding/${candidate.id}`,
      hr.token,
      { designationId: await t.designation('Professor') },
    );
    assert.equal(edited.data.approvalStatus, 'PENDING');
    assert.equal(edited.data.decidedBy, null);
  });

  test('changing the post after approval withdraws the letter and the approval', async () => {
    const candidate = await addCandidate();
    await decide(candidate, hod);
    await post(candidate.id, 'issue-letter');
    const path = `/onboarding/${candidate.id}`;
    const checklist = await t.request('PATCH', path, hr.token, {
      documentsChecklist: { aadhaarPan: true },
      phone: '9876500000',
    });
    assert.equal(checklist.data.approvalStatus, 'APPROVED');

    const moved = await t.request('PATCH', path, hr.token, {
      employmentType: 'CONTRACT',
    });
    assert.equal(moved.data.approvalStatus, 'PENDING');
    assert.equal(moved.data.status, 'OFFER_PENDING');
    assert.equal(moved.data.issuedAt, null);
  });

  test('an approver cannot approve details that changed after they looked', async () => {
    const candidate = await addCandidate();
    await t.request('PATCH', `/onboarding/${candidate.id}`, hr.token, {
      designationId: await t.designation('Professor'),
    });
    assert.equal((await decide(candidate, hod)).status, 409);
  });

  test('issuing or completing from out-of-date details is refused', async () => {
    const candidate = await addCandidate();
    const approved = (await decide(candidate, hod)).data;
    await t.request('PATCH', `/onboarding/${candidate.id}`, hr.token, {
      employmentType: 'CONTRACT',
    });
    // What issue and complete do when an edit lands after their approval check.
    const repo = createOnboardingRepository(t.prisma);
    const seenUpdatedAt = new Date(approved.updatedAt);
    await assert.rejects(
      repo.update(candidate.id, { status: 'OFFER_ISSUED' }, seenUpdatedAt, {
        actorUserId: null,
        action: 'onboarding.issue_letter',
      }),
      { status: 409 },
    );
    const email = 'new.hire.stale@jcet.test';
    await assert.rejects(
      repo.completeOnboarding({
        candidateId: candidate.id,
        seenUpdatedAt,
        employeeInput: {
          employeeCode: 'OB-ME-099',
          firstName: 'Stale',
          lastName: 'Hire',
          email,
          department: { connect: { id: candidate.departmentId } },
          designation: { connect: { id: candidate.designationId } },
          employmentType: 'PERMANENT',
          joiningDate: new Date('2027-01-15T00:00:00Z'),
        },
        actor: { actorUserId: null },
      }),
      { status: 409 },
    );
    assert.equal(
      await t.prisma.employee.count({ where: { email } }),
      0,
      'no staff record is left behind',
    );
  });

  test('withdrawn hires stay out, and Onboarded cannot be set by hand', async () => {
    const candidate = await addCandidate();
    await decide(candidate, hod);
    assert.equal(
      (await post(candidate.id, 'status', { status: 'ONBOARDED' })).status,
      400,
    );
    await post(candidate.id, 'status', { status: 'WITHDRAWN' });
    assert.equal((await post(candidate.id, 'issue-letter')).status, 409);
    assert.equal(
      (
        await post(candidate.id, 'complete', {
          temporaryPassword: tempPassword,
        })
      ).status,
      409,
    );
  });

  test('a login needs its own strong password; there is no shared default', async () => {
    const candidate = await addCandidate();
    await decide(candidate, hod);
    assert.equal((await post(candidate.id, 'complete', {})).status, 400);
    assert.equal(
      (await post(candidate.id, 'complete', { temporaryPassword: 'short' }))
        .status,
      400,
    );
    assert.equal(
      (await post(candidate.id, 'complete', { createLoginAccount: false }))
        .status,
      200,
    );
  });

  test('every step is in the audit log, without contact details', async () => {
    const candidate = await addCandidate();
    await decide(candidate, hod);
    await post(candidate.id, 'issue-letter');
    await post(candidate.id, 'status', { status: 'OFFER_ACCEPTED' });
    const done = await post(candidate.id, 'complete', {
      temporaryPassword: tempPassword,
    });
    assert.equal(done.status, 200);
    const steps = await t.prisma.auditLog.findMany({
      where: { resourceId: candidate.id },
      orderBy: { createdAt: 'asc' },
    });
    assert.deepEqual(
      steps.map((entry) => entry.action),
      [
        'onboarding.create',
        'onboarding.approve',
        'onboarding.issue_letter',
        'onboarding.status',
        'onboarding.complete',
      ],
    );
    const employeeId = done.data.employee.id as string;
    const user = await t.prisma.user.findFirstOrThrow({
      where: { employeeId },
    });
    const created = await t.prisma.auditLog.findMany({
      where: { resourceId: { in: [employeeId, user.id] } },
      orderBy: { action: 'asc' },
    });
    assert.deepEqual(
      created.map((entry) => entry.action),
      ['employee.create', 'user.create'],
    );
    const text = JSON.stringify([...steps, ...created]);
    for (const secret of [candidate.email, candidate.phone, user.passwordHash])
      assert.ok(!text.includes(secret));
  });

  test('letter stages follow the letter, and a closed hire must be reopened', async () => {
    const candidate = await addCandidate();
    await decide(candidate, hod);
    const setStatus = async (status: string) =>
      (await post(candidate.id, 'status', { status })).status;
    assert.equal(await setStatus('OFFER_ACCEPTED'), 409, 'no letter yet');
    await post(candidate.id, 'issue-letter');
    assert.equal(await setStatus('OFFER_ACCEPTED'), 200);
    assert.equal(await setStatus('WITHDRAWN'), 200);
    assert.equal(await setStatus('OFFER_ACCEPTED'), 409, 'closed');
    assert.equal(await setStatus('REJECTED'), 409, 'closed');
    assert.equal(await setStatus('OFFER_PENDING'), 200);
  });

  test('an email in use is named, whatever its capitals', async () => {
    const candidate = await addCandidate();
    const taken = 'OBHR@jcet.test';
    const path = `/onboarding/${candidate.id}`;
    const edited = await t.request('PATCH', path, hr.token, { email: taken });
    assert.equal(edited.status, 409);
    assert.match(edited.error!.message, /obhr@jcet\.test/);

    // Someone without a staff record already signs in with this email.
    const role = await t.prisma.role.findUniqueOrThrow({
      where: { name: 'Super Admin' },
    });
    const login = await t.prisma.user.create({
      data: {
        email: candidate.email,
        passwordHash: 'unused-test-hash',
        roleId: role.id,
      },
    });
    try {
      await decide(candidate, hod);
      const blocked = await post(candidate.id, 'complete', {
        temporaryPassword: tempPassword,
      });
      assert.equal(blocked.status, 409);
      assert.match(blocked.error!.message, /^A login for .* already exists/);
      assert.equal(
        await t.prisma.employee.count({ where: { email: candidate.email } }),
        0,
      );
    } finally {
      await t.prisma.user.delete({ where: { id: login.id } });
    }
  });
});
