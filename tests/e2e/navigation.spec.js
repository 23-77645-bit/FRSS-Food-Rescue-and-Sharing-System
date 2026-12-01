const { test, expect, openNavIfCollapsed } = require('./fixtures');

test.describe('site navigation', () => {
  test('home header exposes the expected links', async ({ page }) => {
    await page.goto('index.html');
    await openNavIfCollapsed(page);
    const nav = page.locator('#mainNav');
    await expect(nav.locator('a[href="index.html"]')).toHaveText('Home');
    await expect(nav.locator('a[href="pages/dashboard.html"]')).toHaveText('Dashboard');
    await expect(nav.locator('a[href="pages/find-food.html"]')).toHaveText('Find Food');
    await expect(nav.locator('a[href="pages/donate.html"]')).toHaveText('Donate Food');
    await expect(nav.locator('a[href="pages/login.html"]')).toHaveText('Log in');
  });

  test('Find Food link opens the find-food page', async ({ page }) => {
    await page.goto('index.html');
    await openNavIfCollapsed(page);
    await page.locator('#mainNav a[href="pages/find-food.html"]').click();
    await page.waitForURL('**/pages/find-food.html');
    await expect(page.locator('#foodSearch')).toBeVisible();
  });

  test('Donate Food link opens the donation form', async ({ page }) => {
    await page.goto('index.html');
    await openNavIfCollapsed(page);
    await page.locator('#mainNav a[href="pages/donate.html"]').click();
    await page.waitForURL('**/pages/donate.html');
    await expect(page.locator('#donationForm')).toBeVisible();
  });

  test('Log in link opens the login form', async ({ page }) => {
    await page.goto('index.html');
    await openNavIfCollapsed(page);
    await page.locator('#mainNav a[href="pages/login.html"]').click();
    await page.waitForURL('**/pages/login.html');
    await expect(page.locator('#loginForm')).toBeVisible();
  });

  test('hamburger menu opens and closes (mobile only)', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'The hamburger button is only shown on small screens.');
    await page.goto('index.html');
    const button = page.locator('#mobileMenuBtn');
    const nav = page.locator('#mainNav');
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(nav).toHaveClass(/open/);
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).not.toHaveClass(/open/);
  });

  test('dark-mode toggle switches theme and remembers the choice', async ({ page }) => {
    await page.goto('pages/login.html');
    const fab = page.locator('#themeFab');
    await expect(page.locator('body')).not.toHaveClass(/dark/);
    await fab.click();
    await expect(page.locator('body')).toHaveClass(/dark/);
    expect(await page.evaluate(() => localStorage.getItem('frss-theme'))).toBe('dark');
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/dark/);
    await page.locator('#themeFab').click();
    await expect(page.locator('body')).not.toHaveClass(/dark/);
    expect(await page.evaluate(() => localStorage.getItem('frss-theme'))).toBe('light');
  });
});

test.describe('page content', () => {
  test('home hero and calls to action are visible', async ({ page }) => {
    await page.goto('index.html');
    await expect(page.locator('h1')).toContainText('Good food');
    await expect(page.locator('.hero-actions a', { hasText: 'Find Food' })).toBeVisible();
    await expect(page.locator('.hero-actions a', { hasText: 'Donate Food' })).toBeVisible();
    await expect(page.locator('#homeLocationBtn')).toBeVisible();
  });

  test('find-food page has search, category filter and location button', async ({ page }) => {
    await page.goto('pages/find-food.html');
    await expect(page.locator('#foodSearch')).toBeVisible();
    await expect(page.locator('#categoryFilter')).toBeVisible();
    await expect(page.locator('#findLocationBtn')).toBeVisible();
    await page.locator('#foodSearch').fill('rice');
    await expect(page.locator('#foodSearch')).toHaveValue('rice');
  });

  test('donation form exposes its core fields', async ({ page }) => {
    await page.goto('pages/donate.html');
    await expect(page.locator('#donationForm')).toBeVisible();
    for (const id of ['foodName', 'category', 'quantity', 'unit', 'foodSafetyConfirmed']) {
      await expect(page.locator(`#${id}`)).toHaveCount(1);
    }
  });
});
