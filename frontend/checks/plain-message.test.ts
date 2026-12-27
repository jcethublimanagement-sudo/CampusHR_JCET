import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plainMessage } from '../src/services/plainMessage.ts';

test('drops the field name and says which row is wrong', () => {
  for (const [sent, shown] of [
    [
      'endPeriod: The last period is too early.',
      'The last period is too early.',
    ],
    ['general.collegeName: Enter a name.', 'Enter a name.'],
    ['rows.0.date: Date must be YYYY-MM-DD', 'Row 1: Date must be YYYY-MM-DD'],
    // Without the field these say nothing.
    ['title: Too small: expected string', 'title: Too small: expected string'],
    [
      'Leave across 31 December: apply twice.',
      'Leave across 31 December: apply twice.',
    ],
    ['Refresh the page.', 'Refresh the page.'],
  ])
    assert.equal(plainMessage(sent!), shown);
});
