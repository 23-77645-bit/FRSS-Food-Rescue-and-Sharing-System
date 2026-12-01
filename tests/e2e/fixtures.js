// Shared Playwright fixtures for the FRSS front end.
//
// MOCK mode (default): the Supabase browser SDK is replaced by a small in-page stub, so UI tests are
// fast, deterministic and never touch your real database or send real emails.
// LIVE mode (LIVE=1): the real SDK loads and tests that need the stub are skipped.
const base = require('@playwright/test');

const LIVE = process.env.LIVE === '1';
const SUPABASE_CDN = /cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/;

const STUB = `
(function () {
  const rec = c => { try { window.__sbRecord && window.__sbRecord(c); } catch (e) {} };
  const state = () => (window.__sbState = window.__sbState || {});
  // A test may preset window.__sbState.responses[method] = { data, error } or { throw: 'message' }.
  function respond(method, input, fallback) {
    rec({ method, input });
    const r = (state().responses || {})[method];
    if (r && r.throw) throw new Error(r.throw);
    return r !== undefined ? r : fallback;
  }
  function query(table) {
    const result = () => {
      const rows = ((state().tables || {})[table]) || [];
      return { data: rows, error: null, count: rows.length };
    };
    const q = new Proxy(function () {}, {
      get(_, prop) {
        if (prop === 'then') return (res, rej) => Promise.resolve(result()).then(res, rej);
        return q;
      },
      apply() { return q; }
    });
    return q;
  }
  const channel = new Proxy(function () {}, {
    get(_, prop) { return prop === 'then' ? undefined : channel; },
    apply() { return channel; }
  });
  const sessionOrNull = () => state().session || null;
  const auth = {
    async getSession() { return respond('getSession', null, { data: { session: sessionOrNull() }, error: null }); },
    async getUser() { return respond('getUser', null, { data: { user: (sessionOrNull() || {}).user || null }, error: null }); },
    onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
    async signInWithPassword(input) { return respond('signInWithPassword', input, { data: { session: { access_token: 't', user: { id: 'u1', email: input.email } } }, error: null }); },
    async signUp(input) { return respond('signUp', input, { data: { session: null, user: { id: 'u2' } }, error: null }); },
    async resetPasswordForEmail(email, options) { return respond('resetPasswordForEmail', { email, options }, { data: {}, error: null }); },
    async updateUser(input) { return respond('updateUser', input, { data: { user: { id: 'u1' } }, error: null }); },
    async signInWithOAuth(input) { return respond('signInWithOAuth', input, { data: { url: 'https://accounts.example.test/oauth' }, error: null }); },
    async signOut() { return respond('signOut', null, { error: null }); }
  };
  window.supabase = {
    createClient() {
      return {
        auth,
        from: table => query(table),
        rpc: name => query('rpc:' + name),
        channel: () => channel,
        removeChannel() {},
        storage: { from: () => new Proxy({}, { get: () => async () => ({ data: null, error: null }) }) }
      };
    }
  };
})();
`;

const test = base.test.extend({
  // Auto fixture: runs for every test. Tests that need to talk to the stub list `sb` in their arguments.
  sb: [async ({ page }, use) => {
    const calls = [];
    await page.exposeFunction('__sbRecord', c => { calls.push(c); });
    await page.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
    if (!LIVE) {
      await page.route(SUPABASE_CDN, route => route.abort());
      await page.addInitScript(STUB);
    }
    await use({
      calls,
      /** Preset stub behaviour BEFORE navigating, e.g. { responses: { signUp: { data: null, error: {...} } } } */
      async set(state) {
        await page.addInitScript(s => { window.__sbState = Object.assign(window.__sbState || {}, s); }, state);
      },
      named: name => calls.filter(c => c.method === name)
    });
  }, { auto: true }]
});

/** Replaces the dashboard with a static stub so redirect tests land on a stable page. */
async function stubDashboard(page) {
  await page.route('**/pages/dashboard.html', route => route.fulfill({
    status: 200, contentType: 'text/html', body: '<!doctype html><title>Dashboard stub</title><h1>dashboard stub</h1>'
  }));
}

/** Opens the collapsed mobile menu when the hamburger button is the active navigation. */
async function openNavIfCollapsed(page) {
  const button = page.locator('#mobileMenuBtn');
  if (await button.isVisible()) {
    if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  }
}

module.exports = { test, expect: base.expect, LIVE, stubDashboard, openNavIfCollapsed };
