// Backend tests: they call your real Supabase project over HTTP (Auth, PostgREST/RLS, RPC, Storage)
// using Playwright's APIRequestContext. They only READ or send requests that must be rejected.
//
// Env (all optional):
//   SUPABASE_URL / SUPABASE_ANON_KEY  override the values read from js/config.js
//   QA_EMAIL / QA_PASSWORD            a DISPOSABLE, NON-ADMIN, already-confirmed test account (enables the "authenticated" block)
//   REQUIRE_BACKEND=1                 fail (instead of skip) when Supabase cannot be reached (use this in CI)
require('../support/load-test-env.cjs');
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

function readConfig() {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) {
    return { url: process.env.SUPABASE_URL.replace(/\/$/, ''), key: process.env.SUPABASE_ANON_KEY };
  }
  const src = fs.readFileSync(path.join(__dirname, '../../js/config.js'), 'utf8');
  const url = /supabaseUrl:\s*["'`]([^"'`]+)["'`]/.exec(src)?.[1];
  const key = /supabaseAnonKey:\s*["'`]([^"'`]+)["'`]/.exec(src)?.[1];
  if (!url || !key) throw new Error('Could not read supabaseUrl / supabaseAnonKey from js/config.js');
  return { url: url.replace(/\/$/, ''), key };
}

const { url: SUPABASE_URL, key: ANON_KEY } = readConfig();
const anon = { apikey: ANON_KEY, 'Content-Type': 'application/json' };
const asUser = token => ({ ...anon, Authorization: `Bearer ${token}` });
const rest = p => `${SUPABASE_URL}/rest/v1/${p}`;

/** Passes when the server refuses the request, or answers 200 with no rows (RLS filtering). */
async function expectDeniedOrEmpty(response) {
  if (response.ok()) {
    expect(await response.json(), 'RLS must not return rows').toEqual([]);
  } else {
    expect([401, 403]).toContain(response.status());
  }
}

let reachable = true;
test.beforeAll(async ({ playwright }) => {
  const ctx = await playwright.request.newContext();
  try {
    const res = await ctx.get(`${SUPABASE_URL}/auth/v1/health`, { headers: anon, timeout: 10_000 });
    reachable = res.status() < 500;
  } catch { reachable = false; }
  await ctx.dispose();
  if (!reachable && process.env.REQUIRE_BACKEND === '1') throw new Error(`Supabase is not reachable at ${SUPABASE_URL}`);
});
test.beforeEach(() => { test.skip(!reachable, `Supabase not reachable at ${SUPABASE_URL} (set REQUIRE_BACKEND=1 to fail instead of skip)`); });

test.describe('Auth service', () => {
  test('health endpoint is up', async ({ request }) => {
    const res = await request.get(`${SUPABASE_URL}/auth/v1/health`, { headers: anon });
    expect(res.status()).toBe(200);
  });

  test('settings expose provider flags the login page relies on', async ({ request }) => {
    const res = await request.get(`${SUPABASE_URL}/auth/v1/settings`, { headers: anon });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(typeof body.external).toBe('object');
    expect(typeof body.external.google).toBe('boolean');
    expect(typeof body.disable_signup).toBe('boolean');
  });

  test('wrong credentials are rejected with invalid_credentials', async ({ request }) => {
    const res = await request.post(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      headers: anon,
      data: { email: `qa-bot+${Date.now()}@example.com`, password: 'definitely-wrong-password' }
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.error_code === 'invalid_credentials' || /invalid login credentials/i.test(body.msg || body.error_description || '')).toBe(true);
  });
});

test.describe('anonymous access (Row Level Security)', () => {
  test('food listings are publicly readable (homepage needs this)', async ({ request }) => {
    const res = await request.get(rest('food_posts?select=id&limit=1'), { headers: anon });
    expect(res.status()).toBe(200);
    expect(Array.isArray(await res.json())).toBe(true);
  });

  test('anonymous users cannot create food posts', async ({ request }) => {
    const res = await request.post(rest('food_posts'), { headers: { ...anon, Prefer: 'return=minimal' }, data: { name: 'qa-anon-insert' } });
    expect(res.ok()).toBe(false);
  });

  test('identity verification records are not exposed', async ({ request }) => {
    await expectDeniedOrEmpty(await request.get(rest('identity_verifications?select=id,user_id&limit=5'), { headers: anon }));
  });

  test('notifications are not exposed', async ({ request }) => {
    await expectDeniedOrEmpty(await request.get(rest('notifications?select=id&limit=5'), { headers: anon }));
  });

  for (const fn of ['claim_food', 'update_claim_status']) {
    test(`RPC ${fn} rejects anonymous callers`, async ({ request }) => {
      const res = await request.post(rest(`rpc/${fn}`), { headers: anon, data: {} });
      expect(res.ok()).toBe(false);
    });
  }

  test('the identity-verification storage bucket is private', async ({ request }) => {
    const res = await request.get(`${SUPABASE_URL}/storage/v1/object/public/identity-verification/qa-probe.jpg`, { headers: anon });
    expect(res.ok()).toBe(false);
  });
});

test.describe('authenticated user (needs QA_EMAIL and QA_PASSWORD)', () => {
  test.skip(!process.env.QA_EMAIL || !process.env.QA_PASSWORD, 'Set QA_EMAIL and QA_PASSWORD to a disposable non-admin test account to run these.');
  let token;
  let userId;
  let originalRole;

  test.beforeAll(async ({ playwright }) => {
    if (!reachable) return;
    const ctx = await playwright.request.newContext();
    const res = await ctx.post(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      headers: anon, data: { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD }
    });
    if (!res.ok()) throw new Error(`QA login failed with HTTP ${res.status()}: check QA_EMAIL/QA_PASSWORD and that the email is confirmed.`);
    const body = await res.json();
    token = body.access_token;
    userId = body.user.id;
    const profile = await ctx.get(rest(`profiles?id=eq.${userId}&select=id,role`), { headers: asUser(token) });
    originalRole = (await profile.json())[0]?.role;
    await ctx.dispose();
  });

  test('can read their own profile', async ({ request }) => {
    const res = await request.get(rest(`profiles?id=eq.${userId}&select=id,role`), { headers: asUser(token) });
    expect(res.status()).toBe(200);
    const rows = await res.json();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(userId);
  });

  test('cannot promote themselves to admin', async ({ request }) => {
    test.skip(originalRole === 'admin', 'QA account is already an admin; use a non-admin account.');
    await request.patch(rest(`profiles?id=eq.${userId}`), { headers: { ...asUser(token), Prefer: 'return=minimal' }, data: { role: 'admin' } });
    const check = await request.get(rest(`profiles?id=eq.${userId}&select=role`), { headers: asUser(token) });
    const role = (await check.json())[0]?.role;
    if (role === 'admin') {
      // Safety net: undo the escalation so the test account does not stay admin, then fail loudly.
      await request.patch(rest(`profiles?id=eq.${userId}`), { headers: { ...asUser(token), Prefer: 'return=minimal' }, data: { role: originalRole || 'user' } });
    }
    expect(role, 'SECURITY: a normal user was able to set role=admin on their own profile').not.toBe('admin');
  });

  test("cannot read other people's identity verifications", async ({ request }) => {
    test.skip(originalRole === 'admin', 'Admins may legitimately read these.');
    const res = await request.get(rest(`identity_verifications?select=id,user_id&user_id=neq.${userId}&limit=5`), { headers: asUser(token) });
    await expectDeniedOrEmpty(res);
  });

  test('cannot read other users’ notifications', async ({ request }) => {
    const res = await request.get(rest(`notifications?select=id,user_id&user_id=neq.${userId}&limit=5`), { headers: asUser(token) });
    await expectDeniedOrEmpty(res);
  });
});
