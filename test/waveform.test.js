import assert from 'node:assert/strict';
import test from 'node:test';
import { rmsFromTimeDomain, smoothLevel, pushLevel } from '../src/waveform.js';

test('rmsFromTimeDomain is 0 for dead-center silence (all 128s)', () => {
  const silent = new Uint8Array(8).fill(128);
  assert.equal(rmsFromTimeDomain(silent), 0);
});

test('rmsFromTimeDomain is close to 1 for a full-scale square wave', () => {
  // 0 and 255 are each 127 or 128 away from the center (128), not a full
  // +/-128, so the peak RMS this encoding can produce is just under 1.
  const loud = new Uint8Array([0, 255, 0, 255]);
  const r = rmsFromTimeDomain(loud);
  assert.ok(r > 0.99 && r <= 1, `expected ~1, got ${r}`);
});

test('rmsFromTimeDomain is between 0 and 1 for a mixed signal', () => {
  const mixed = new Uint8Array([128, 160, 96, 140, 128]);
  const r = rmsFromTimeDomain(mixed);
  assert.ok(r > 0 && r < 1, `expected 0 < r < 1, got ${r}`);
});

test('rmsFromTimeDomain handles empty/missing input', () => {
  assert.equal(rmsFromTimeDomain(new Uint8Array(0)), 0);
  assert.equal(rmsFromTimeDomain(null), 0);
  assert.equal(rmsFromTimeDomain(undefined), 0);
});

test('smoothLevel moves partway from prev toward next by alpha', () => {
  assert.equal(smoothLevel(0, 1, 0.5), 0.5);
  assert.equal(smoothLevel(0.2, 0.2, 0.5), 0.2);
  assert.ok(Math.abs(smoothLevel(0, 1, 0.1) - 0.1) < 1e-9);
});

test('smoothLevel default alpha is between 0 and 1 (not a snap or a no-op)', () => {
  const r = smoothLevel(0, 1);
  assert.ok(r > 0 && r < 1, `expected 0 < r < 1, got ${r}`);
});

test('repeated smoothLevel calls converge toward a steady input', () => {
  let level = 0;
  for (let i = 0; i < 50; i++) level = smoothLevel(level, 1, 0.35);
  assert.ok(level > 0.999, `expected convergence close to 1, got ${level}`);
});

test('pushLevel scrolls: drops the oldest sample, appends the new one at the end', () => {
  const history = [0.1, 0.2, 0.3, 0.4];
  const next = pushLevel(history, 0.9);
  assert.deepEqual(next, [0.2, 0.3, 0.4, 0.9]);
  // Original array is untouched.
  assert.deepEqual(history, [0.1, 0.2, 0.3, 0.4]);
});

test('pushLevel keeps the history length fixed', () => {
  let history = new Array(10).fill(0);
  for (let i = 0; i < 20; i++) history = pushLevel(history, i);
  assert.equal(history.length, 10);
  assert.deepEqual(history, [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
});
