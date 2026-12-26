import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

let handler;
mock.module('../lib/session.ts', {
  exports: { apiFetch: async (path) => handler(path) },
});
const { fetchAssignableEmployees } =
  await import('../lib/work-assignments-api.ts');

test('staff after the first 100 are loaded, once each', async () => {
  const staff = Array.from({ length: 230 }, (_, index) => ({
    id: `e${index}`,
  }));
  const pages = [];
  handler = async (path) => {
    const query = new globalThis.URL(path, 'https://test.invalid').searchParams;
    const page = Number(query.get('page'));
    pages.push(page);
    return globalThis.Response.json({
      data: staff.slice((page - 1) * 100, page * 100),
      meta: { total: staff.length },
    });
  };
  assert.equal((await fetchAssignableEmployees()).length, 230);
  assert.deepEqual(pages, [1, 2, 3]);
});

test('a failed page is an error, not a short or empty list', async () => {
  handler = async (path) => {
    if (path.endsWith('page=2')) throw new Error('Network lost');
    return globalThis.Response.json({
      data: [{ id: 'e1' }],
      meta: { total: 150 },
    });
  };
  await assert.rejects(fetchAssignableEmployees(), /Network lost/);
});
