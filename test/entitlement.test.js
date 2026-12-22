import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import {
  DAILY_ATTRIBUTE,
  DEFAULT_DAILY_CAP,
  checkAccess,
  dailyCap,
  parseUsed,
  recordUse,
  requireEntitlement,
  utcDay,
  resetEntitlementCache,
  REVENUECAT_TIMEOUT_MS,
} from '../netlify/lib/entitlement.js';

const CORS = { 'Access-Control-Allow-Origin': '*' };
const ENFORCED = { RC_SECRET_KEY: 'sk_test', AUTH_ENFORCE: 'true' };

function request(uid) {
  return new Request('https://example.test/api/guidance', {
    method: 'POST',
    headers: uid ? { 'X-RC-User': uid } : {},
  });
}

// A stand-in for RevenueCat: GET returns the subscriber, POST stores attributes.
// `used` is today's count; `raw` sets the attribute value as stored.
function fakeRevenueCat({ entitled = false, used = null, raw = null, status = 200 } = {}) {
  const calls = [];
  const store = { value: raw ?? (used === null ? null : `${utcDay()}:${used}`) };
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (status !== 200) return new Response('nope', { status });
    if ((init.method || 'GET') === 'POST') {
      store.value = JSON.parse(init.body).attributes[DAILY_ATTRIBUTE].value;
      return new Response('{}', { status: 200 });
    }
    return Response.json({
      subscriber: {
        entitlements: entitled ? { premium: { expires_date: new Date(Date.now() + 86400000).toISOString() } } : {},
        subscriber_attributes: store.value === null ? {} : { [DAILY_ATTRIBUTE]: { value: store.value } },
      },
    });
  };
  return { fetchImpl, calls, store };
}


function captureLogs(fn) {
  const logs = [];
  const orig = console.log;
  console.log = (...args) => { logs.push(args.map(String).join(' ')); };
  return Promise.resolve()
    .then(fn)
    .finally(() => { console.log = orig; })
    .then((result) => ({ result, logs }));
}

beforeEach(() => resetEntitlementCache());

test('dailyCap defaults to 50, ignores FREE_MOMENTS, rejects 0 and junk', () => {
  assert.equal(DEFAULT_DAILY_CAP, 50);
  assert.equal(dailyCap({}), 50);
  assert.equal(dailyCap({ FREE_MOMENTS: '3' }), 50);
  assert.equal(dailyCap({ FAIR_USE_DAILY_CAP: '' }), 50);
  assert.equal(dailyCap({ FAIR_USE_DAILY_CAP: '0' }), 50);
  assert.equal(dailyCap({ FAIR_USE_DAILY_CAP: '-1' }), 50);
  assert.equal(dailyCap({ FAIR_USE_DAILY_CAP: 'many' }), 50);
  assert.equal(dailyCap({ FAIR_USE_DAILY_CAP: '80' }), 80);
});

test('parseUsed counts only today', () => {
  assert.equal(parseUsed('2026-12-22:7', '2026-12-22'), 7);
  assert.equal(parseUsed('2026-12-21:7', '2026-12-22'), 0);
  assert.equal(parseUsed('3', '2026-12-22'), 0); // old free_moments_used style value
  assert.equal(parseUsed(undefined, '2026-12-22'), 0);
  assert.equal(parseUsed('2026-12-22:x', '2026-12-22'), 0);
});

test('no secret key: the check is skipped', async () => {
  const { denied, grant } = await checkAccess(request('u1'), CORS, { env: {} });
  assert.equal(denied, null);
  assert.equal(grant, null);
});

test('a subscriber is allowed and nothing is counted', async () => {
  const rc = fakeRevenueCat({ entitled: true });
  const { denied, grant } = await checkAccess(request('u1'), CORS, { env: ENFORCED, fetchImpl: rc.fetchImpl });
  assert.equal(denied, null);
  assert.equal(grant.entitled, true);
  await recordUse(grant, { env: ENFORCED, fetchImpl: rc.fetchImpl });
  assert.equal(rc.calls.filter((c) => c.method === 'POST').length, 0);
});

