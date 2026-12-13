import { expect, test } from '@playwright/test';

test('welcome screen loads core entry points', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'CanopyTag' })).toBeVisible();
  await expect(page.getByRole('button', { name: /connect to repo/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /try the demo/i })).toBeVisible();
});

test('frontend dev server proxies the backend config API', async ({ request }) => {
  await expect
    .poll(
      async () => {
        const response = await request.get('/api/config');
        return response.ok();
      },
      { timeout: 10_000 },
    )
    .toBe(true);

  const response = await request.get('/api/config');
  const config = await response.json();
  expect(config.repoName).toBeTruthy();
});

test('Projects is a first-level route with a direct execution-graph handoff', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /connect to repo/i }).click();
  await page.getByPlaceholder('/path/to/your/repo').fill(process.cwd());
  await page.getByRole('button', { name: 'Connect', exact: true }).click();

  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Project context and accountability control plane' })).toBeVisible();
  await expect(page.getByText('All recorded tasks complete · awaiting next decision.')).toBeVisible();

  await page.getByRole('button', { name: 'View execution graph' }).click();
  await expect(page.getByLabel('Project packet')).toHaveValue(/PRJ-001/);

  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByPlaceholder('Filter files...')).toBeVisible();
});

test('Explorer follows a tagged responsibility through authored links across folders', async ({ page }) => {
  const spec = 'docs/review.md';
  const policy = 'rules/review.ts';
  const implementation = 'src/review.ts';
  const missing = 'src/removed.ts';
  const baseFile = { extension: '', todos: [], comments: [], openTodoCount: 0, projects: [] };
  const files = [
    { ...baseFile, path: spec, featureId: 'docs', tags: ['review'], relatedFiles: [] },
    { ...baseFile, path: policy, featureId: 'rules', tags: ['review'], relatedFiles: [] },
    { ...baseFile, path: implementation, featureId: 'runtime', tags: [], relatedFiles: [
      { path: spec, relation: 'implements' },
      { path: missing },
    ] },
  ];
  const tree = files.map(file => {
    const [folder, name] = file.path.split('/');
    return {
      id: folder, name: folder, path: folder, isFolder: true,
      children: [{ id: file.path, name, path: file.path, isFolder: false }],
    };
  });
  const responses: Record<string, unknown> = {
    '/api/config/repo': { repoRoot: '/responsibility-fixture', repoName: 'Responsibility fixture', isDemo: false },
    '/api/tree': tree,
    '/api/index': files,
    '/api/tags': ['review'],
    '/api/features': {
      docs: { name: 'Documentation' }, rules: { name: 'Rules' }, runtime: { name: 'Runtime' },
    },
    '/api/projects': [],
    '/api/agent-notes': [],
    '/api/profile': { version: 1, currentAuthor: { role: 'human', name: 'Reviewer' } },
    '/api/analytics': null,
    '/api/settings': {},
  };
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/file') {
      const file = files.find(record => record.path === url.searchParams.get('path'));
      await route.fulfill(file ? { json: file } : { status: 404 });
      return;
    }
    await route.fulfill(url.pathname in responses ? { json: responses[url.pathname] } : { status: 404 });
  });

  await page.goto('/');
  await page.getByRole('button', { name: /connect to repo/i }).click();
  await page.getByPlaceholder('/path/to/your/repo').fill('/responsibility-fixture');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Responsibilities', exact: true }).click();

  const fileTree = page.getByRole('region', { name: 'File tree' });
  const responsibilities = page.getByRole('navigation', { name: 'Responsibility tree' });
  await expect(fileTree).toBeVisible();
  await expect(responsibilities).toBeVisible();
  const tag = responsibilities.getByRole('button', { name: /^review\b/ });
  await tag.click();
  await expect(responsibilities.getByRole('button', { name: spec, exact: true })).toBeVisible();
  await expect(responsibilities.getByRole('button', { name: policy, exact: true })).toBeVisible();
  await expect(responsibilities.getByRole('button', { name: implementation, exact: true })).toHaveCount(0);

  const specLinks = responsibilities.getByRole('button', { name: `Relationships for ${spec}`, exact: true });
  await specLinks.click();
  await expect(responsibilities.getByText(/Implemented by/)).toBeVisible();
  const implementationFile = responsibilities.getByRole('button', { name: implementation, exact: true });
  await implementationFile.click();
  await expect(implementationFile).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('main').getByText(implementation, { exact: true })).toBeVisible();
  await expect(fileTree.getByText('review.ts', { exact: true })).toBeVisible();

  await responsibilities.getByRole('button', { name: `Relationships for ${implementation}`, exact: true }).click();
  await expect(responsibilities.getByText(missing, { exact: true })).toBeVisible();
  await expect(responsibilities.getByText('Unavailable in Files')).toBeVisible();
  await expect(responsibilities.getByRole('button', { name: spec, exact: true })).toHaveCount(2);
  await expect(specLinks).toHaveCount(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '← Explorer' }).click();
  await expect(responsibilities).toBeVisible();
  await expect(fileTree).toBeHidden();
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await expect(fileTree).toBeVisible();
  await page.getByRole('button', { name: 'Responsibilities', exact: true }).click();
  await expect(responsibilities.getByText('Unavailable in Files')).toBeVisible();
  expect(errors).toEqual([]);
});
