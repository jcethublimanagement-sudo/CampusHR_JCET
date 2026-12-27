import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

let sent;
let reply;
mock.module('../lib/session.ts', {
  exports: {
    apiFetch: async (path, init) => {
      sent = {
        path,
        method: init?.method,
        body: init && JSON.parse(init.body),
      };
      return globalThis.Response.json({ data: reply });
    },
  },
});
const { approveAccountRequest, listAccountRequests, rejectAccountRequest } =
  await import('../lib/account-requests-api.ts');
const { homeNotificationRoute } = await import('../lib/home-api.ts');

const request = {
  id: 'r1',
  firstName: 'Asha',
  lastName: 'Rao',
  email: 'asha@example.com',
  phone: '9000000000',
  verifiedAt: '2026-12-27T06:32:00.000Z',
  department: { id: 2, code: 'CSE', name: 'Computer Science' },
  designation: { id: 5, name: 'Assistant Professor', category: 'TEACHING' },
  existingEmployee: null,
  possibleDuplicates: [],
};
const details = {
  employmentType: 'CONTRACT',
  joiningDate: '',
  biometricPin: ' 42 ',
};

test('approving a new person sends exactly what the server accepts', async () => {
  reply = [request];
  const [listed] = await listAccountRequests();
  reply = { employeeId: 'e1', employeeCode: 'JCET-CSE-021' };
  const { employeeCode } = await approveAccountRequest(listed, details);
  assert.equal(employeeCode, 'JCET-CSE-021');
  assert.deepEqual(sent, {
    path: '/account-requests/r1/approve',
    method: 'POST',
    body: {
      firstName: 'Asha',
      lastName: 'Rao',
      phone: '9000000000',
      departmentId: 2,
      designationId: 5,
      employmentType: 'CONTRACT',
      joiningDate: null,
      biometricPin: '42',
    },
  });
});

test('approving someone already in the staff list changes none of their record', async () => {
  reply = { employeeCode: 'JCET-CSE-007' };
  await approveAccountRequest(
    { ...request, existingEmployee: { employeeCode: 'JCET-CSE-007' } },
    details,
  );
  assert.deepEqual(sent.body, {});
});

test('a rejection sends the trimmed reason', async () => {
  await rejectAccountRequest('r1', '  Not on our staff  ');
  assert.deepEqual(sent, {
    path: '/account-requests/r1/reject',
    method: 'POST',
    body: { reason: 'Not on our staff' },
  });
});

test('the alert opens the list for those who can decide, and no one else', () => {
  const link = '/employees?requests=open';
  const as = (role) => ({ role, permissions: [], employeeId: null });
  for (const role of ['Principal', 'Super Admin'])
    assert.equal(homeNotificationRoute(link, as(role)), '/account-requests');
  for (const role of ['HR Admin', 'HOD', 'Faculty'])
    assert.equal(homeNotificationRoute(link, as(role)), null);
  assert.equal(homeNotificationRoute('/employees', as('Principal')), null);
});
