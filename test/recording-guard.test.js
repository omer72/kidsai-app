import assert from 'node:assert/strict';
import test from 'node:test';
import en from '../src/i18n/en.json' with { type: 'json' };
import he from '../src/i18n/he.json' with { type: 'json' };
import { formatAppVersion } from '../src/appVersion.js';
import {
  BROKEN_HOLD_MS,
  BROKEN_RECORDING_BYTES,
  isNativeIosPlatform,
  recordingFailureKey,
  recordingVerdict,
} from '../src/recordingGuard.js';

test('a tiny file is broken only after a real hold', () => {
  assert.equal(BROKEN_RECORDING_BYTES, 4000);
  assert.equal(BROKEN_HOLD_MS, 1000);
  // Stuck iPhone upload: 2100 bytes after the user held and talked.
  assert.equal(recordingVerdict({ byteLength: 2100, heldMs: 3000 }), 'broken');
  // Chrome ~16KB/s: a 0.45s "yes" is about 7.5KB and must upload.
  assert.equal(recordingVerdict({ byteLength: 7500, heldMs: 450 }), 'ok');
  // Same size after a long hold is a real take, not the 2100-byte failure.
  assert.equal(recordingVerdict({ byteLength: 7500, heldMs: 2000 }), 'ok');
  assert.equal(recordingVerdict({ byteLength: 130673, heldMs: 5000 }), 'ok');
  // Under the floor, but they barely held: not the stuck-session message.
  assert.equal(recordingVerdict({ byteLength: 3500, heldMs: 700 }), 'ok');
  assert.equal(recordingVerdict({ byteLength: 0, heldMs: 500 }), 'too-short');
  assert.equal(recordingVerdict({ byteLength: undefined, heldMs: 2000 }), 'broken');
  // Native AAC reports duration. A 200ms file after a 2s hold is broken
  // even when the container is larger than the web byte floor.
  assert.equal(recordingVerdict({ byteLength: 8000, heldMs: 2000, durationMs: 200 }), 'broken');
  assert.equal(recordingVerdict({ byteLength: 2000, heldMs: 2000, durationMs: 1500 }), 'broken');
  // A half-second word at 128kbps is several KB and must upload.
  assert.equal(recordingVerdict({ byteLength: 8000, heldMs: 1200, durationMs: 500 }), 'ok');
  assert.equal(recordingVerdict({ byteLength: 8000, heldMs: 600, durationMs: 200 }), 'ok');
});

test('restart-phone copy is native iOS only; other platforms say we could not hear', () => {
  assert.equal(isNativeIosPlatform('ios', true), true);
  assert.equal(isNativeIosPlatform('ios', false), false);
  assert.equal(isNativeIosPlatform('android', true), false);
  assert.equal(isNativeIosPlatform('web', false), false);
  assert.equal(recordingFailureKey('broken', true), 'flowA.errors.recordingFailed');
  assert.equal(recordingFailureKey('broken', true, { systemEnded: true }), 'flowA.errors.tooShort');
  assert.equal(recordingFailureKey('ok', true, { systemEnded: true }), null);
  assert.equal(recordingFailureKey('ok', true, { failedToRecord: true }), 'flowA.errors.couldNotHear');
  assert.equal(recordingFailureKey('broken', true, { failedToRecord: true }), 'flowA.errors.couldNotHear');
  assert.equal(recordingFailureKey('broken', false), 'flowA.errors.couldNotHear');
  assert.equal(recordingFailureKey('too-short', true), 'flowA.errors.tooShort');
  assert.match(en.flowA.errors.tooShort, /hold the mic/i);
  assert.match(he.flowA.errors.tooShort, /החזיקו את המיקרופון/);
  assert.equal(recordingFailureKey('ok', true), null);
  assert.match(en.flowA.errors.recordingFailed, /restart your phone/i);
  assert.match(he.flowA.errors.recordingFailed, /הפעילו מחדש את הטלפון/);
  assert.match(en.flowA.errors.couldNotHear, /couldn't hear anything/i);
  assert.match(he.flowA.errors.couldNotHear, /לא שמענו כלום/);
});

test('formatAppVersion keeps the store version and the build', () => {
  assert.equal(formatAppVersion({ version: '1.0.19', build: '16' }), '1.0.19 (16)');
  assert.equal(formatAppVersion({ version: '1.0.19' }), '1.0.19');
  assert.equal(formatAppVersion(null, '1.0.18'), '1.0.18');
});
