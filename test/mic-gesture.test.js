import assert from 'node:assert/strict';
import test from 'node:test';
import { recordingGesture } from '../src/micGesture.js';

test('press starts, release stops, mouseleave does not, a cancelled touch discards', () => {
  assert.equal(recordingGesture('pointerdown'), 'start');
  assert.equal(recordingGesture('pointerup'), 'stop');
  assert.equal(recordingGesture('mouseleave'), 'ignore');
  assert.equal(recordingGesture('pointercancel'), 'cancel');
  assert.equal(recordingGesture('touchcancel'), 'cancel');
  assert.equal(recordingGesture('pointermove'), 'ignore');
});
