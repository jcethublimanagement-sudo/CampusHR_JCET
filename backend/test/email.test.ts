import { envSchema } from '../src/config/env.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import bcrypt from 'bcrypt';
import {
  createEmailService,
  type EmailMessage,
  type EmailService,
} from '../src/modules/email/email.service.js';
import {
  createLoginEmailNotice,
  createPasswordNotice,
} from '../src/modules/email/password-notice.js';
import {
  createAuthService,
  type Access,
} from '../src/modules/auth/auth.service.js';
import type { UserRepository } from '../src/modules/users/users.repository.js';
import { createUserService } from '../src/modules/users/users.service.js';
import { createMemoryAuthRepository } from './fakes.js';
import { sendResendResetMail } from '../src/modules/auth/password-reset.mail.js';

test('email service reports unconfigured when API key is missing and throws on send', async () => {
  const service = createEmailService();
  assert.equal(service.isConfigured(), false);
  await assert.rejects(
    service.send({
      to: 'test@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
    }),
    /RESEND_API_KEY is missing/,
  );
});

test('email service builds password reset email with JCET branding and 6-digit OTP', async () => {
  let capturedMessage: EmailMessage | undefined;
  const service = createEmailService('re_test_key_12345');
  assert.equal(service.isConfigured(), true);

  // Mock send implementation on service
  service.send = async (msg) => {
    capturedMessage = msg;
    return { id: 'msg_123' };
  };

  const res = await service.sendPasswordReset('faculty@jcet.edu', '849201', 10);
  assert.equal(res.id, 'msg_123');
  if (!capturedMessage)
    throw new Error('Expected capturedMessage to be defined');
  assert.equal(capturedMessage.to, 'faculty@jcet.edu');
  assert.ok(capturedMessage.subject.includes('849201'));
  assert.ok(capturedMessage.html.includes('849201'));
  assert.ok(capturedMessage.html.includes('10 minutes'));
  assert.ok(
    capturedMessage.html.includes(
      'Jain College of Engineering &amp; Technology',
    ),
  );
  assert.ok(capturedMessage.text.includes('849201'));
});

test('email service builds notification email with link action', async () => {
  let capturedMessage: EmailMessage | undefined;
  const service = createEmailService(
    're_test_key_12345',
    undefined,
    'https://campushr.jcet.edu',
  );

  service.send = async (msg) => {
    capturedMessage = msg;
    return { id: 'msg_456' };
  };

  const res = await service.sendNotification(
    'hod@jcet.edu',
    'Leave Request Pending',
    'Faculty A has applied for Casual Leave.',
    'https://campushr.jcet.edu/leave/123',
  );
  assert.equal(res.id, 'msg_456');
  if (!capturedMessage)
    throw new Error('Expected capturedMessage to be defined');
  assert.equal(capturedMessage.to, 'hod@jcet.edu');
  assert.ok(capturedMessage.subject.includes('Leave Request Pending'));
  assert.ok(capturedMessage.html.includes('Faculty A has applied'));
  assert.ok(
    capturedMessage.html.includes('https://campushr.jcet.edu/leave/123'),
  );
  assert.ok(
    capturedMessage.text.includes('https://campushr.jcet.edu/leave/123'),
  );
});

