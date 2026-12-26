import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { makeAppConfig } from '../app.config.ts';

const base = {
  name: 'CampusHR',
  slug: 'campushr-jcet',
  ios: { supportsTablet: true },
  plugins: ['expo-router', 'expo-notifications'],
};
const staging = {
  APP_VARIANT: 'staging',
  EXPO_ACCOUNT_OWNER: 'college-test',
  EXPO_PUBLIC_EXPO_PROJECT_ID: '11111111-1111-4111-8111-111111111111',
  EXPO_PUBLIC_API_URL: 'https://staging.example.edu/api/v1',
};
const production = {
  APP_VARIANT: 'production',
  EXPO_ACCOUNT_OWNER: 'college-prod',
  EXPO_PUBLIC_EXPO_PROJECT_ID: '11111111-1111-4111-8111-111111111111',
  EXPO_PUBLIC_API_URL: 'https://campushr-jcet.vercel.app/api/v1',
};

test('local Expo config advertises Android only and strips inherited iOS settings', () => {
  const config = makeAppConfig(base, {});
  assert.deepEqual(config.platforms, ['android']);
  assert.equal(config.ios, undefined);
  assert.deepEqual(config.plugins, base.plugins);
});

test('EAS refuses iOS builds for local, staging and production app variants', () => {
  assert.throws(
    () => makeAppConfig(base, { EAS_BUILD_PLATFORM: 'ios' }),
    /Android only/,
  );
  assert.throws(
    () => makeAppConfig(base, { ...staging, EAS_BUILD_PLATFORM: 'ios' }),
    /Android only/,
  );
  assert.throws(
    () => makeAppConfig(base, { ...production, EAS_BUILD_PLATFORM: 'ios' }),
    /Android only/,
  );
});

test('staging has its own identity, fixed HTTPS API and project linkage', () => {
  const config = makeAppConfig(base, staging);
  assert.equal(config.name, 'CampusHR Staging');
  assert.equal(config.scheme, 'campushr-staging');
  assert.deepEqual(config.platforms, ['android']);
  assert.equal(config.ios, undefined);
  assert.equal(config.owner, staging.EXPO_ACCOUNT_OWNER);
  assert.equal(config.extra.eas.projectId, staging.EXPO_PUBLIC_EXPO_PROJECT_ID);
  assert.equal(config.extra.appVariant, 'staging');
  assert.equal(config.android.package, 'in.jcet.campushr');
  assert.deepEqual(config.plugins, base.plugins);
  assert.equal(config.updates.enabled, false);
});

test('production keeps the CampusHR identity, scheme and validated HTTPS API', () => {
  const config = makeAppConfig(base, production);
  assert.equal(config.name, 'CampusHR');
  assert.equal(config.scheme, 'campushr');
  assert.deepEqual(config.platforms, ['android']);
  assert.equal(config.ios, undefined);
  assert.equal(config.owner, production.EXPO_ACCOUNT_OWNER);
  assert.equal(
    config.extra.eas.projectId,
    production.EXPO_PUBLIC_EXPO_PROJECT_ID,
  );
  assert.equal(config.extra.appVariant, 'production');
  assert.equal(config.android.package, 'in.jcet.campushr');
  assert.equal(config.updates.enabled, false);
});

test('hosted variants refuse missing account identifiers, unknown variants and unsafe API targets', () => {
  for (const key of Object.keys(staging).filter(
    (key) => key !== 'APP_VARIANT',
  )) {
    assert.throws(() => makeAppConfig(base, { ...staging, [key]: '' }), key);
    assert.throws(() => makeAppConfig(base, { ...production, [key]: '' }), key);
  }
  for (const api of [
    'http://staging.example.edu/api/v1',
    'https://localhost/api/v1',
    'https://127.0.0.1/api/v1',
    'https://10.0.0.1/api/v1',
    'https://api.railway.internal/api/v1',
    'https://user:password@staging.example.edu/api/v1',
    'https://staging.example.edu/wrong',
    'https://staging.example.edu/api/v1?token=value',
  ])
    assert.throws(() =>
      makeAppConfig(base, { ...production, EXPO_PUBLIC_API_URL: api }),
    );
  assert.throws(() =>
    makeAppConfig(base, { ...staging, APP_VARIANT: 'unknown' }),
  );
  assert.throws(() =>
    makeAppConfig(base, {
      ...staging,
      EXPO_PUBLIC_EXPO_PROJECT_ID: 'replace-me',
    }),
  );
});

test('EAS staging and production profiles cannot silently build the local app variant', () => {
  assert.throws(() => makeAppConfig(base, { EAS_BUILD_PROFILE: 'staging' }));
  assert.throws(() =>
    makeAppConfig(base, { EAS_BUILD_PROFILE: 'staging-apk' }),
  );
  assert.throws(() => makeAppConfig(base, { EAS_BUILD_PROFILE: 'production' }));
  assert.throws(() =>
    makeAppConfig(base, { EAS_BUILD_PROFILE: 'production-apk' }),
  );
});

test('a release bundle without a public API address fails instead of using localhost', () => {
  for (const EXPO_PUBLIC_API_URL of [
    undefined,
    '',
    'not a url',
    'http://localhost:4000/api/v1',
    'http://192.168.1.4:4000/api/v1',
  ])
    assert.throws(
      () =>
        makeAppConfig(base, { NODE_ENV: 'production', EXPO_PUBLIC_API_URL }),
      /public HTTPS/,
    );
  const { EXPO_PUBLIC_API_URL } = production;
  assert.ok(
    makeAppConfig(base, { NODE_ENV: 'production', EXPO_PUBLIC_API_URL }),
  );
  // Development, and a local web preview that says so, may use localhost.
  assert.ok(makeAppConfig(base, { NODE_ENV: 'development' }));
  assert.ok(
    makeAppConfig(base, { NODE_ENV: 'production', APP_VARIANT: 'local' }),
  );
});

test('eas.json defines Vercel HTTPS production and staging profiles without retired Railway or Socket.IO URLs', () => {
  const eas = JSON.parse(
    readFileSync(new URL('../eas.json', import.meta.url), 'utf8'),
  );
  const envExample = readFileSync(
    new URL('../.env.example', import.meta.url),
    'utf8',
  );
  assert.ok(!envExample.includes('EXPO_PUBLIC_SOCKET_URL'));
  for (const profileName of ['staging', 'production']) {
    const profile = eas.build[profileName];
    assert.ok(profile, `missing ${profileName} profile`);
    assert.equal(profile.env.APP_VARIANT, profileName);
    assert.match(profile.env.EXPO_PUBLIC_API_URL, /^https:\/\/.+\/api\/v1$/);
    assert.ok(
      !profile.env.EXPO_PUBLIC_API_URL.includes('.up.railway.app'),
      `${profileName} must not point to retired Railway app URL`,
    );
    assert.equal(profile.env.EXPO_PUBLIC_SOCKET_URL, undefined);
  }
  assert.equal(eas.build['production-apk'].extends, 'production');
  assert.equal(eas.build['production-apk'].android.buildType, 'apk');
});
