import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertPolicyDecided,
  assertProductionDatabaseUrl,
} from '../../scripts/vercel-build.mjs';

test('production Vercel build fails fast when DATABASE_URL is missing or localhost', () => {
  assert.throws(
    () => assertProductionDatabaseUrl({ VERCEL_ENV: 'production' }),
    /DATABASE_URL must be set to the Railway PostgreSQL public URL/,
  );
  assert.throws(
    () =>
      assertProductionDatabaseUrl({
        VERCEL_ENV: 'production',
        DATABASE_URL: 'postgresql://unused:unused@localhost:5432/unused',
      }),
    /DATABASE_URL must be set to the Railway PostgreSQL public URL/,
  );
  assert.doesNotThrow(() =>
    assertProductionDatabaseUrl({ VERCEL_ENV: 'preview' }),
  );
  assert.doesNotThrow(() =>
    assertProductionDatabaseUrl({
      VERCEL_ENV: 'production',
      DATABASE_URL:
        'postgresql://postgres:secret@monorail.proxy.rlwy.net:12345/railway',
    }),
  );
});

test('an unfinished privacy policy cannot reach the live site', () => {
  const contactEmail = 'office@example.edu';
  const production = { VERCEL_ENV: 'production' };
  assert.throws(
    () =>
      assertPolicyDecided(production, { contactEmail, recordsKeptFor: null }),
    /privacy policy is not finished/,
  );
  assert.doesNotThrow(() =>
    assertPolicyDecided(production, {
      contactEmail,
      recordsKeptFor: '8 years',
    }),
  );
  assert.doesNotThrow(() =>
    assertPolicyDecided(
      { VERCEL_ENV: 'preview' },
      { contactEmail, recordsKeptFor: null },
    ),
  );
});