test('notification renders staff copy as text and resolves an internal action', async () => {
  const messages: EmailMessage[] = [];
  const service = createEmailService(
    're_test_key_12345',
    undefined,
    'https://campushr.jcet.edu',
  );
  service.send = async (message) => {
    messages.push(message);
    return { id: 'captured' };
  };
  const title = 'Research & Development';
  const body = 'Keep values < 5 and use the "Faculty" tab.';
  await service.sendNotification(
    'faculty@example.test',
    title,
    body,
    '/leave?tab=requests&request=example',
  );
  assert.match(messages[0].html, /Research &amp; Development/);
  assert.match(messages[0].html, /values &lt; 5/);
  assert.match(
    messages[0].html,
    /href="https:\/\/campushr\.jcet\.edu\/leave\?tab=requests&amp;request=example"/,
  );
  assert.ok(messages[0].text.includes(body));
  assert.ok(
    messages[0].text.includes(
      'https://campushr.jcet.edu/leave?tab=requests&request=example',
    ),
  );

  await service.sendNotification(
    'faculty@example.test',
    title,
    body,
    'https://other.example.test/leave',
  );
  assert.doesNotMatch(messages[1].html, /<a\s/);
  assert.doesNotMatch(messages[1].text, /https:\/\//);
});

test('sendResendResetMail bridges ResetMail to email service', async () => {
  // Verifies error wrapping when invalid API key is passed
  await assert.rejects(
    sendResendResetMail('re_mock_key', undefined, {
      action: 'password-reset',
      requestId: 'test-req',
      to: 'user@example.com',
      otp: '123456',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 600000,
    }),
    /Resend/,
  );
});

test('sign-up is on by default and SIGNUP_ENABLED=false closes it', () => {
  const parse = (settings: Record<string, string>) =>
    envSchema.parse({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://localhost/test',
      JWT_ACCESS_SECRET: 'x'.repeat(32),
      CORS_ORIGIN: 'http://localhost:5173',
      ...settings,
    }).SIGNUP_ENABLED;
  assert.equal(parse({}), true);
  assert.equal(parse({ SIGNUP_ENABLED: 'false' }), false);
  // The retired college code may still be set on the server.
  assert.equal(parse({ SIGNUP_CODE: 'old' }), true);
});

test('alerts go out 100 to a call and a refused call does not stop the rest', async (t) => {
  const sizes: number[] = [];
  t.mock.method(console, 'warn', () => {});
  t.mock.method(
    globalThis,
    'fetch',
    async (_url: string, init: { body: string }) => {
      sizes.push((JSON.parse(init.body) as unknown[]).length);
      return sizes.length === 1
        ? Response.json(
            { name: 'application_error', message: 'Try later' },
            { status: 500 },
          )
        : Response.json({ data: [] });
    },
  );
  await createEmailService('re_test_key_12345').sendNotifications(
    Array.from({ length: 250 }, (_, index) => ({
      to: `u${index}@jcet.test`,
      title: 'College closed',
      body: 'Heavy rain',
    })),
  );
  assert.deepEqual(sizes, [100, 100, 50]);
});

test('a password change is told by email, and never fails the change', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const sent: string[][] = [];
  const work: Promise<unknown>[] = [];
  const mailer = (isConfigured: boolean, fails = false) =>
    createPasswordNotice(
      {
        isConfigured: () => isConfigured,
        async sendNotification(...message: string[]) {
          sent.push(message);
          if (fails) throw new Error('down');
          return { id: 'x' };
        },
      } as unknown as EmailService,
      (promise) => void work.push(promise),
    );
  mailer(false)('person@jcet.test');
  assert.equal(work.length, 0);
  mailer(true)('person@jcet.test');
  mailer(true, true)('person@jcet.test');
  await Promise.all(work);
  assert.equal(sent.length, 2);
  assert.equal(sent[0]![0], 'person@jcet.test');
  assert.match(sent[0]![2]!, /India time.*contact the college office/);
});

test('the old address is told that a sign-in email was changed', async () => {
  const sent: string[][] = [];
  createLoginEmailNotice({
    isConfigured: () => true,
    sendNotification: async (...message: string[]) => void sent.push(message),
  } as unknown as EmailService)('old@jcet.test');
  assert.equal(sent.length, 1);
  assert.equal(sent[0]![0], 'old@jcet.test');
  assert.match(
    sent[0]![2]!,
    /sign-in email was changed.*India time.*contact the college office/,
  );
});

test('changing your own password sends the notice only when it worked', async () => {
  const told: string[] = [];
  const auth = createAuthService(
    createMemoryAuthRepository([
      {
        id: 'u1',
        email: 'person@jcet.test',
        status: 'ACTIVE',
        role: 'Faculty',
        permissions: [],
        passwordHash: await bcrypt.hash('OldPassword2026!', 4),
      },
    ]).repo,
    'a'.repeat(32),
    undefined,
    (to) => void told.push(to),
  );
  const change = (current: string) =>
    auth.changePassword('u1', current, 'NewPassword2026!', undefined);
  await assert.rejects(change('wrong'));
  assert.deepEqual(told, []);
  await change('OldPassword2026!');
  assert.deepEqual(told, ['person@jcet.test']);
});

test('a new password set by HR sends the notice; other changes do not', async () => {
  const told: string[] = [];
  const login = {
    id: 'u1',
    email: 'person@jcet.test',
    employeeId: null,
    role: { id: 1, name: 'Faculty' },
  };
  const users = createUserService(
    {
      findById: async () => login,
      update: async () => login,
    } as unknown as UserRepository,
    (to) => void told.push(to),
  );
  const hr = { userId: 'hr' } as Access;
  await users.update(hr, 'u1', { status: 'INACTIVE' });
  assert.deepEqual(told, []);
  await users.update(hr, 'u1', { password: 'NewPassword2026!' });
  assert.deepEqual(told, ['person@jcet.test']);
});
