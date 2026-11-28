import assert from 'node:assert/strict';
import test from 'node:test';
import en from '../src/i18n/en.json' with { type: 'json' };
import he from '../src/i18n/he.json' with { type: 'json' };
import { formatAppVersion } from '../src/appVersion.js';
import { isRecordingTooSmall, MIN_RECORDING_BYTES } from '../src/recordingGuard.js';

test('uploads under 8000 bytes are refused, the working 130KB file is not', () => {
  assert.equal(MIN_RECORDING_BYTES, 8000);
  assert.equal(isRecordingTooSmall(2100), true);
  assert.equal(isRecordingTooSmall(7999), true);
  assert.equal(isRecordingTooSmall(8000), false);
  assert.equal(isRecordingTooSmall(130673), false);
  assert.equal(isRecordingTooSmall(0), true);
  assert.equal(isRecordingTooSmall(undefined), true);
});

test('the failure copy tells the user to retry and, if it persists, to restart the phone', () => {
  assert.match(en.flowA.errors.recordingFailed, /Try again/);
  assert.match(en.flowA.errors.recordingFailed, /restart your phone/i);
  assert.match(he.flowA.errors.recordingFailed, /נסו שוב/);
  assert.match(he.flowA.errors.recordingFailed, /הפעילו מחדש את הטלפון/);
});

test('formatAppVersion keeps the store version and the build', () => {
  assert.equal(formatAppVersion({ version: '1.0.19', build: '16' }), '1.0.19 (16)');
  assert.equal(formatAppVersion({ version: '1.0.19' }), '1.0.19');
  assert.equal(formatAppVersion(null, '1.0.18'), '1.0.18');
});
