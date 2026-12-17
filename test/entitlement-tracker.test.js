import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BASELINE_SLACK_MS,
  ENTITLEMENT_LEDGER_KEY,
  SUBSCRIPTION_STARTED,
  TRIAL_STARTED,
  entitlementSnapshot,
  planEntitlementStart,
  trackEntitlement,
} from '../src/entitlementTracker.js';

function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
}

const T0 = Date.parse('2026-12-17T10:00:00Z');
const ent = (over = {}) => ({
  identifier: 'premium',
  isActive: true,
  periodType: 'TRIAL',
  productIdentifier: 'kidsit_yearly',
  latestPurchaseDate: new Date(T0 + 60_000).toISOString(),
  originalPurchaseDate: new Date(T0 + 60_000).toISOString(),
  isSandbox: false,
  ...over,
});

test('snapshot: TRIAL is a trial; NORMAL, INTRO and PREPAID are paid', () => {
  assert.equal(entitlementSnapshot(ent()).trial, true);
  for (const periodType of ['NORMAL', 'INTRO', 'PREPAID']) assert.equal(entitlementSnapshot(ent({ periodType })).trial, false);
  assert.deepEqual(entitlementSnapshot(null), { active: false });
  assert.deepEqual(entitlementSnapshot(ent({ isActive: false })), { active: false });
  assert.equal(entitlementSnapshot(ent()).latestPurchaseMs, T0 + 60_000);
  assert.equal(entitlementSnapshot(ent({ latestPurchaseDateMillis: 5 })).latestPurchaseMs, 5);
});

test('the first observation is a silent baseline, even when already subscribed', () => {
  const a = planEntitlementStart(null, entitlementSnapshot(ent()), { now: T0 });
  assert.equal(a.step, null);
  assert.equal(a.ledger.active, true);
  assert.equal(a.ledger.since, T0);
  const b = planEntitlementStart(null, entitlementSnapshot(null), { now: T0 });
  assert.equal(b.step, null);
  assert.equal(b.ledger.active, false);
});

test('inactive -> trial reports trial_started once', () => {
  const base = planEntitlementStart(null, entitlementSnapshot(null), { now: T0 }).ledger;
  const first = planEntitlementStart(base, entitlementSnapshot(ent()), { now: T0 + 70_000 });
  assert.equal(first.step, TRIAL_STARTED);
  assert.ok(first.key);
  const again = planEntitlementStart(first.ledger, entitlementSnapshot(ent()), { now: T0 + 80_000 });
  assert.equal(again.step, null, 'the listener seeing the same trial again counts nothing');
});

test('inactive -> paid reports subscription_started (INTRO counts as paid)', () => {
  const base = planEntitlementStart(null, entitlementSnapshot(null), { now: T0 }).ledger;
  assert.equal(planEntitlementStart(base, entitlementSnapshot(ent({ periodType: 'NORMAL' })), { now: T0 }).step, SUBSCRIPTION_STARTED);
  assert.equal(planEntitlementStart(base, entitlementSnapshot(ent({ periodType: 'INTRO' })), { now: T0 }).step, SUBSCRIPTION_STARTED);
});

test('trial -> paid is a conversion: subscription_started', () => {
  const base = planEntitlementStart(null, entitlementSnapshot(ent()), { now: T0 }).ledger;
  const converted = ent({ periodType: 'NORMAL', latestPurchaseDate: new Date(T0 + 7 * 86400_000).toISOString() });
  assert.equal(planEntitlementStart(base, entitlementSnapshot(converted), { now: T0 + 7 * 86400_000 }).step, SUBSCRIPTION_STARTED);
});

test('a paid renewal or the same paid state reports nothing', () => {
  const base = planEntitlementStart(null, entitlementSnapshot(ent({ periodType: 'NORMAL' })), { now: T0 }).ledger;
  const renewed = ent({ periodType: 'NORMAL', latestPurchaseDate: new Date(T0 + 31 * 86400_000).toISOString() });
  assert.equal(planEntitlementStart(base, entitlementSnapshot(renewed), { now: T0 + 31 * 86400_000 }).step, null);
});

test('restores, sandbox and purchases older than the baseline report nothing', () => {
  const base = planEntitlementStart(null, entitlementSnapshot(null), { now: T0 }).ledger;
  assert.equal(planEntitlementStart(base, entitlementSnapshot(ent()), { now: T0, restoring: true }).step, null);
  assert.equal(planEntitlementStart(base, entitlementSnapshot(ent({ isSandbox: true })), { now: T0 }).step, null);
  const old = ent({ latestPurchaseDate: new Date(T0 - BASELINE_SLACK_MS - 1000).toISOString() });
  assert.equal(planEntitlementStart(base, entitlementSnapshot(old), { now: T0 }).step, null);
  const skewed = ent({ latestPurchaseDate: new Date(T0 - 60_000).toISOString() });
  assert.equal(planEntitlementStart(base, entitlementSnapshot(skewed), { now: T0 }).step, TRIAL_STARTED, 'small clock skew still counts');
});

test('a restored entitlement does not fire later either', () => {
  const base = planEntitlementStart(null, entitlementSnapshot(null), { now: T0 }).ledger;
  const restored = planEntitlementStart(base, entitlementSnapshot(ent()), { now: T0, restoring: true });
  assert.equal(planEntitlementStart(restored.ledger, entitlementSnapshot(ent()), { now: T0 + 1000 }).step, null);
});

test('expired then a new trial on another product fires again; the same start never twice', () => {
  const base = planEntitlementStart(null, entitlementSnapshot(null), { now: T0 }).ledger;
  const t1 = planEntitlementStart(base, entitlementSnapshot(ent()), { now: T0 });
  const off = planEntitlementStart(t1.ledger, entitlementSnapshot(null), { now: T0 + 8 * 86400_000 });
  const back = planEntitlementStart(off.ledger, entitlementSnapshot(ent()), { now: T0 + 9 * 86400_000 });
  assert.equal(back.step, null, 'same product and purchase date: same key');
  const other = ent({ productIdentifier: 'kidsit_monthly', latestPurchaseDate: new Date(T0 + 9 * 86400_000).toISOString() });
  assert.equal(planEntitlementStart(off.ledger, entitlementSnapshot(other), { now: T0 + 9 * 86400_000 }).step, TRIAL_STARTED);
});

test('trackEntitlement persists the ledger and reports through storage', () => {
  const storage = memoryStorage();
  assert.equal(trackEntitlement(null, { storage, now: T0 }).step, null);
  assert.ok(JSON.parse(storage.getItem(ENTITLEMENT_LEDGER_KEY)).since === T0);
  const started = trackEntitlement(ent(), { storage, now: T0 + 70_000 });
  assert.equal(started.step, TRIAL_STARTED);
  assert.equal(trackEntitlement(ent(), { storage, now: T0 + 80_000 }).step, null);
  assert.equal(trackEntitlement(ent(), { storage: null }).step, null);
});

test('the ledger holds no identifier', () => {
  const storage = memoryStorage();
  trackEntitlement(null, { storage, now: T0 });
  trackEntitlement(ent(), { storage, now: T0 + 70_000 });
  const raw = storage.getItem(ENTITLEMENT_LEDGER_KEY);
  assert.doesNotMatch(raw, /RCAnonymousID|appUserID|transaction/i);
});
