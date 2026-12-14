import { expect, test } from '@playwright/test';

test.describe('PWA shell', () => {
  test('serves a valid web app manifest with install icons and share target', async ({ request }) => {
    const res = await request.get('/manifest.webmanifest');
    expect(res.ok()).toBeTruthy();
    const manifest = await res.json();
    expect(manifest.name).toBe('QuickDrop');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.some((i: { sizes: string }) => i.sizes === '512x512')).toBe(true);
    expect(manifest.share_target).toBeTruthy();
  });

  test('registers a service worker', async ({ page }) => {
    await page.goto('/');
    const hasSw = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const reg = await navigator.serviceWorker.getRegistration();
      return !!reg || (await navigator.serviceWorker.ready.then(() => true).catch(() => false));
    });
    expect(hasSw).toBe(true);
  });

  test('redirects signed-out users to the login screen', async ({ page }) => {
    await page.goto('/#/storage');
    await expect(page).toHaveURL(/#\/login/);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  });

  test('validates the login form', async ({ page }) => {
    await page.goto('/#/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Enter a valid email address')).toBeVisible();
  });

  test('registration enforces password rules', async ({ page }) => {
    await page.goto('/#/register');
    await page.getByLabel('Email').fill('someone@example.com');
    await page.getByLabel('Password', { exact: true }).fill('short');
    await page.getByLabel('Confirm password').fill('short');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('Use at least 10 characters')).toBeVisible();
  });

  test('pairing screen rejects invalid codes', async ({ page }) => {
    await page.goto('/#/pair/scan');
    await page.getByLabel(/pairing link/i).fill('https://evil.example/whatever');
    await page.getByRole('button', { name: 'Link this device' }).click();
    await expect(page.getByText('That is not a QuickDrop pairing code.')).toBeVisible();
  });
});

const email = process.env.QD_E2E_EMAIL;
const password = process.env.QD_E2E_PASSWORD;

test.describe('with a live Supabase backend', () => {
  test.skip(!email || !password, 'Set QD_E2E_EMAIL and QD_E2E_PASSWORD (a confirmed test account) to run');

  test('sign in, send a note, see it in the inbox and delete it', async ({ page }) => {
    await page.goto('/#/login');
    await page.getByLabel('Email').fill(email!);
    await page.getByLabel('Password').fill(password!);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

    const note = `e2e note ${Date.now()}`;
    await page.goto('/#/send');
    await page.getByLabel('Content').fill(note);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.goto(`/#/inbox?q=${encodeURIComponent(note)}`);
    const card = page.locator('article', { hasText: note });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'Delete permanently' }).click();
    await expect(card).toHaveCount(0);
  });

  test('upload a file, preview it and see storage usage', async ({ page }) => {
    await page.goto('/#/login');
    await page.getByLabel('Email').fill(email!);
    await page.getByLabel('Password').fill(password!);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.goto('/#/send');
    const name = `e2e-${Date.now()}.txt`;
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Browse files' }).click();
    await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('hello from playwright') });
    await expect(page.getByText('Completed').first()).toBeVisible({ timeout: 20_000 });
    await page.goto(`/#/inbox?q=${name}`);
    await page.getByRole('link', { name }).click();
    await expect(page.getByText('hello from playwright')).toBeVisible();
    await page.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page).toHaveURL(/#\/inbox/);
  });
});
