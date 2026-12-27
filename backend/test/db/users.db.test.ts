// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { createEmployeeRepository } from '../../src/modules/employees/employee.repository.js';
import { createEmployeeService } from '../../src/modules/employees/employee.service.js';
import { password, startTestApp } from './helpers.js';

describe('logins (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  type Person = { id: string; token: string };
  let admin: Person, hr: Person, faculty: Person;
  const roleIds: Record<string, number> = {};
  let ravi: string;
  let raviLogin: string;
  const firstPassword = 'FirstPassword123!';

  const signIn = async (identifier: string, password: string) => {
    const response = await fetch(`${t.base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    });
    return {
      status: response.status,
      ...((await response.json()) as {
        accessToken?: string;
        user?: { role: string };
      }),
    };
  };
  const employee = async (code: string, status: 'ACTIVE' | 'ARCHIVED') =>
    (
      await t.prisma.employee.create({
        data: {
          employeeCode: code,
          firstName: code,
          lastName: 'Test',
          email: `${code.toLowerCase()}@jcet.test`,
          departmentId: await t.department('CSE'),
          designationId: await t.designation('Assistant Professor'),
          employmentType: 'PERMANENT',
          joiningDate: new Date('2021-06-01T00:00:00Z'),
          status,
        },
      })
    ).id;

  before(async () => {
    t = await startTestApp();
    admin = await t.person({
      key: 'usadmin',
      role: 'Super Admin',
      code: 'US-ADM-001',
      department: 'ADMIN',
      designation: 'System Administrator',
    });
    hr = await t.person({
      key: 'ushr',
      role: 'HR Admin',
      code: 'US-ADM-002',
      department: 'ADMIN',
      designation: 'Assistant Registrar / HR Officer',
    });
    faculty = await t.person({
      key: 'usfac',
      role: 'Faculty',
      code: 'US-CSE-021',
      department: 'CSE',
    });
    for (const role of await t.prisma.role.findMany()) {
      roleIds[role.name] = role.id;
    }
    ravi = await employee('US-CSE-030', 'ACTIVE');
  });
  after(() => t.stop());

  test('only Super Admin and HR Admin manage logins; HR cannot give Super Admin', async () => {
    assert.equal(
      (await t.request('GET', '/users/roles', faculty.token)).status,
      403,
    );
    const hrRoles = await t.request('GET', '/users/roles', hr.token);
    assert.deepEqual(
      hrRoles.data.map((role: { name: string }) => role.name).sort(),
      ['Faculty', 'HR Admin', 'Non-Teaching Staff'],
    );
    const adminRoles = await t.request('GET', '/users/roles', admin.token);
    assert.equal(adminRoles.data.length, 6);
    const denied = await t.request('POST', '/users', hr.token, {
      employeeId: ravi,
      roleId: roleIds['Super Admin'],
      password: firstPassword,
    });
    assert.equal(denied.status, 403);
  });

  test('HR creates a login; the employee signs in with their employee ID', async () => {
    assert.equal(
      (await t.request('GET', `/users/employee/${ravi}`, hr.token)).data,
      null,
    );
    const created = await t.request('POST', '/users', hr.token, {
      employeeId: ravi,
      roleId: roleIds.Faculty,
      password: firstPassword,
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.email, 'us-cse-030@jcet.test');
    assert.equal(created.data.role.name, 'Faculty');
    assert.equal(created.data.passwordHash, undefined);
    raviLogin = created.data.id;
    assert.equal((await signIn('US-CSE-030', firstPassword)).status, 200);

    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'user.create', resourceId: raviLogin },
    });
    assert.ok(!JSON.stringify(audit.afterJson).includes('passwordHash'));

    const again = await t.request('POST', '/users', hr.token, {
      employeeId: ravi,
      roleId: roleIds.Faculty,
      password: firstPassword,
    });
    assert.equal(again.status, 409);
    const archived = await employee('US-CSE-031', 'ARCHIVED');
    const refused = await t.request('POST', '/users', hr.token, {
      employeeId: archived,
      roleId: roleIds.Faculty,
      password: firstPassword,
    });
    assert.equal(refused.status, 400);
    const short = await t.request('POST', '/users', hr.token, {
      employeeId: await employee('US-CSE-032', 'ACTIVE'),
      roleId: roleIds.Faculty,
      password: 'short',
    });
    assert.equal(short.status, 400);
  });

  test('deactivating signs the person out; a new password replaces the old', async () => {
    const session = await signIn('US-CSE-030', firstPassword);
    const off = await t.request('PATCH', `/users/${raviLogin}`, hr.token, {
      status: 'INACTIVE',
    });
    assert.equal(off.data.status, 'INACTIVE');
    assert.equal(
      (await t.request('GET', '/auth/me', session.accessToken)).status,
      401,
    );
    assert.equal((await signIn('US-CSE-030', firstPassword)).status, 401);

    await t.request('PATCH', `/users/${raviLogin}`, admin.token, {
      status: 'ACTIVE',
      password: 'SecondPassword456!',
      roleId: roleIds.HOD,
    });
    assert.equal((await signIn('US-CSE-030', firstPassword)).status, 401);
    const back = await signIn('US-CSE-030', 'SecondPassword456!');
    assert.equal(back.status, 200);
    assert.equal(back.user?.role, 'HOD');
  });

  test('nobody changes their own access, and HR cannot touch a Super Admin', async () => {
    const hrLogin = await t.request(
      'GET',
      `/users/employee/${hr.id}`,
      hr.token,
    );
    assert.equal(
      (
        await t.request('PATCH', `/users/${hrLogin.data.id}`, hr.token, {
          status: 'INACTIVE',
        })
      ).status,
      403,
    );
    const adminLogin = await t.request(
      'GET',
      `/users/employee/${admin.id}`,
      hr.token,
    );
    assert.equal(
      (
        await t.request('PATCH', `/users/${adminLogin.data.id}`, hr.token, {
          password: 'TakenOverPassword42!',
        })
      ).status,
      403,
    );
    assert.equal(
      (await t.request('PATCH', `/users/${raviLogin}`, hr.token, {})).status,
      400,
    );
  });

  test('HR cannot manage HOD and Principal logins', async () => {
    for (const [index, role] of ['HOD', 'Principal'].entries()) {
      const id = await employee(`US-CSE-04${index}`, 'ACTIVE');
      const input = {
        employeeId: id,
        roleId: roleIds[role],
        password: firstPassword,
      };
      assert.equal(
        (await t.request('POST', '/users', hr.token, input)).status,
        403,
        `HR cannot create a ${role} login`,
      );
      const created = await t.request('POST', '/users', admin.token, input);
      assert.equal(created.status, 201);
      const path = `/users/${created.data.id}`;
      for (const change of [
        { password: 'TakenOverPassword42!' },
        { roleId: roleIds.Faculty },
        { status: 'INACTIVE' },
      ]) {
        assert.equal(
          (await t.request('PATCH', path, hr.token, change)).status,
          403,
          `HR cannot change a ${role} login: ${Object.keys(change)[0]}`,
        );
      }
      // Leaves a Faculty login, which HR may manage but not promote.
      await t.request('PATCH', path, admin.token, { roleId: roleIds.Faculty });
      assert.equal(
        (
          await t.request('PATCH', path, hr.token, {
            password: 'SecondPassword456!',
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await t.request('PATCH', path, hr.token, {
            roleId: roleIds[role],
          })
        ).status,
        403,
        `HR cannot promote to ${role}`,
      );
    }
  });

  test('administrative password replacement ends existing bearer authorization', async () => {
    const person = await t.person({
      key: 'usrekey',
      role: 'Faculty',
      code: 'US-CSE-033',
      department: 'CSE',
    });
    const login = await t.request(
      'GET',
      `/users/employee/${person.id}`,
      hr.token,
    );
    const changed = await t.request(
      'PATCH',
      `/users/${login.data.id}`,
      hr.token,
      {
        password: 'ReplacementPassword2026!',
      },
    );
    assert.equal(changed.status, 200);
    assert.equal(
      (await t.request('GET', '/auth/me', person.token)).status,
      401,
    );
    assert.equal(
      (await signIn('US-CSE-033', 'ReplacementPassword2026!')).status,
      200,
    );
  });

  test('self password change preserves the current refresh and ends other access', async () => {
    const person = await t.person({
      key: 'usselfkey',
      role: 'Faculty',
      code: 'US-CSE-034',
      department: 'CSE',
    });
    const signIn = await fetch(t.base + '/auth/native/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'US-CSE-034', password }),
    });
    assert.equal(signIn.status, 200);
    const current = (await signIn.json()) as {
      accessToken: string;
      refreshToken: string;
    };
    const changed = await t.request(
      'POST',
      '/auth/native/password',
      current.accessToken,
      {
        currentPassword: password,
        newPassword: 'NewSelfPassword2026!',
        refreshToken: current.refreshToken,
      },
    );
    assert.equal(changed.status, 204);
    assert.equal(
      (await t.request('GET', '/auth/me', person.token)).status,
      401,
    );
    const fresh = await fetch(t.base + '/auth/native/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: current.refreshToken }),
    });
    assert.equal(fresh.status, 200);
    const { accessToken } = (await fresh.json()) as { accessToken: string };
    assert.equal((await t.request('GET', '/auth/me', accessToken)).status, 200);
  });

  test('a corrected staff email moves the login and shuts out the old address', async () => {
    const principal = await t.person({
      key: 'usprin',
      role: 'Principal',
      code: 'US-ADM-003',
      department: 'ADMIN',
    });
    const person = await t.person({
      key: 'usmoved',
      role: 'Faculty',
      code: 'US-CSE-035',
      department: 'CSE',
    });
    const head = await t.person({
      key: 'usmovedhod',
      role: 'HOD',
      code: 'US-CSE-036',
      department: 'CSE',
    });
    const edit = (who: Person, id: string, body: object) =>
      t.request('PATCH', `/employees/${id}`, who.token, body);
    const login = (id: string) =>
      t.prisma.user.findUniqueOrThrow({ where: { employeeId: id } });
    const { id: userId } = await login(person.id);
    const challenge = await t.prisma.passwordResetChallenge.create({
      data: {
        id: randomUUID(),
        userId,
        accountKey: 'usmoved',
        otpHash: 'x',
        encryptedMail: 'x',
        expiresAt: new Date(Date.now() + 600_000),
      },
    });

    // The form sends the email every time; an unchanged one signs nobody out.
    const same = { email: 'usmoved@jcet.test', phone: '98450 11223' };
    assert.equal((await edit(hr, person.id, same)).status, 200);
    assert.equal(
      (await t.request('GET', '/auth/me', person.token)).status,
      200,
    );

    // A login without a staff record holds this address.
    await t.prisma.user.create({
      data: {
        email: 'ustaken@jcet.test',
        passwordHash: 'x',
        roleId: roleIds.Faculty!,
        status: 'INACTIVE',
      },
    });
    const taken = await edit(hr, person.id, { email: 'ustaken@jcet.test' });
    assert.equal(taken.status, 409);
    assert.equal((await login(person.id)).email, 'usmoved@jcet.test');

    const moved = await edit(hr, person.id, { email: 'usmoved2@jcet.test' });
    assert.equal(moved.status, 200, moved.error?.message);
    assert.equal((await login(person.id)).email, 'usmoved2@jcet.test');
    assert.equal(
      (await t.request('GET', '/auth/me', person.token)).status,
      401,
    );
    assert.equal(
      await t.prisma.refreshSession.count({
        where: { userId, revokedAt: null },
      }),
      0,
    );
    const code = await t.prisma.passwordResetChallenge.findUniqueOrThrow({
      where: { id: challenge.id },
    });
    assert.ok(code.consumedAt);
    assert.equal(code.encryptedMail, null);
    assert.equal((await signIn('usmoved@jcet.test', password)).status, 401);
    assert.equal((await signIn('usmoved2@jcet.test', password)).status, 200);
    assert.equal(
      await t.prisma.auditLog.count({
        where: { action: 'user.update', resourceId: userId },
      }),
      1,
    );

    // HR may edit an HOD's record, but not move their login.
    const newEmail = { email: 'usmovedhod2@jcet.test' };
    assert.equal((await edit(hr, head.id, newEmail)).status, 403);
    assert.equal(
      (await edit(hr, head.id, { phone: '98450 11224' })).status,
      200,
    );
    assert.equal((await login(head.id)).email, 'usmovedhod@jcet.test');
    assert.equal((await edit(principal, head.id, newEmail)).status, 200);
    assert.equal((await login(head.id)).email, 'usmovedhod2@jcet.test');

    const mine = { in: [principal.id, person.id, head.id] };
    await t.prisma.user.updateMany({
      where: { employeeId: mine },
      data: { status: 'INACTIVE' },
    });
    await t.prisma.employee.updateMany({
      where: { id: mine },
      data: { status: 'ARCHIVED' },
    });
  });

  test('a login that already differs from the staff email is repaired on save, and its old address told', async () => {
    const told: string[] = [];
    const service = createEmployeeService(
      createEmployeeRepository(t.prisma),
      (to) => void told.push(to),
    );
    const access = {
      userId: (
        await t.prisma.user.findUniqueOrThrow({ where: { employeeId: hr.id } })
      ).id,
      role: 'HR Admin',
      scope: 'all' as const,
      employeeId: hr.id,
      departmentId: null,
    };
    const people = [];
    for (const [key, role] of [
      ['usdrift', 'Faculty'],
      ['usdrifthod', 'HOD'],
      ['usdrifttaken', 'Faculty'],
    ] as const) {
      const { id } = await t.person({
        key,
        role,
        code: `US-CSE-05${people.length}`,
        department: 'CSE',
      });
      await t.prisma.employee.update({
        where: { id },
        data: { email: `${key}-new@jcet.test` },
      });
      people.push(id);
    }
    const [person, head, blocked] = people as [string, string, string];
    await t.prisma.user.create({
      data: {
        email: 'usdrifttaken-new@jcet.test',
        passwordHash: 'x',
        roleId: roleIds.Faculty!,
        status: 'INACTIVE',
      },
    });
    const loginEmail = async (id: string) =>
      (await t.prisma.user.findUniqueOrThrow({ where: { employeeId: id } }))
        .email;
    const save = (id: string, key: string, phone: string) =>
      service.update(access, id, { email: `${key}-new@jcet.test`, phone });

    await save(person, 'usdrift', '98450 11225');
    assert.equal(await loginEmail(person), 'usdrift-new@jcet.test');
    assert.deepEqual(told, ['usdrift@jcet.test']);
    // Nothing left to move, so nobody is told again.
    await save(person, 'usdrift', '98450 11226');
    assert.equal(told.length, 1);

    // Edits that leave the email alone still save where HR may not move the
    // login, or another login holds the address.
    await save(head, 'usdrifthod', '98450 11227');
    assert.equal(await loginEmail(head), 'usdrifthod@jcet.test');
    await save(blocked, 'usdrifttaken', '98450 11228');
    assert.equal(await loginEmail(blocked), 'usdrifttaken@jcet.test');
    await assert.rejects(
      service.update(access, head, { email: 'usdrifthod@jcet.test' }),
      { status: 403 },
    );
    assert.equal(told.length, 1);

    await t.prisma.user.updateMany({
      where: { employeeId: { in: people } },
      data: { status: 'INACTIVE' },
    });
    await t.prisma.employee.updateMany({
      where: { id: { in: people } },
      data: { status: 'ARCHIVED' },
    });
  });

  test('a signed token for an unknown subject is 401, not a server error', async () => {
    const token = jwt.sign({ role: 'HR Admin' }, 'a'.repeat(32), {
      issuer: 'campushr-api',
      audience: 'campushr',
      subject: '2',
      algorithm: 'HS256',
      expiresIn: 60,
    });
    assert.equal((await t.request('GET', '/users/roles', token)).status, 401);
  });
});
