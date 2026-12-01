const { test, expect, LIVE, stubDashboard } = require('./fixtures');

test.skip(LIVE, 'These tests use the Supabase stub. Run without LIVE=1.');

const status = page => page.locator('#authStatus');

async function fillLogin(page, email = 'jane@example.test', password = 'password123') {
  await page.locator('#loginForm [name="email"]').fill(email);
  await page.locator('#loginForm [name="password"]').fill(password);
}

test.describe('login', () => {
  test('password visibility toggle works', async ({ page }) => {
    await page.goto('pages/login.html');
    const input = page.locator('#password');
    await expect(input).toHaveAttribute('type', 'password');
    await page.locator('#togglePassword').click();
    await expect(input).toHaveAttribute('type', 'text');
    await expect(page.locator('#togglePassword')).toHaveAttribute('aria-label', 'Hide password');
    await page.locator('#togglePassword').click();
    await expect(input).toHaveAttribute('type', 'password');
  });

  test('empty form is blocked by browser validation (no request sent)', async ({ page, sb }) => {
    await page.goto('pages/login.html');
    await page.locator('#loginForm button[type="submit"]').click();
    expect(await page.locator('#loginForm [name="email"]').evaluate(el => el.validity.valueMissing)).toBe(true);
    expect(sb.named('signInWithPassword')).toHaveLength(0);
  });

  test('successful login sends trimmed credentials and opens the dashboard', async ({ page, sb }) => {
    await stubDashboard(page);
    await page.goto('pages/login.html');
    await fillLogin(page, '  jane@example.test  ', 'password123');
    await page.locator('#loginForm button[type="submit"]').click();
    await page.waitForURL('**/pages/dashboard.html');
    const [call] = sb.named('signInWithPassword');
    expect(call.input).toEqual({ email: 'jane@example.test', password: 'password123' });
  });

  test('invalid credentials: message shown, user stays, form stays usable', async ({ page, sb }) => {
    await sb.set({ responses: { signInWithPassword: { data: null, error: { code: 'invalid_credentials', message: 'Invalid login credentials' } } } });
    await page.goto('pages/login.html');
    await fillLogin(page);
    await page.locator('#loginForm button[type="submit"]').click();
    await expect(status(page)).toBeVisible();
    await expect(status(page)).toContainText('Email or password is incorrect');
    await expect(page).toHaveURL(/\/pages\/login\.html$/);
    await expect(page.locator('#loginForm button[type="submit"]')).toBeEnabled();
    await expect(page.locator('#password')).toHaveValue('password123');
  });

  test('unconfirmed email shows the confirmation hint', async ({ page, sb }) => {
    await sb.set({ responses: { signInWithPassword: { data: null, error: { code: 'email_not_confirmed', message: 'Email not confirmed' } } } });
    await page.goto('pages/login.html');
    await fillLogin(page);
    await page.locator('#loginForm button[type="submit"]').click();
    await expect(status(page)).toContainText('confirmation link');
  });

  test('network failure is reported and retry is possible', async ({ page, sb }) => {
    await sb.set({ responses: { signInWithPassword: { throw: 'Failed to fetch' } } });
    await page.goto('pages/login.html');
    await fillLogin(page);
    await page.locator('#loginForm button[type="submit"]').click();
    await expect(status(page)).toContainText('Cannot connect to the account service');
    await expect(page.locator('#loginForm button[type="submit"]')).toBeEnabled();
  });

  test('"Remember me" switches the session to persistent storage', async ({ page }) => {
    await stubDashboard(page);
    await page.goto('pages/login.html');
    const rememberKey = await page.evaluate(() => `sb-${new URL(window.FRSS_CONFIG.supabaseUrl).hostname.split('.')[0]}-auth-token-remember`);
    await fillLogin(page);
    await page.locator('#loginForm [name="remember"]').check();
    await page.locator('#loginForm button[type="submit"]').click();
    await page.waitForURL('**/pages/dashboard.html');
    expect(await page.evaluate(k => localStorage.getItem(k), rememberKey)).toBe('true');
  });

  test('without "Remember me" no persistent flag is stored', async ({ page }) => {
    await stubDashboard(page);
    await page.goto('pages/login.html');
    const rememberKey = await page.evaluate(() => `sb-${new URL(window.FRSS_CONFIG.supabaseUrl).hostname.split('.')[0]}-auth-token-remember`);
    await fillLogin(page);
    await page.locator('#loginForm button[type="submit"]').click();
    await page.waitForURL('**/pages/dashboard.html');
    expect(await page.evaluate(k => localStorage.getItem(k), rememberKey)).toBeNull();
  });

  test('an existing session on the login page opens the dashboard', async ({ page, sb }) => {
    await stubDashboard(page);
    await sb.set({ session: { access_token: 't', user: { id: 'u1', email: 'jane@example.test' } } });
    await page.goto('pages/login.html');
    await page.waitForURL('**/pages/dashboard.html');
  });

  test('links lead to register and forgot-password pages', async ({ page }) => {
    await page.goto('pages/login.html');
    await page.getByRole('link', { name: 'Create an account' }).click();
    await page.waitForURL('**/pages/register.html');
    await page.goBack();
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await page.waitForURL('**/pages/forgotpassword.html');
  });
});

