import assert from 'node:assert/strict';
import test from 'node:test';
import {
  employeeCreateSchema,
  ownUpdateSchema,
} from '../src/modules/employees/employee.schema.js';
import {
  createEmployeeService,
  employeeScope,
  nextEmployeeCode,
} from '../src/modules/employees/employee.service.js';
import type { EmployeeRepository } from '../src/modules/employees/employee.repository.js';

const actor = { employeeId: 'e1', departmentId: 3 };

test('scope limits which employees are visible', () => {
  assert.deepEqual(employeeScope({ ...actor, scope: 'all' }), {});
  assert.deepEqual(employeeScope({ ...actor, scope: 'department' }), {
    departmentId: 3,
  });
  assert.deepEqual(employeeScope({ ...actor, scope: 'own' }), { id: 'e1' });
  const unlinked = { employeeId: null, departmentId: null };
  assert.equal(employeeScope({ ...unlinked, scope: 'department' }), null);
  assert.equal(employeeScope({ ...unlinked, scope: 'own' }), null);
  assert.deepEqual(employeeScope({ ...unlinked, scope: 'all' }), {});
});

test('next employee code follows JCET-<DEPT>-<NNN>', () => {
  assert.equal(nextEmployeeCode('CSE', []), 'JCET-CSE-001');
  assert.equal(
    nextEmployeeCode('CSE', ['JCET-CSE-007', 'JCET-CSE-021', 'JCET-CSE-OLD']),
    'JCET-CSE-022',
  );
  assert.equal(nextEmployeeCode('ME', ['JCET-ME-999']), 'JCET-ME-1000');
});

test('input is normalised and own updates are contact-only', () => {
  const parsed = employeeCreateSchema.parse({
    employeeCode: ' jcet-cse-022 ',
    firstName: ' Asha ',
    lastName: 'Patil',
    email: 'Asha.Patil@JCETHBL.edu.in',
    phone: '',
    departmentId: 1,
    designationId: 3,
    employmentType: 'PERMANENT',
    joiningDate: '2019-08-01',
    qualification: '  ',
  });
  assert.equal(parsed.employeeCode, 'JCET-CSE-022');
  assert.equal(parsed.firstName, 'Asha');
  assert.equal(parsed.email, 'asha.patil@jcethbl.edu.in');
  assert.equal(parsed.phone, null);
  assert.equal(parsed.qualification, null);
  assert.equal(
    employeeCreateSchema.safeParse({ ...parsed, joiningDate: '01-08-2019' })
      .success,
    false,
  );
  assert.equal(
    ownUpdateSchema.safeParse({ phone: '+91 98450 11221' }).success,
    true,
  );
  assert.equal(ownUpdateSchema.safeParse({ firstName: 'X' }).success, false);
  assert.equal(
    ownUpdateSchema.safeParse({ biometricPin: '104' }).success,
    false,
  );
});

test('biometricPin is validated, normalized, and checked for conflicts', async () => {
  const base = {
    employeeCode: 'JCET-CSE-050',
    firstName: 'Ravi',
    lastName: 'Desai',
    email: 'ravi.desai@jcethbl.edu.in',
    departmentId: 1,
    designationId: 2,
    employmentType: 'PERMANENT' as const,
    joiningDate: '2025-08-01',
  };

  assert.equal(
    employeeCreateSchema.parse({ ...base, biometricPin: ' 104 ' }).biometricPin,
    '104',
  );
  assert.equal(
    employeeCreateSchema.parse({ ...base, biometricPin: '' }).biometricPin,
    null,
  );
  assert.equal(
    employeeCreateSchema.safeParse({ ...base, biometricPin: 'bad pin!' })
      .success,
    false,
  );

  const fakeRepo = {
    findDepartment: async () => ({ id: 1, code: 'CSE' }),
    findDesignation: async () => ({ id: 2 }),
    findConflict: async () => ({
      email: 'other@jcethbl.edu.in',
      employeeCode: 'JCET-CSE-001',
      biometricPin: '104',
    }),
  } as unknown as EmployeeRepository;

  const service = createEmployeeService(fakeRepo);
  await assert.rejects(
    () =>
      service.create(
        {
          userId: 'u1',
          role: 'HR Admin',
          scope: 'all',
          employeeId: null,
          departmentId: null,
        },
        { ...base, biometricPin: '104' },
      ),
    (err: unknown) =>
      err instanceof Error &&
      err.message === 'Another employee already uses this biometric PIN.',
  );
});

test('only a Super Admin archives protected logins, and nobody archives themselves', async () => {
  const archive = async (
    actorRole: string,
    loginRole: string | undefined,
    actorEmployeeId: string | null = 'actor',
  ) => {
    let archived = false;
    const employee = {
      id: 'target',
      email: 'target@jcet.test',
      status: 'ACTIVE',
      joiningDate: new Date('2020-06-01T00:00:00Z'),
      headOf: null,
    };
    const service = createEmployeeService({
      findOne: async () => employee,
      login: async () => loginRole && { role: loginRole },
      archive: async () => {
        archived = true;
        return { ...employee, status: 'ARCHIVED' };
      },
    } as unknown as EmployeeRepository);
    const status = await service
      .archive(
        {
          userId: 'u1',
          role: actorRole,
          scope: 'all',
          employeeId: actorEmployeeId,
          departmentId: null,
        },
        'target',
      )
      .then(
        () => 200,
        (error: { status?: number }) => error.status,
      );
    assert.equal(archived, status === 200);
    return status;
  };

  for (const role of ['Super Admin', 'Principal', 'HOD']) {
    assert.equal(await archive('HR Admin', role), 403, role);
    assert.equal(await archive('Super Admin', role), 200, role);
    assert.equal(await archive('Principal', role), 200, role);
  }
  for (const role of ['HR Admin', 'Faculty', 'Non-Teaching', undefined]) {
    assert.equal(await archive('HR Admin', role), 200, role);
  }
  assert.equal(await archive('HR Admin', 'HR Admin', 'target'), 403);
  assert.equal(await archive('Super Admin', 'Super Admin', 'target'), 403);
});
