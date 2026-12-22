// RevenueCat entitlement gate for the Netlify functions, plus a daily
// fair-use cap so unlimited free answers cannot run up AI costs.
//
// - Subscribers (entitlement active, trial included) are always allowed.
// - Everyone else (the free tier: one child, unlimited answers) is allowed up
//   to DAILY_CAP answers per UTC day (env FAIR_USE_DAILY_CAP, default 50). The
//   count lives on the RevenueCat subscriber as the `guidance_daily` attribute
//   ("YYYY-MM-DD:n"), so there is no extra storage. Only a successful answer
//   counts. Over the cap is a 429, not a paywall.
// - Log-only until AUTH_ENFORCE=true, so app versions that don't send
//   X-RC-User keep working while an update rolls out. Requires RC_SECRET_KEY
//   (RevenueCat secret API key). If AUTH_ENFORCE is on and the key is missing
//   at runtime, the request is denied (403). If RevenueCat is unreachable,
//   the request is still allowed (fail-open).

const ENTITLEMENT_ID = process.env.RC_ENTITLEMENT_ID || 'premium';
const POSITIVE_TTL = 60 * 60 * 1000;
const RC_BASE = 'https://api.revenuecat.com/v1/subscribers';

export const DAILY_ATTRIBUTE = 'guidance_daily';
export const DEFAULT_DAILY_CAP = 50;
export const REVENUECAT_TIMEOUT_MS = 4000;

// ponytail: in-memory caches, empty on cold start. `entitledUntil` only saves
// RevenueCat calls. `usedFloor` covers the gap between writing the attribute
// and RevenueCat returning it on the next read.
const entitledUntil = new Map();
const usedFloor = new Map();

export function resetEntitlementCache() {
  entitledUntil.clear();
  usedFloor.clear();
}

