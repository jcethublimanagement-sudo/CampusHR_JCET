import assert from 'node:assert/strict';
import test from 'node:test';
import { campusDay } from '../src/common/campus-time.js';
import {
  classifyFairness,
  createSwapSchema,
  fairnessQuerySchema,
} from '../src/modules/substitution/substitution-v2.routes.js';
import { createDelegationSchema } from '../src/modules/departments/acting-hod.routes.js';

test('classifyFairness categorizes available, balanced, and high-load faculty accurately', () => {
  assert.equal(classifyFairness(0, 2), 'AVAILABLE');
  assert.equal(classifyFairness(2, 2), 'BALANCED');
  assert.equal(classifyFairness(3, 2), 'HIGH_LOAD');
  assert.equal(classifyFairness(4, 1.5), 'HIGH_LOAD');
});

test('fairnessQuerySchema enforces bounded 7-to-365 day windows', () => {
  assert.equal(fairnessQuerySchema.parse({}).days, 30);
  assert.equal(fairnessQuerySchema.safeParse({ days: 90 }).success, true);
  assert.equal(fairnessQuerySchema.safeParse({ days: 2 }).success, false);
  assert.equal(fairnessQuerySchema.safeParse({ days: 500 }).success, false);
});

const today = campusDay().toISOString().slice(0, 10);

test('createSwapSchema and createDelegationSchema validate required dates and fields', () => {
  assert.equal(
    createSwapSchema.safeParse({
      requesterEntryId: '550e8400-e29b-41d4-a716-446655440000',
      peerEntryId: '550e8400-e29b-41d4-a716-446655440001',
      requesterDate: '2026-12-20',
      peerDate: '2026-12-21',
      reason: 'Attending university BOS meeting on Monday morning',
    }).success,
    true,
  );
  assert.equal(
    createDelegationSchema.safeParse({
      departmentId: 1,
      actingEmployeeId: '550e8400-e29b-41d4-a716-446655440002',
      startDate: '2026-12-22',
      endDate: '2026-12-20',
    }).success,
    false,
  );
  assert.equal(
    createDelegationSchema.safeParse({
      departmentId: 1,
      actingEmployeeId: '550e8400-e29b-41d4-a716-446655440002',
      startDate: today,
      endDate: today,
      reason: 'HOD attending VTU valuation camp',
    }).success,
    true,
  );
  assert.equal(
    createDelegationSchema.safeParse({
      departmentId: 1,
      actingEmployeeId: '550e8400-e29b-41d4-a716-446655440002',
      startDate: '2026-12-01',
      endDate: '2026-12-05',
    }).success,
    false,
    'entirely in the past',
  );
});
