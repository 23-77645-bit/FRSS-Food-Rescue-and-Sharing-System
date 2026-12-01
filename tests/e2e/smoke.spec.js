const { test, expect } = require('./fixtures');

const pages = [
  ['Home', 'index.html', /Food Rescue & Sharing System/],
  ['Log in', 'pages/login.html', /Log in — FRSS/],
  ['Register', 'pages/register.html', /Register — FRSS/],
  ['Forgot password', 'pages/forgotpassword.html', /Forgot password — FRSS/],
  ['Reset password', 'pages/resetpassword.html', /Set a new password — FRSS/],
  ['Find food', 'pages/find-food.html', /Find Food — FRSS/],
  ['Donate', 'pages/donate.html', /Donate Food — FRSS/]
];

for (const [name, path, title] of pages) {
  test(`${name} page loads with no script errors`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
    page.on('console', message => {
      if (message.type() === 'error' && !/Failed to load resource/i.test(message.text())) errors.push(`console: ${message.text()}`);
    });

    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(title);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('meta[name="viewport"]')).toHaveCount(1);
    await page.waitForLoadState('load');
    expect(errors, errors.join('\n')).toEqual([]);
  });
}

test('every <img> on the home page has an alt attribute', async ({ page }) => {
  await page.goto('index.html');
  const missing = await page.locator('img:not([alt])').count();
  expect(missing).toBe(0);
});

test('protected dashboard sends signed-out visitors to the login page', async ({ page }) => {
  await page.goto('pages/dashboard.html');
  await page.waitForURL('**/pages/login.html');
  await expect(page.locator('#loginForm')).toBeVisible();
});