test.describe('Google sign-in', () => {
  test('starts OAuth with the right provider and redirect, then navigates to Google', async ({ page, sb }) => {
    await page.route('**/auth/v1/settings', route => route.fulfill({ json: { external: { google: true } } }));
    await page.route('https://accounts.example.test/**', route => route.fulfill({ contentType: 'text/html', body: '<title>provider stub</title>' }));
    await page.goto('pages/login.html');
    await page.locator('.google-btn').click();
    await page.waitForURL('https://accounts.example.test/**');
    const [call] = sb.named('signInWithOAuth');
    expect(call.input.provider).toBe('google');
    expect(call.input.options.redirectTo).toMatch(/\/pages\/login\.html$/);
    expect(call.input.options.skipBrowserRedirect).toBe(true);
  });

  test('provider disabled in Supabase shows a friendly message', async ({ page }) => {
    await page.route('**/auth/v1/settings', route => route.fulfill({ json: { external: { google: false } } }));
    await page.goto('pages/login.html');
    await page.locator('.google-btn').click();
    await expect(status(page)).toContainText('Google sign-in is not configured yet');
    await expect(page.locator('.google-btn')).toBeEnabled();
  });

  test('auth service outage shows a friendly message', async ({ page }) => {
    await page.route('**/auth/v1/settings', route => route.fulfill({ status: 500, body: 'down' }));
    await page.goto('pages/login.html');
    await page.locator('.google-btn').click();
    await expect(status(page)).toContainText('account service is unavailable');
  });

  test('cancelled consent screen is explained and the URL is cleaned', async ({ page }) => {
    await page.goto('pages/login.html?error=access_denied&error_description=User+denied');
    await expect(status(page)).toContainText('cancelled or access was denied');
    await expect(page).toHaveURL(/\/pages\/login\.html$/);
  });

  test('code-exchange failure hides provider details', async ({ page }) => {
    await page.goto('pages/login.html?error=server_error&error_description=Unable+to+exchange+external+code');
    await expect(status(page)).toContainText('temporarily unavailable');
    await expect(status(page)).not.toContainText('exchange');
    await expect(page).toHaveURL(/\/pages\/login\.html$/);
  });
});

test.describe('registration', () => {
  async function fillRegister(page, o = {}) {
    const v = { fullName: 'Jane Doe', email: 'jane@example.test', password: 'password123', confirm: 'password123', terms: true, ...o };
    await page.locator('#registerForm [name="fullName"]').fill(v.fullName);
    await page.locator('#registerForm [name="email"]').fill(v.email);
    await page.locator('#registerForm [name="password"]').fill(v.password);
    await page.locator('#registerForm [name="confirmPassword"]').fill(v.confirm);
    if (v.terms) await page.locator('#registerForm [name="terms"]').check();
  }
  const submit = page => page.locator('#registerForm button[type="submit"]').click();

  test('sign-up sends trimmed metadata and shows the confirmation notice', async ({ page, sb }) => {
    await page.goto('pages/register.html');
    await fillRegister(page, { fullName: '  Jane Doe  ', email: '  jane@example.test ' });
    await submit(page);
    await expect(status(page)).toContainText('Check your email for a confirmation link');
    await expect(page.locator('#registerForm [name="email"]')).toHaveValue('');
    const [call] = sb.named('signUp');
    expect(call.input.email).toBe('jane@example.test');
    expect(call.input.options.data.full_name).toBe('Jane Doe');
    expect(call.input.options.emailRedirectTo).toMatch(/\/pages\/dashboard\.html$/);
  });

  test('sign-up that returns a session opens the dashboard', async ({ page, sb }) => {
    await stubDashboard(page);
    await sb.set({ responses: { signUp: { data: { session: { access_token: 't' } }, error: null } } });
    await page.goto('pages/register.html');
    await fillRegister(page);
    await submit(page);
    await page.waitForURL('**/pages/dashboard.html');
  });

  test('mismatched passwords are rejected before any request', async ({ page, sb }) => {
    await page.goto('pages/register.html');
    await fillRegister(page, { confirm: 'password124' });
    await submit(page);
    await expect(status(page)).toContainText("Passwords don't match.");
    expect(sb.named('signUp')).toHaveLength(0);
  });

  test('whitespace-only name is rejected', async ({ page, sb }) => {
    await page.goto('pages/register.html');
    await fillRegister(page, { fullName: '   ' });
    await submit(page);
    await expect(status(page)).toContainText('Please enter your full name.');
    expect(sb.named('signUp')).toHaveLength(0);
  });

  test('terms checkbox and 8-character minimum are enforced by the browser', async ({ page, sb }) => {
    await page.goto('pages/register.html');
    await fillRegister(page, { password: 'short', confirm: 'short', terms: false });
    await submit(page);
    expect(await page.locator('#registerForm [name="terms"]').evaluate(el => el.validity.valueMissing)).toBe(true);
    expect(await page.locator('#registerForm [name="password"]').evaluate(el => el.validity.tooShort)).toBe(true);
    expect(sb.named('signUp')).toHaveLength(0);
  });

  test('email rate limit is explained', async ({ page, sb }) => {
    await sb.set({ responses: { signUp: { data: null, error: { code: 'over_email_send_rate_limit', message: 'rate limit' } } } });
    await page.goto('pages/register.html');
    await fillRegister(page);
    await submit(page);
    await expect(status(page)).toContainText('Too many email requests');
  });

  test('network failure keeps the typed data and re-enables the button', async ({ page, sb }) => {
    await sb.set({ responses: { signUp: { throw: 'Failed to fetch' } } });
    await page.goto('pages/register.html');
    await fillRegister(page);
    await submit(page);
    await expect(status(page)).toContainText('Cannot connect');
    await expect(page.locator('#registerForm [name="email"]')).toHaveValue('jane@example.test');
    await expect(page.locator('#registerForm button[type="submit"]')).toBeEnabled();
  });
});

