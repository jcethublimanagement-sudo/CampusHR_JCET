import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeLabel, leaveCodeLabel, shortDate } from '../lib/format.ts';

test('server codes and dates are shown in plain words', () => {
  assert.equal(codeLabel('IN_PROGRESS'), 'In progress');
  assert.equal(codeLabel('NON_TEACHING_ONLY'), 'Non-teaching staff');
  assert.equal(codeLabel('NBA_NAAC'), 'NBA / NAAC');
  assert.equal(leaveCodeLabel('CL'), 'CL');
  assert.equal(leaveCodeLabel('COMP_OFF'), 'Comp Off');
  assert.equal(leaveCodeLabel('SPL_ML'), 'SPL / ML');
  assert.equal(shortDate('2026-12-27'), '27 Dec 2026');
  assert.equal(shortDate('2026-12-27T00:00:00.000Z'), '27 Dec 2026');
  assert.equal(shortDate('soon'), 'soon');
});