test('a free parent gets far more than 3 answers, then a 429 fair_use at the daily cap', async () => {
  const rc = fakeRevenueCat();
  const opts = { env: { ...ENFORCED, FAIR_USE_DAILY_CAP: '10' }, fetchImpl: rc.fetchImpl };
  for (let i = 0; i < 10; i += 1) {
    const { denied, grant } = await checkAccess(request('u1'), CORS, opts);
    assert.equal(denied, null, `answer ${i + 1} should be allowed`);
    await recordUse(grant, opts);
  }
  assert.equal(rc.store.value, `${utcDay()}:10`);

  const { denied } = await checkAccess(request('u1'), CORS, opts);
  assert.equal(denied.status, 429);
  assert.deepEqual(await denied.json(), { error: 'daily limit reached', code: 'fair_use' });
});

test('an old free_moments_used-style value or yesterday\'s count does not block', async () => {
  for (const raw of ['3', '2026-01-01:999']) {
    resetEntitlementCache();
    const rc = fakeRevenueCat({ raw });
    const { denied } = await checkAccess(request('u1'), CORS, { env: ENFORCED, fetchImpl: rc.fetchImpl });
    assert.equal(denied, null, raw);
  }
});

test('the count survives a cold start because it lives on the subscriber', async () => {
  const rc = fakeRevenueCat({ used: 50 });
  const { denied } = await checkAccess(request('u1'), CORS, { env: ENFORCED, fetchImpl: rc.fetchImpl });
  assert.equal(denied.status, 429);
});

test('a write RevenueCat has not echoed back yet still counts on this instance', async () => {
  const rc = fakeRevenueCat();
  const stale = { ...rc, fetchImpl: async (url, init = {}) => {
    if ((init.method || 'GET') === 'POST') return new Response('{}', { status: 200 });
    return Response.json({ subscriber: { entitlements: {}, subscriber_attributes: {} } });
  } };
  const opts = { env: { ...ENFORCED, FAIR_USE_DAILY_CAP: '1' }, fetchImpl: stale.fetchImpl };
  const first = await checkAccess(request('u1'), CORS, opts);
  assert.equal(first.denied, null);
  await recordUse(first.grant, opts);
  const second = await checkAccess(request('u1'), CORS, opts);
  assert.equal(second.denied.status, 429);
});

test('FREE_MOMENTS left set on Netlify no longer gates anything', async () => {
  for (const FREE_MOMENTS of ['0', '3']) {
    const rc = fakeRevenueCat({ used: 5 });
    const { denied } = await checkAccess(request('u1'), CORS, { env: { ...ENFORCED, FREE_MOMENTS }, fetchImpl: rc.fetchImpl });
    assert.equal(denied, null, FREE_MOMENTS);
  }
});

test('missing X-RC-User is denied when enforced, allowed when log-only', async () => {
  const enforced = await checkAccess(request(null), CORS, { env: ENFORCED });
  assert.equal(enforced.denied.status, 403);
  assert.equal((await enforced.denied.json()).code, 'not_entitled');
  const logOnly = await checkAccess(request(null), CORS, { env: { RC_SECRET_KEY: 'sk_test' } });
  assert.equal(logOnly.denied, null);
});

test('log-only: never denies, still counts', async () => {
  const rc = fakeRevenueCat({ used: 70 });
  const opts = { env: { RC_SECRET_KEY: 'sk_test' }, fetchImpl: rc.fetchImpl };
  const { denied, grant } = await checkAccess(request('u1'), CORS, opts);
  assert.equal(denied, null);
  await recordUse(grant, opts);
  assert.equal(rc.store.value, `${utcDay()}:71`);
});

test('RevenueCat unreachable or thrown stays fail-open when enforced', async () => {
  const rc = fakeRevenueCat({ status: 503 });
  const a = await captureLogs(() => checkAccess(request('u1'), CORS, { env: ENFORCED, fetchImpl: rc.fetchImpl }));
  assert.equal(a.result.denied, null);
  assert.equal(a.result.grant, null);
  assert.equal(a.logs[0], '[auth] allow: fail-open, RevenueCat unreachable (RevenueCat responded 503)');

  const b = await captureLogs(() => checkAccess(request('u1'), CORS, {
    env: ENFORCED,
    fetchImpl: async () => { throw new Error('offline'); },
  }));
  assert.equal(b.result.denied, null);
  assert.equal(b.result.grant, null);
  assert.equal(b.logs[0], '[auth] allow: fail-open, RevenueCat unreachable (offline)');
});