test.describe('password recovery', () => {
  test('forgot password requests a reset link with the correct redirect', async ({ page, sb }) => {
    await page.goto('pages/forgotpassword.html');
    await page.locator('#forgotPasswordForm [name="email"]').fill(' jane@example.test ');
    await page.locator('#forgotPasswordForm button[type="submit"]').click();
    await expect(status(page)).toContainText('If an account exists for that email');
    await expect(page.locator('#forgotPasswordForm [name="email"]')).toHaveValue('');
    const [call] = sb.named('resetPasswordForEmail');
    expect(call.input.email).toBe('jane@example.test');
    expect(call.input.options.redirectTo).toMatch(/\/pages\/resetpassword\.html$/);
  });

  test('forgot password surfaces service errors', async ({ page, sb }) => {
    await sb.set({ responses: { resetPasswordForEmail: { data: null, error: { code: 'over_email_send_rate_limit', message: 'rate limit' } } } });
    await page.goto('pages/forgotpassword.html');
    await page.locator('#forgotPasswordForm [name="email"]').fill('jane@example.test');
    await page.locator('#forgotPasswordForm button[type="submit"]').click();
    await expect(status(page)).toContainText('Too many email requests');
  });

  test('reset page updates the password and returns to login', async ({ page, sb }) => {
    await page.goto('pages/resetpassword.html');
    await page.locator('#newPassword').fill('newpassword123');
    await page.locator('#confirmNewPassword').fill('newpassword123');
    await page.locator('#resetPasswordForm button[type="submit"]').click();
    await page.waitForURL('**/pages/login.html');
    expect(sb.named('updateUser')[0].input).toEqual({ password: 'newpassword123' });
  });

  test('reset page does not call the API when passwords differ', async ({ page, sb }) => {
    await page.goto('pages/resetpassword.html');
    await page.locator('#newPassword').fill('newpassword123');
    await page.locator('#confirmNewPassword').fill('different12345');
    await page.locator('#resetPasswordForm button[type="submit"]').click();
    await page.waitForTimeout(300);
    expect(sb.named('updateUser')).toHaveLength(0);
  });

  // KNOWN BUG found by this suite: resetpassword.html has no #toast / #authStatus element, so showToast()
  // exits silently and the user never sees "Passwords don't match." or an update error.
  // test.fail() keeps the run green now and turns red once the page gets a message element (then delete test.fail).
  test('reset page tells the user when passwords differ', async ({ page }) => {
    test.fail(true, 'Known bug: resetpassword.html has no #toast element, so mismatch/error/success messages are invisible.');
    await page.goto('pages/resetpassword.html');
    await page.locator('#newPassword').fill('newpassword123');
    await page.locator('#confirmNewPassword').fill('different12345');
    await page.locator('#resetPasswordForm button[type="submit"]').click();
    await expect(page.getByText("Passwords don't match.")).toBeVisible({ timeout: 2000 });
  });
});
