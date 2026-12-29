import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Connecting can write a profile and archive completed tasks. Exercise that
// behavior on a disposable map with only the paths this walkthrough opens.
function exampleCheckout() {
  const root = test.info().outputPath('example');
  mkdirSync(join(root, 'canopytag'), { recursive: true });
  const map = JSON.parse(readFileSync('canopytag/canopy.json', 'utf8'));
  const created = { created_by: { role: 'human', name: 'Example reviewer' }, created_at: '2026-04-01T00:00:00Z' };
  map.projects = {
    'PRJ-001': {
      ...created, id: 'PRJ-001', name: 'Trace a file annotation', status: 'active',
      files: ['src/backend/routes/file.ts', 'src/backend/lib/canopy.ts'],
      todos: [{
        ...created, id: 'RT-001', text: 'Check the storage link', priority: 2,
        status: 'done', completed_at: '2026-04-02T00:00:00Z',
      }],
    },
  };
  writeFileSync(join(root, 'canopytag/canopy.json'), JSON.stringify(map));
  for (const file of ['src/backend/routes/file.ts', 'src/backend/lib/canopy.ts']) {
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, '');
  }
  return root;
}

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
  // Vite serves source modules in this suite. Keep the table library off the
  // welcome and Explorer paths, then reuse one module for Projects and Table.
  let tableRequests = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/components/TableView.tsx')) tableRequests++;
  });
  await page.goto('/');
  await page.getByRole('button', { name: /connect to repo/i }).click();
  await page.getByPlaceholder('/path/to/your/repo').fill(exampleCheckout());
  await page.getByRole('button', { name: 'Connect', exact: true }).click();

  const projects = page.getByRole('button', { name: 'Projects', exact: true });
  await expect(projects).toBeVisible();
  expect(tableRequests).toBe(0);
  await projects.click();
  await expect(page.getByRole('heading', { name: 'Trace a file annotation' })).toBeVisible();
  await expect(page.getByText('All recorded tasks complete · awaiting next decision.')).toBeVisible();

  await page.getByRole('button', { name: 'View execution graph' }).click();
  await expect(page.getByLabel('Project packet')).toHaveValue(/PRJ-001/);

  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByPlaceholder('Filter files...')).toBeVisible();
  expect(tableRequests).toBe(1);
});

test('the public trust example links the file route to annotation storage', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /connect to repo/i }).click();
  await page.getByPlaceholder('/path/to/your/repo').fill(exampleCheckout());
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Responsibilities', exact: true }).click();

  const tree = page.getByRole('navigation', { name: 'Responsibility tree' });
  await tree.getByRole('button', { name: /^trust\s+\d+$/ }).click();
  const route = tree.getByRole('button', { name: 'Relationships for src/backend/routes/file.ts', exact: true });
  await route.click();
  const storage = 'src/backend/lib/canopy.ts';
  // The same target can also have a different authored relationship.
  const link = tree.getByText(/^Fed by\b/).locator('..');
  await link.getByRole('button', { name: storage, exact: true }).click();
  await expect(page.getByRole('main').getByText(storage, { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'File tree' }).getByText('canopy.ts', { exact: true })).toBeVisible();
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

test('Activity separates changed edits from matching ones without recording a decision', async ({ page }) => {
  const base = {
    file: 'src/main.py', kind: 'annotate', status: 'pending', applied: true, canReject: true,
    author: { role: 'agent', name: 'Example model' }, createdAt: '2026-10-05T12:00:00Z',
    undo: { type: 'annotate', before: { summary: 'Old value' }, after: { summary: 'Saved value' } },
  };
  let writes = 0;
  await page.route('**/api/activity**', async route => {
    if (route.request().method() !== 'GET') writes++;
    await route.fulfill({ json: [
      { ...base, id: 'AM-101', comparison: { state: 'changed', reason: 'Summary changed afterward.' } },
      { ...base, id: 'AM-102', comparison: { state: 'matches' } },
    ] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /try the demo/i }).click();
  await page.getByRole('button', { name: 'Explore the demo' }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: /^Activity/ }).click();
  await page.getByLabel('Map check', { exact: true }).selectOption('Changed since');
  const changed = page.getByRole('row').filter({ hasText: 'AM-101' });
  await expect(changed).toContainText('Example model');
  await expect(changed.getByRole('button', { name: 'Reject' })).toBeDisabled();
  await expect(page.getByText('AM-102')).toHaveCount(0);
  await changed.getByRole('button', { name: 'View details' }).click();
  await expect(page.getByText(/Summary changed afterward/)).toBeVisible();
  await expect(page.getByText(/Old value/)).toBeVisible();
  await expect(page.getByText(/Saved value/)).toBeVisible();
  await page.getByLabel('Map check', { exact: true }).selectOption('');
  await page.getByLabel('Filter activity').fill('AM-102');
  await expect(page.getByText('AM-101')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reject' })).toBeEnabled();
  expect(writes).toBe(0);
});