test('missing RC_SECRET_KEY is a 403 when enforced, with a deny log and no user id', async () => {
  const uid = '$RCAnonymousID:e5bfa1be4c6441ab9934e30b05d5b7a7';
  const { result, logs } = await captureLogs(() => checkAccess(request(uid), CORS, {
    env: { AUTH_ENFORCE: 'true' },
  }));
  assert.equal(result.grant, null);
  assert.equal(result.denied.status, 403);
  assert.equal(result.denied.headers.get('Content-Type'), 'application/json');
  assert.deepEqual(await result.denied.json(), {
    error: 'subscription required',
    code: 'not_entitled',
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0], '[auth] deny: RC_SECRET_KEY not set enforce=true');
  assert.equal(logs[0].includes(uid), false);
  const viaRequire = await requireEntitlement(request(uid), CORS, { env: { AUTH_ENFORCE: 'true' } });
  assert.equal(viaRequire.status, 403);
});

test('missing RC_SECRET_KEY is allowed when enforcement is off', async () => {
  const { result, logs } = await captureLogs(() => checkAccess(request('u1'), CORS, { env: {} }));
  assert.equal(result.denied, null);
  assert.equal(result.grant, null);
  assert.equal(logs[0], '[auth] allow: fail-open, RC_SECRET_KEY not set');
});

test('a failed count write does not throw', async () => {
  const opts = { env: ENFORCED, fetchImpl: async () => { throw new Error('offline'); } };
  const after = await recordUse({ uid: 'u1', entitled: false, used: 0, limit: 50, enforce: true }, opts);
  assert.equal(after.used, 1);
});

test('requireEntitlement (transcription): free parent past 3 answers is allowed, cap is a 429', async () => {
  const free = fakeRevenueCat({ used: 12 });
  assert.equal(await requireEntitlement(request('u1'), CORS, { env: ENFORCED, fetchImpl: free.fetchImpl }), null);
  resetEntitlementCache();
  const capped = fakeRevenueCat({ used: 50 });
  const denied = await requireEntitlement(request('u1'), CORS, { env: ENFORCED, fetchImpl: capped.fetchImpl });
  assert.equal(denied.status, 429);
});

test('AUTH_ENFORCE with surrounding whitespace still enforces', async () => {
  const rc = fakeRevenueCat({ used: 50 });
  const { denied } = await checkAccess(request('u1'), CORS, {
    env: { RC_SECRET_KEY: 'sk_test', AUTH_ENFORCE: ' true ' },
    fetchImpl: rc.fetchImpl,
  });
  assert.equal(denied.status, 429);
  assert.equal((await denied.json()).code, 'fair_use');
});

