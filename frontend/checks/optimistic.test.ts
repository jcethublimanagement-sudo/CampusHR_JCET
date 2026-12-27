import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import { showAtOnce } from '../src/lib/optimistic.ts';

test('a change shows at once, and the undo puts every list back', async () => {
  const client = new QueryClient();
  client.setQueryData(['items', 1], ['a', 'b']);
  client.setQueryData(['items', 2], ['b', 'c']);
  client.setQueryData(['other'], ['b']);

  const undo = await showAtOnce<string[]>(client, ['items'], (shown) =>
    shown.filter((item) => item !== 'b'),
  );
  assert.deepEqual(client.getQueryData(['items', 1]), ['a']);
  assert.deepEqual(client.getQueryData(['items', 2]), ['c']);
  assert.deepEqual(client.getQueryData(['other']), ['b']);

  undo();
  assert.deepEqual(client.getQueryData(['items', 1]), ['a', 'b']);
  assert.deepEqual(client.getQueryData(['items', 2]), ['b', 'c']);
});

test('an older answer still on its way does not put the old value back', async () => {
  const client = new QueryClient();
  client.setQueryData(['items'], ['a', 'b']);
  let answer: (items: string[]) => void = () => {};
  const loading = client
    .fetchQuery({
      queryKey: ['items'],
      queryFn: () => new Promise<string[]>((resolve) => (answer = resolve)),
    })
    .catch(() => undefined);

  await showAtOnce<string[]>(client, ['items'], () => ['a']);
  answer(['a', 'b']);
  await loading;
  assert.deepEqual(client.getQueryData(['items']), ['a']);
});
