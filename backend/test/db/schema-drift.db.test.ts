// Runs only through `npm run test:db` (see test/db/run.ts).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { promisify } from 'node:util';

test('schema.prisma describes the database the migrations build', async () => {
  // `--exit-code` fails the command, and so this test, when they differ.
  const { stdout } = await promisify(execFile)(
    'npx',
    [
      'prisma',
      'migrate',
      'diff',
      '--from-config-datasource',
      '--to-schema=src/database/schema.prisma',
      '--exit-code',
    ],
    { shell: process.platform === 'win32' },
  ).catch((error: { stdout?: string; stderr?: string }) =>
    assert.fail(`${error.stdout}${error.stderr}`),
  );
  assert.match(stdout, /No difference detected/);
});
