import assert from 'node:assert/strict';
import test from 'node:test';
import { readAttendanceRows } from '../src/features/attendance/api/import-rows.ts';

const line = 'E1,2026-12-01,,,PRESENT';

test('attendance import keeps a comma inside a quoted note', () => {
  const heading = 'employeeCode,date,checkIn,checkOut,status,notes\n';
  for (const start of ['', heading, `\uFEFF${heading}`]) {
    const rows = readAttendanceRows(`${start}${line},"Late, bus broke down"`);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.employeeCode, 'E1');
    assert.equal(rows[0]!.checkIn, undefined);
    assert.equal(rows[0]!.notes, 'Late, bus broke down');
  }
});

test('attendance import refuses an unquoted comma instead of cutting the note', () => {
  assert.throws(() => readAttendanceRows(`${line},Late, bus`), /double quotes/);
});

test('attendance import of only a heading has no rows', () => {
  assert.deepEqual(readAttendanceRows('employeeCode,date'), []);
});
