// Work list order and paging.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type {
  WorkPriority,
  WorkStatus,
} from '../../src/generated/prisma/client.js';
import { startTestApp } from './helpers.js';

describe('work list (PostgreSQL)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let admin: { id: string; token: string };

  before(async () => {
    t = await startTestApp();
    admin = await t.person({
      key: 'wasgadmin',
      role: 'Super Admin',
      code: 'WASG-ADM-001',
      department: 'ADMIN',
    });
    const { id: assignedById } = await t.prisma.user.findFirstOrThrow({
      where: { employeeId: admin.id },
    });
    const work = (
      title: string,
      status: WorkStatus,
      priority: WorkPriority,
      day: string,
    ) => ({
      title,
      description: 'Work list test',
      status,
      priority,
      dueDate: new Date(`${day}T11:30:00Z`),
      assignedById,
      assignedToId: admin.id,
    });
    await t.prisma.workAssignment.createMany({
      data: [
        work('cancelled urgent', 'CANCELLED', 'URGENT', '2027-01-01'),
        work('done urgent', 'COMPLETED', 'URGENT', '2027-01-02'),
        work('done normal', 'COMPLETED', 'NORMAL', '2027-01-03'),
        work('new normal', 'ASSIGNED', 'NORMAL', '2027-03-01'),
        work('submitted normal', 'SUBMITTED', 'NORMAL', '2027-02-01'),
        work('started urgent', 'IN_PROGRESS', 'URGENT', '2027-04-01'),
      ],
    });
  });
  after(async () => {
    const mine = { employeeCode: { startsWith: 'WASG-' } };
    await t.prisma.workAssignment.deleteMany({ where: { assignedTo: mine } });
    await t.prisma.employee.updateMany({
      where: mine,
      data: { status: 'ARCHIVED' },
    });
    await t.stop();
  });

  const list = async (query: string) => {
    const result = (await t.request(
      'GET',
      `/work-assignments?${query}`,
      admin.token,
    )) as unknown as {
      status: number;
      data: { title: string }[];
      total: number;
    };
    assert.equal(result.status, 200);
    return {
      titles: result.data.map(({ title }) => title),
      total: result.total,
    };
  };
  const inOrder = [
    'started urgent',
    'submitted normal',
    'new normal',
    'cancelled urgent',
    'done urgent',
    'done normal',
  ];

  test('open work comes first, by priority and then due date', async () => {
    assert.deepEqual(await list('view=assigned-by-me'), {
      titles: inOrder,
      total: 6,
    });
  });

  test('pages follow one another without gaps or repeats', async () => {
    for (const pageSize of [2, 4]) {
      const pages = await Promise.all(
        [1, 2, 3, 4].map((page) => list(`page=${page}&pageSize=${pageSize}`)),
      );
      assert.deepEqual(
        pages.flatMap(({ titles }) => titles),
        inOrder,
      );
      assert.ok(pages.every(({ total }) => total === 6));
    }
  });

  test('a status filter still shows only that status', async () => {
    assert.deepEqual(await list('status=COMPLETED'), {
      titles: ['done urgent', 'done normal'],
      total: 2,
    });
    assert.deepEqual(await list('status=SUBMITTED'), {
      titles: ['submitted normal'],
      total: 1,
    });
  });
});
