import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import {
  DEFAULT_FREE_MOMENTS,
  FREE_ATTRIBUTE,
  checkAccess,
  freeLimit,
  freeRemaining,
  recordFreeUse,
  requireEntitlement,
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
function fakeRevenueCat({ entitled = false, used = null, status = 200 } = {}) {
  const calls = [];
  const store = { used };
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (status !== 200) return new Response('nope', { status });
    if ((init.method || 'GET') === 'POST') {
      store.used = Number(JSON.parse(init.body).attributes[FREE_ATTRIBUTE].value);
      return new Response('{}', { status: 200 });
    }
    return Response.json({
      subscriber: {
        entitlements: entitled ? { premium: { expires_date: new Date(Date.now() + 86400000).toISOString() } } : {},
        subscriber_attributes: store.used === null ? {} : { [FREE_ATTRIBUTE]: { value: String(store.used) } },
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

test('freeLimit defaults to 3 and accepts 0', () => {
  assert.equal(DEFAULT_FREE_MOMENTS, 3);
  assert.equal(freeLimit({}), 3);
  assert.equal(freeLimit({ FREE_MOMENTS: '' }), 3);
  assert.equal(freeLimit({ FREE_MOMENTS: '0' }), 0);
  assert.equal(freeLimit({ FREE_MOMENTS: '5' }), 5);
  assert.equal(freeLimit({ FREE_MOMENTS: '-1' }), 3);
  assert.equal(freeLimit({ FREE_MOMENTS: 'many' }), 3);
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
  assert.equal(freeRemaining(grant), null);
  await recordFreeUse(grant, { env: ENFORCED, fetchImpl: rc.fetchImpl });
  assert.equal(rc.calls.filter((c) => c.method === 'POST').length, 0);
});

test('a new parent gets three answers, then a 403 with code free_limit', async () => {
  const rc = fakeRevenueCat();
  const opts = { env: ENFORCED, fetchImpl: rc.fetchImpl };
  const remaining = [];
  for (let i = 0; i < 3; i += 1) {
    const { denied, grant } = await checkAccess(request('u1'), CORS, opts);
    assert.equal(denied, null, `answer ${i + 1} should be allowed`);
    remaining.push(freeRemaining(await recordFreeUse(grant, opts)));
  }
  assert.deepEqual(remaining, [2, 1, 0]);
  assert.equal(rc.store.used, 3);

  const { denied } = await checkAccess(request('u1'), CORS, opts);
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: 'subscription required', code: 'free_limit', free_limit: 3 });
});

test('the count survives a cold start because it lives on the subscriber', async () => {
  const rc = fakeRevenueCat({ used: 3 });
  const { denied } = await checkAccess(request('u1'), CORS, { env: ENFORCED, fetchImpl: rc.fetchImpl });
  assert.equal(denied.status, 403);
});

test('a write RevenueCat has not echoed back yet still counts on this instance', async () => {
  const rc = fakeRevenueCat();
  const stale = { ...rc, fetchImpl: async (url, init = {}) => {
    if ((init.method || 'GET') === 'POST') return new Response('{}', { status: 200 });
    return Response.json({ subscriber: { entitlements: {}, subscriber_attributes: {} } });
  } };
  const opts = { env: { ...ENFORCED, FREE_MOMENTS: '1' }, fetchImpl: stale.fetchImpl };
  const first = await checkAccess(request('u1'), CORS, opts);
  assert.equal(first.denied, null);
  await recordFreeUse(first.grant, opts);
  const second = await checkAccess(request('u1'), CORS, opts);
  assert.equal(second.denied.status, 403);
});

test('FREE_MOMENTS=0 is the old hard gate', async () => {
  const rc = fakeRevenueCat();
  const { denied } = await checkAccess(request('u1'), CORS, { env: { ...ENFORCED, FREE_MOMENTS: '0' }, fetchImpl: rc.fetchImpl });
  assert.equal(denied.status, 403);
});

test('missing X-RC-User is denied when enforced, allowed when log-only', async () => {
  const enforced = await checkAccess(request(null), CORS, { env: ENFORCED });
  assert.equal(enforced.denied.status, 403);
  assert.equal((await enforced.denied.json()).code, 'not_entitled');
  const logOnly = await checkAccess(request(null), CORS, { env: { RC_SECRET_KEY: 'sk_test' } });
  assert.equal(logOnly.denied, null);
});

test('log-only: never denies, still counts, reports no remaining', async () => {
  const rc = fakeRevenueCat({ used: 7 });
  const opts = { env: { RC_SECRET_KEY: 'sk_test' }, fetchImpl: rc.fetchImpl };
  const { denied, grant } = await checkAccess(request('u1'), CORS, opts);
  assert.equal(denied, null);
  const after = await recordFreeUse(grant, opts);
  assert.equal(rc.store.used, 8);
  assert.equal(freeRemaining(after), null);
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
    free_limit: 3,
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
  const after = await recordFreeUse({ uid: 'u1', entitled: false, used: 0, limit: 3, enforce: true }, opts);
  assert.equal(after.used, 1);
});

test('requireEntitlement still returns only the denial', async () => {
  const rc = fakeRevenueCat({ used: 3 });
  const denied = await requireEntitlement(request('u1'), CORS, { env: ENFORCED, fetchImpl: rc.fetchImpl });
  assert.equal(denied.status, 403);
});

test('AUTH_ENFORCE with surrounding whitespace still enforces', async () => {
  const rc = fakeRevenueCat({ used: 3 });
  const { denied } = await checkAccess(request('u1'), CORS, {
    env: { RC_SECRET_KEY: 'sk_test', AUTH_ENFORCE: ' true ' },
    fetchImpl: rc.fetchImpl,
  });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, 'free_limit');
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
  assert.equal(b.logs[0], '[auth] allow: used=1/3 enforce=true');

  resetEntitlementCache();
  const logOnly = fakeRevenueCat({ used: 1 });
  const c = await captureLogs(() => checkAccess(request(uid), CORS, {
    env: { RC_SECRET_KEY: secret }, fetchImpl: logOnly.fetchImpl,
  }));
  assert.equal(c.result.denied, null);
  assert.equal(c.logs[0], '[auth] allow: used=1/3 enforce=false');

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

test('the free-limit deny and log-only lines do not include the user id', async () => {
  const uid = '$RCAnonymousID:e5bfa1be4c6441ab9934e30b05d5b7a7';
  const rc = fakeRevenueCat({ used: 3 });
  const denied = await captureLogs(() => checkAccess(request(uid), CORS, {
    env: ENFORCED, fetchImpl: rc.fetchImpl,
  }));
  assert.equal(denied.result.denied.status, 403);
  assert.equal(denied.logs[0], '[auth] DENY: free allowance used (3/3)');
  assert.equal(denied.logs[0].includes(uid), false);

  resetEntitlementCache();
  const logOnly = await captureLogs(() => checkAccess(request(uid), CORS, {
    env: { RC_SECRET_KEY: 'sk_test' }, fetchImpl: fakeRevenueCat({ used: 3 }).fetchImpl,
  }));
  assert.equal(logOnly.result.denied, null);
  assert.equal(logOnly.logs[0], '[auth] log-only: free allowance used (3/3)');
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