test('the allow path logs entitled or used/limit, never the user id', async () => {
  const uid = '$RCAnonymousID:e5bfa1be4c6441ab9934e30b05d5b7a7';
  const secret = 'sk_test_secret_value';

  const entitled = fakeRevenueCat({ entitled: true });
  const a = await captureLogs(() => checkAccess(request(uid), CORS, {
    env: { RC_SECRET_KEY: secret, AUTH_ENFORCE: 'true' }, fetchImpl: entitled.fetchImpl,
  }));
  assert.equal(a.result.denied, null);
  assert.equal(a.logs.length, 1);
  assert.equal(a.logs[0], '[auth] allow: entitled enforce=true');

  resetEntitlementCache();
  const within = fakeRevenueCat({ used: 1 });
  const b = await captureLogs(() => checkAccess(request(uid), CORS, {
    env: { RC_SECRET_KEY: secret, AUTH_ENFORCE: 'true' }, fetchImpl: within.fetchImpl,
  }));
  assert.equal(b.result.denied, null);
  assert.equal(b.logs[0], '[auth] allow: used=1/50 enforce=true');

  resetEntitlementCache();
  const logOnly = fakeRevenueCat({ used: 1 });
  const c = await captureLogs(() => checkAccess(request(uid), CORS, {
    env: { RC_SECRET_KEY: secret }, fetchImpl: logOnly.fetchImpl,
  }));
  assert.equal(c.result.denied, null);
  assert.equal(c.logs[0], '[auth] allow: used=1/50 enforce=false');

  const noKey = await captureLogs(() => checkAccess(request(uid), CORS, { env: {} }));
  assert.equal(noKey.result.denied, null);
  assert.equal(noKey.logs[0], '[auth] allow: fail-open, RC_SECRET_KEY not set');

  const down = fakeRevenueCat({ status: 503 });
  const d = await captureLogs(() => checkAccess(request(uid), CORS, {
    env: { RC_SECRET_KEY: secret, AUTH_ENFORCE: 'true' }, fetchImpl: down.fetchImpl,
  }));
  assert.equal(d.result.denied, null);
  assert.equal(d.logs[0], '[auth] allow: fail-open, RevenueCat unreachable (RevenueCat responded 503)');

  const all = [...a.logs, ...b.logs, ...c.logs, ...noKey.logs, ...d.logs].join('\n');
  assert.equal(all.includes(uid), false);
  assert.equal(all.includes(secret), false);
});

test('a hanging RevenueCat fetch times out and fails open', async () => {
  assert.equal(REVENUECAT_TIMEOUT_MS, 4000);
  const started = Date.now();
  const { result, logs } = await captureLogs(() => checkAccess(request('u1'), CORS, {
    env: ENFORCED,
    timeoutMs: 30,
    fetchImpl: () => new Promise(() => {}),
  }));
  const elapsed = Date.now() - started;
  assert.equal(result.denied, null);
  assert.equal(result.grant, null);
  assert.equal(logs[0], '[auth] allow: fail-open, RevenueCat unreachable (timeout)');
  assert.equal(logs[0].includes('u1'), false);
  assert.ok(elapsed < 1000, `timed out in ${elapsed}ms, not hung`);
});

test('the daily-cap deny and log-only lines do not include the user id', async () => {
  const uid = '$RCAnonymousID:e5bfa1be4c6441ab9934e30b05d5b7a7';
  const rc = fakeRevenueCat({ used: 50 });
  const denied = await captureLogs(() => checkAccess(request(uid), CORS, {
    env: ENFORCED, fetchImpl: rc.fetchImpl,
  }));
  assert.equal(denied.result.denied.status, 429);
  assert.equal(denied.logs[0], '[auth] DENY: daily cap reached (50/50)');
  assert.equal(denied.logs[0].includes(uid), false);

  resetEntitlementCache();
  const logOnly = await captureLogs(() => checkAccess(request(uid), CORS, {
    env: { RC_SECRET_KEY: 'sk_test' }, fetchImpl: fakeRevenueCat({ used: 50 }).fetchImpl,
  }));
  assert.equal(logOnly.result.denied, null);
  assert.equal(logOnly.logs[0], '[auth] log-only: daily cap reached (50/50)');
  assert.equal(logOnly.logs[0].includes(uid), false);
});

test('no [auth] log in the entitlement module interpolates the user id', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../netlify/lib/entitlement.js', import.meta.url), 'utf8');
  const logLines = src.split('\n').filter((line) => /console\.log\(/.test(line) && /\[auth\]/.test(line));
  assert.ok(logLines.length >= 4, `expected auth logs, got ${logLines.length}`);
  for (const line of logLines) {
    assert.equal(/\$\{uid\}|\buid\b/.test(line), false, line);
  }
});

test('each function is served only at its /api path, with a per-IP rate limit; no /api redirect', async () => {
  const { readFileSync } = await import('node:fs');
  for (const name of ['guidance', 'transcribe']) {
    const { config } = await import(`../netlify/functions/${name}.js`);
    assert.equal(config.path, `/api/${name}`, name);
    assert.deepEqual(config.rateLimit, { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] }, name);
  }
  assert.doesNotMatch(readFileSync(new URL('../netlify.toml', import.meta.url), 'utf8'), /\[\[redirects\]\]/);
});
