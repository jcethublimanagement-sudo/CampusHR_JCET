import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import { URL } from 'node:url';

mock.module('../lib/session.ts', { exports: { apiFetch: mock.fn() } });
const { canRequestDutySwap, roomLabel } =
  await import('../lib/exam-duty-api.ts');

const screens = ['app', 'components'].flatMap((folder) => {
  const root = new URL(`../${folder}/`, import.meta.url);
  return readdirSync(root, { recursive: true })
    .filter((name) => name.endsWith('.tsx'))
    .map((name) => ({
      // Windows lists nested files with backslashes.
      name: `${folder}/${name.replaceAll('\\', '/')}`,
      source: readFileSync(new URL(name, root), 'utf8'),
    }));
});
const modals = screens.filter(({ source }) => source.includes('<Modal'));

test('forms in a modal make room for the Android keyboard', () => {
  // Edge-to-edge Android does not resize the window, so a KeyboardAvoidingView
  // without an Android behavior leaves the field and the buttons covered.
  const forms = modals.filter(({ source }) =>
    source.includes('<KeyboardAvoidingView'),
  );
  assert.ok(forms.length > 5);
  for (const { name, source } of forms)
    assert.equal(
      source.split('<KeyboardAvoidingView').length,
      source.split("Platform.OS === 'ios' ? 'padding' : 'height'").length,
      name,
    );
});

test('page-sheet headers stay clear of the Android status bar', () => {
  for (const { name, source } of modals) {
    if (!source.includes('presentationStyle="pageSheet"')) continue;
    assert.match(source, /useSheetTopInset|SafeAreaView/, name);
  }
});

test('room names are not given a second "Room"', () => {
  assert.equal(roomLabel('Room 210'), 'Room 210');
  assert.equal(roomLabel('210'), 'Room 210');
  assert.equal(roomLabel('Roomy Hall'), 'Room Roomy Hall');
});

test('review times are shown on their IST day, not the UTC day', () => {
  for (const { name, source } of screens)
    assert.doesNotMatch(
      source,
      /(submittedAt|createdAt|hodReviewedAt|finalApprovedAt|decidedAt)\.slice\(0, 10\)/,
      name,
    );
});

test('the correction form offers only what the server records', () => {
  const { source } = screens.find(
    ({ name }) => name === 'app/(tabs)/attendance.tsx',
  );
  assert.doesNotMatch(source, /attach|correctionIssue/i);
});

test('a duty swap can be requested by its holder or by whoever manages exam duty', () => {
  const DAY_MS = 86_400_000;
  const inDays = (days) =>
    new Date(Date.now() + 330 * 60_000 + days * DAY_MS)
      .toISOString()
      .replace(/T.*/, 'T00:00:00.000Z');
  const duty = { facultyId: 'a', status: 'ASSIGNED', date: inDays(0) };
  assert.equal(canRequestDutySwap(duty, 'a', false), true);
  assert.equal(canRequestDutySwap(duty, 'b', false), false);
  assert.equal(canRequestDutySwap(duty, 'b', true), true);
  assert.equal(canRequestDutySwap(duty, null, true), true);
  assert.equal(
    canRequestDutySwap({ ...duty, status: 'SWAP_REQUESTED' }, 'a', true),
    false,
  );
  assert.equal(
    canRequestDutySwap({ ...duty, date: inDays(-1) }, 'a', true),
    false,
    'its day has passed',
  );
});

const sourceOf = (file) => screens.find(({ name }) => name === file).source;

test('the password screen shows no invented logins or device controls', () => {
  const source = sourceOf('components/profile/PasswordForm.tsx');
  assert.doesNotMatch(source, /Biometric|Last login|Active sessions|<Switch/);
  assert.match(source, /signs you out on your other devices/);
});

test('On-Duty can be withdrawn until approved and is not offered to non-teaching staff', () => {
  const source = sourceOf('app/on-duty.tsx');
  assert.match(source, /\['PENDING', 'RECOMMENDED'\]\.includes\(r\.status\)/);
  assert.match(source, /canStart = canApply && !isNonTeachingStaff\(user\)/);
  assert.doesNotMatch(sourceOf('components/home/StaffHome.tsx'), /on-duty/);
});
