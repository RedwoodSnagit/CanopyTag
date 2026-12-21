import { expect, test } from '@playwright/test';

test('the sample opens a proposal and its governing source on a small screen', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const external = new Set<string>();
  const origin = new URL(baseURL!).origin;
  await page.route(/^https?:/, route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    external.add(url.origin);
    return route.abort();
  });

  await page.goto('/');
  await page.getByRole('button', { name: /Connect to Repo/ }).click();
  await expect(page.getByRole('textbox', { name: 'Local repository path' })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeInViewport({ ratio: 1 });

  await page.getByRole('button', { name: /Try the Demo/ }).click();
  const dialog = page.getByRole('dialog', { name: /confidence score/ });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('button', { name: /^Draft/ }).click();
  const authority = page.getByRole('combobox', { name: 'Source authority' });
  await expect(page.getByRole('heading', { name: 'docs/api-guide.md' })).toBeVisible();
  await expect(authority).toHaveValue('idea');

  const guide = page.getByRole('button', { name: 'Open demo guide' });
  await guide.click();
  await dialog.getByRole('button', { name: /^Standard/ }).click();
  await expect(page.getByRole('heading', { name: 'docs/architecture.md' })).toBeVisible();
  await expect(authority).toHaveValue('standard');
  await guide.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect([...external]).toEqual([]);
});

test('a failed demo load can be retried and the next connection starts clean', async ({ page }) => {
  await page.route('**/api/tree', route => route.fulfill({
    status: 503,
    json: { error: 'Sample tree unavailable' },
  }), { times: 1 });

  await page.goto('/');
  const demo = page.getByRole('button', { name: /Try the Demo/ });
  await demo.click();
  await expect(page.getByRole('alert')).toHaveText('Sample tree unavailable');
  await expect(demo).toBeEnabled();
  await demo.click();
  await page.getByRole('button', { name: 'Explore the demo' }).click();
  const search = page.getByRole('textbox', { name: 'Search files' });
  await search.fill('sample-search');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: 'Switch repository' }).click();
  await demo.click();
  await page.getByRole('button', { name: 'Explore the demo' }).click();
  await expect(search).toHaveValue('');
});
