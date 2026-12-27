import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import { URL } from 'node:url';

mock.module('../lib/session.ts', { exports: { apiFetch: mock.fn() } });
const { roomLabel } = await import('../lib/exam-duty-api.ts');

const screens = ['app', 'components'].flatMap((folder) => {
  const root = new URL(`../${folder}/`, import.meta.url);
  return readdirSync(root, { recursive: true })
    .filter((name) => name.endsWith('.tsx'))
    .map((name) => ({
      name: `${folder}/${name}`,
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
