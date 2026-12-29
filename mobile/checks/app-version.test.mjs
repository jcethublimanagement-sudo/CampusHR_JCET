import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compareSemver,
  evaluateMobileVersionPolicy,
} from '../lib/app-version.ts';

test('compareSemver orders 3-part versions numerically', () => {
  assert.equal(compareSemver('0.1.0', '1.0.0'), -1);
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.2.0', '1.10.0'), -1);
  assert.equal(compareSemver('2.0.0', '1.9.9'), 1);
});

test('evaluateMobileVersionPolicy flags outdated apps and links only to Google Play', () => {
  assert.deepEqual(
    evaluateMobileVersionPolicy('0.1.0', {
      minMobileVersion: '1.0.0',
      downloadUrl:
        'https://play.google.com/store/apps/details?id=in.jcet.campushr',
    }),
    {
      outdated: true,
      minMobileVersion: '1.0.0',
      downloadUrl:
        'https://play.google.com/store/apps/details?id=in.jcet.campushr',
    },
  );
  assert.deepEqual(
    evaluateMobileVersionPolicy('1.0.0', {
      minMobileVersion: '1.0.0',
      downloadUrl:
        'https://play.google.com/store/apps/details?id=in.jcet.campushr',
    }),
    {
      outdated: false,
      minMobileVersion: '1.0.0',
      downloadUrl:
        'https://play.google.com/store/apps/details?id=in.jcet.campushr',
    },
  );
  assert.equal(
    evaluateMobileVersionPolicy('0.1.0', {
      minMobileVersion: '1.0.0',
      downloadUrl: 'https://campushr-jcet.vercel.app/campushr.apk',
    }).downloadUrl,
    null,
  );
  assert.equal(
    evaluateMobileVersionPolicy('0.1.0', {
      minMobileVersion: '1.0.0',
      downloadUrl: 'https://play.google.com/store/apps/details?id=another.app',
    }).downloadUrl,
    null,
  );
});
