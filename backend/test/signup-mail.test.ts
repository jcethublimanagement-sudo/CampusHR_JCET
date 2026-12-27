import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRelaySignupMailer } from '../src/modules/signup/signup.mail.js';

const url = 'https://script.google.com/macros/s/test-deployment/exec';
const secret = 'test-only-relay-secret-at-least-32-characters';
const origin = 'https://hr.example.edu';

test('sign-up emails go through the Google script when it is set up', async (t) => {
  const sent: Record<string, unknown>[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (_url: unknown, init: RequestInit) => {
      const mail = JSON.parse(JSON.parse(String(init.body)).payload);
      sent.push(mail);
      return Response.json({ ok: true, requestId: mail.requestId });
    },
  );
  const mailer = createRelaySignupMailer(url, secret, origin);
  assert.equal(mailer.isConfigured(), true);
  const copy = { heading: '', intro: '', ignore: '' };
  await mailer.sendCode('asha@example.edu', '034219', copy);
  await mailer.sendNotification(
    'asha@example.edu',
    'Your account is approved',
    'Welcome.',
    '/login',
  );
  assert.equal(sent[0]?.action, 'signup-code');
  assert.equal(sent[0]?.otp, '034219');
  assert.equal(sent[1]?.action, 'signup-decision');
  assert.equal(sent[1]?.body, 'Welcome.\n\nhttps://hr.example.edu/login');
  assert.notEqual(sent[0]?.requestId, sent[1]?.requestId);
});

test('sign-up stays off without both script settings', async () => {
  for (const mailer of [
    createRelaySignupMailer(undefined, secret, origin),
    createRelaySignupMailer(url, undefined, origin),
  ]) {
    assert.equal(mailer.isConfigured(), false);
    await assert.rejects(
      mailer.sendNotification('a@example.edu', 'x', 'y'),
      /not set up/,
    );
  }
});

test('the script allows both decision subjects that sign-up sends', () => {
  const read = (path: string) =>
    readFileSync(new URL(path, import.meta.url), 'utf8');
  const script = read('../../integrations/google-apps-script/Code.gs');
  const service = read('../src/modules/signup/signup.service.ts');
  for (const title of [
    'Your account is approved',
    'Your account request was not approved',
  ]) {
    assert.ok(script.includes(`'${title}'`));
    assert.ok(service.includes(`'${title}'`));
  }
});
