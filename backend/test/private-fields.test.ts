import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const src = fileURLToPath(new URL('../src', import.meta.url));

// Ways to reach the private table: the Prisma model, the relation on an
// employee, SQL, or the repository that reads it.
const READS_PRIVATE_TABLE =
  /personalDetails\b|employee_personal_details|personal-details\.repository/i;

const ALLOWED = [
  'personal-details.repository.ts',
  'personal-details.routes.ts',
  'personal-details-import.ts',
  'aishe.routes.ts',
  // Deletes them with the account; never reads them.
  'delete-account.ts',
];

test('only the personal-details files, their import and AISHE read private details', () => {
  const readers = ['modules', 'common'].flatMap((folder) =>
    readdirSync(join(src, folder), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .filter((file) =>
        READS_PRIVATE_TABLE.test(readFileSync(join(src, folder, file), 'utf8')),
      )
      .map((file) => basename(file)),
  );
  assert.ok(
    readers.includes('personal-details.repository.ts'),
    'the scan finds the file that does read them',
  );
  assert.deepEqual(
    readers.filter((file) => !ALLOWED.includes(file)),
    [],
  );
});

test('the scan recognises each way of reading private details', () => {
  for (const code of [
    'prisma.employeePersonalDetails.findMany()',
    'include: { personalDetails: true }',
    'SELECT gender FROM employee_personal_details',
    "from './personal-details.repository.js'",
  ]) {
    assert.match(code, READS_PRIVATE_TABLE);
  }
});