export function dailyCap(env = process.env) {
  const n = Number.parseInt(String(env.FAIR_USE_DAILY_CAP ?? '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_DAILY_CAP;
}

export function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function isEnforced(env = process.env) {
  return /^(1|true)$/i.test(String(env.AUTH_ENFORCE || '').trim());
}

// Today's count from "YYYY-MM-DD:n". Another day, or anything else, is 0.
export function parseUsed(value, day = utcDay()) {
  const [d, raw] = String(value ?? '').split(':');
  if (d !== day) return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function floorFor(uid, day) {
  const f = usedFloor.get(uid);
  return f && f.day === day ? f.n : 0;
}


async function fetchRevenueCat(fetchImpl, url, init, timeoutMs = REVENUECAT_TIMEOUT_MS) {
  const controller = new AbortController();
  const ms = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : REVENUECAT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), ms);
  const pending = Promise.resolve(fetchImpl(url, { ...init, signal: controller.signal }));
  pending.catch(() => {});
  try {
    return await Promise.race([
      pending,
      new Promise((_, reject) => {
        controller.signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
        });
      }),
    ]);
  } catch (err) {
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.message === 'timeout') {
      throw new Error('timeout');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function readSubscriber(uid, secret, fetchImpl, timeoutMs = REVENUECAT_TIMEOUT_MS) {
  const until = entitledUntil.get(uid);
  if (until && Date.now() < until) return { entitled: true, used: 0 };
  const r = await fetchRevenueCat(fetchImpl, `${RC_BASE}/${encodeURIComponent(uid)}`, {
    headers: { Authorization: `Bearer ${secret}` },
  }, timeoutMs);
  if (!r.ok) throw new Error(`RevenueCat responded ${r.status}`);
  const { subscriber } = await r.json();
  const ent = subscriber?.entitlements?.[ENTITLEMENT_ID];
  const entitled = !!ent && (!ent.expires_date || new Date(ent.expires_date).getTime() > Date.now());
  if (entitled) {
    entitledUntil.set(uid, Date.now() + POSITIVE_TTL);
    return { entitled: true, used: 0 };
  }
  entitledUntil.delete(uid);
  const day = utcDay();
  const used = Math.max(parseUsed(subscriber?.subscriber_attributes?.[DAILY_ATTRIBUTE]?.value, day), floorFor(uid, day));
  return { entitled: false, used };
}

function denial(cors, code) {
  const fairUse = code === 'fair_use';
  return new Response(JSON.stringify({ error: fairUse ? 'daily limit reached' : 'subscription required', code }), {
    status: fairUse ? 429 : 403, headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

// Decides whether this request may proceed.
// Returns { denied, grant }:
//   denied — a 403 (no identity) or 429 (daily cap) Response, or null to proceed.
//   grant  — null when nothing is known about the caller (no secret, no id,
//            RevenueCat unreachable); otherwise { uid, entitled, used, limit,
//            enforce }. Pass it to recordUse() after a successful answer.
export async function checkAccess(req, cors, { env = process.env, fetchImpl = globalThis.fetch, timeoutMs = REVENUECAT_TIMEOUT_MS } = {}) {
  const enforce = isEnforced(env);
  const limit = dailyCap(env);
  const secret = env.RC_SECRET_KEY;
  if (!secret) {
    if (enforce) {
      console.log('[auth] deny: RC_SECRET_KEY not set enforce=true');
      return { denied: denial(cors, 'not_entitled'), grant: null };
    }
    console.log('[auth] allow: fail-open, RC_SECRET_KEY not set');
    return { denied: null, grant: null };
  }
  const deny = (reason, code) => {
    console.log(`[auth] ${enforce ? 'DENY' : 'log-only'}: ${reason}`);
    return enforce ? denial(cors, code) : null;
  };
  const uid = req.headers.get('x-rc-user');
  if (!uid) return { denied: deny('missing X-RC-User header', 'not_entitled'), grant: null };
  let sub;
  try {
    sub = await readSubscriber(uid, secret, fetchImpl, timeoutMs);
  } catch (err) {
    // ponytail: fail open when RevenueCat is unreachable — availability over strictness
    console.log(`[auth] allow: fail-open, RevenueCat unreachable (${err?.message || 'unknown error'})`);
    return { denied: null, grant: null };
  }
  const grant = { uid, entitled: sub.entitled, used: sub.used, limit, enforce };
  if (sub.entitled || sub.used < limit) {
    const detail = sub.entitled
      ? `entitled enforce=${enforce}`
      : `used=${sub.used}/${limit} enforce=${enforce}`;
    console.log(`[auth] allow: ${detail}`);
    return { denied: null, grant };
  }
  return { denied: deny(`daily cap reached (${sub.used}/${limit})`, 'fair_use'), grant };
}

// Counts one free answer for today. Call only after the answer was produced. Returns the
// grant with the new count. A failed write is logged and swallowed: the parent
// already has the answer, and the in-memory floor still holds for this instance.
export async function recordUse(grant, { env = process.env, fetchImpl = globalThis.fetch, timeoutMs = REVENUECAT_TIMEOUT_MS } = {}) {
  if (!grant || grant.entitled) return grant;
  const secret = env.RC_SECRET_KEY;
  if (!secret) return grant;
  const day = utcDay();
  const used = grant.used + 1;
  usedFloor.set(grant.uid, { day, n: used });
  try {
    const r = await fetchRevenueCat(fetchImpl, `${RC_BASE}/${encodeURIComponent(grant.uid)}/attributes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        attributes: { [DAILY_ATTRIBUTE]: { value: `${day}:${used}`, updated_at_ms: Date.now() } },
      }),
    }, timeoutMs);
    if (!r.ok) console.log(`[auth] free-use write failed: RevenueCat responded ${r.status}`);
  } catch (err) {
    console.log(`[auth] free-use write failed: ${err?.message}`);
  }
  return { ...grant, used };
}

// Kept for callers that only need the gate (transcription).
export async function requireEntitlement(req, cors, options) {
  return (await checkAccess(req, cors, options)).denied;
}
