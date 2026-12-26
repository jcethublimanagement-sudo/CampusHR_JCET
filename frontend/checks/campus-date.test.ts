import assert from 'node:assert/strict';
import { test } from 'node:test';
import { campusDayFromNow } from '../src/lib/campusDate.ts';

test('campus dates follow the college clock, not UTC', (t) => {
  // 02:00 on 1 January at the college is still 31 December in UTC.
  t.mock.timers.enable({
    apis: ['Date'],
    now: new Date('2026-12-31T20:30:00Z'),
  });
  assert.equal(campusDayFromNow(), '2027-01-01');
  assert.equal(campusDayFromNow(3), '2027-01-04');
});
