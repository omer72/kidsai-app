// Detects a newly started trial or paid subscription from RevenueCat
// customer info, so the funnel counts it no matter where it began: the in-app
// paywall, an offer code, a purchase made in the App Store / Play Store app,
// or a purchase made outside the app.
//
// Pure: no Capacitor, no RevenueCat import. billing.js feeds it the active
// entitlement on every customer-info update and sends the step it returns.
//
// Rules:
// - The first observation on a device is the baseline. Whatever is active then
//   was not started here and is never reported.
// - inactive -> active: trial_started (period type TRIAL) or
//   subscription_started (NORMAL, INTRO, PREPAID). INTRO is a discounted paid
//   period, not a free one.
// - active trial -> active paid: subscription_started (the trial converted).
// - A renewal (paid -> paid), a product switch inside a trial, or the same
//   state seen again reports nothing.
// - Restores report nothing (billing.js passes restoring: true), and neither
//   does an entitlement whose latest purchase is older than the baseline
//   (a purchase made before this device started tracking).
// - Sandbox (TestFlight, Xcode, license testers) reports nothing, so test
//   purchases never reach the production funnel.
// - Each start is reported once: its key is remembered.
//
// The ledger is device-local. Nothing here is an identifier that leaves the
// device; the funnel body stays anonymous.

export const ENTITLEMENT_LEDGER_KEY = 'kidai.entitlementLedger.v1';
export const TRIAL_STARTED = 'trial_started';
export const SUBSCRIPTION_STARTED = 'subscription_started';
// A purchase this much older than the baseline still counts (clock skew between
// the store and the device).
export const BASELINE_SLACK_MS = 10 * 60 * 1000;
const MAX_KEYS = 20;

function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value) {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

// RevenueCat EntitlementInfo (purchases-capacitor) -> the fields we need.
// null or a missing entitlement means "not active".
export function entitlementSnapshot(active) {
  if (!active || active.isActive === false) return { active: false };
  const periodType = String(active.periodType || 'NORMAL').toUpperCase();
  return {
    active: true,
    trial: periodType === 'TRIAL',
    periodType,
    productId: active.productIdentifier || '',
    latestPurchaseMs: toMillis(active.latestPurchaseDateMillis) ?? toMillis(active.latestPurchaseDate),
    originalPurchaseMs: toMillis(active.originalPurchaseDateMillis) ?? toMillis(active.originalPurchaseDate),
    sandbox: active.isSandbox === true,
  };
}

function startKey(step, snap) {
  return [step, snap.productId, snap.latestPurchaseMs ?? snap.originalPurchaseMs ?? ''].join('|');
}

// Pure. Returns the next ledger and the step to report (or null).
export function planEntitlementStart(ledger, snap, { now = Date.now(), restoring = false } = {}) {
  const current = snap && snap.active
    ? { active: true, trial: !!snap.trial, productId: snap.productId || '' }
    : { active: false, trial: false, productId: '' };

  if (!ledger || ledger.v !== 1) {
    return { ledger: { v: 1, since: now, ...current, keys: [] }, step: null };
  }

  const next = { ...ledger, ...current, keys: Array.isArray(ledger.keys) ? ledger.keys : [] };
  if (!current.active) return { ledger: next, step: null };

  let step = null;
  if (!ledger.active) step = current.trial ? TRIAL_STARTED : SUBSCRIPTION_STARTED;
  else if (ledger.trial && !current.trial) step = SUBSCRIPTION_STARTED;
  if (!step) return { ledger: next, step: null };

  if (restoring || snap.sandbox) return { ledger: next, step: null };
  const purchased = snap.latestPurchaseMs ?? snap.originalPurchaseMs;
  if (purchased != null && purchased < (ledger.since ?? 0) - BASELINE_SLACK_MS) {
    return { ledger: next, step: null };
  }

  const key = startKey(step, snap);
  if (next.keys.includes(key)) return { ledger: next, step: null };
  next.keys = [...next.keys, key].slice(-MAX_KEYS);
  return { ledger: next, step, key };
}

export function readEntitlementLedger(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(ENTITLEMENT_LEDGER_KEY) || 'null');
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

// Reads, plans, and saves. Returns { step, key } or { step: null }.
export function trackEntitlement(active, { storage = globalThis.localStorage, now = Date.now(), restoring = false } = {}) {
  if (!storage) return { step: null };
  const planned = planEntitlementStart(readEntitlementLedger(storage), entitlementSnapshot(active), { now, restoring });
  try { storage.setItem(ENTITLEMENT_LEDGER_KEY, JSON.stringify(planned.ledger)); } catch { /* storage full or blocked */ }
  return planned.step ? { step: planned.step, key: planned.key } : { step: null };
}
