import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Canopy, FileCanopy } from '../../shared/types';
import { readCanopy, writeCanopy } from '../lib/canopy';
import { fileRoutes } from '../routes/file';

const temporaryRoot = path.resolve(os.tmpdir());
let workspace: string;
const openApps: FastifyInstance[] = [];
const reviewer = { role: 'human' as const, name: 'Current Reviewer' };

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(temporaryRoot, 'canopytag-file-review-'));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-12T12:00:00Z'));
});

afterEach(async () => {
  await Promise.all(openApps.splice(0).map(app => app.close()));
  vi.useRealTimers();
  // Remove only the temporary directory created for this test.
  expect(path.dirname(path.resolve(workspace))).toBe(temporaryRoot);
  expect(path.basename(workspace)).toMatch(/^canopytag-file-review-/);
  fs.rmSync(workspace, { recursive: true, force: true });
});

async function createApp(files: Record<string, FileCanopy> = {}) {
  const app = Fastify({ logger: false });
  const canopyPath = path.join(workspace, 'canopy.json');
  const canopy: Canopy = { version: 1, repoRoot: '', lastModifiedAt: '', files, features: {} };
  writeCanopy(canopyPath, canopy);
  app.decorate('serverState', {
    repoRoot: workspace,
    demoRoot: path.join(workspace, 'demo'),
    canopyPath,
    canopy,
    repoIndex: new Map(),
    tags: [],
    settings: { archiveRetention: 'off' as const },
    settingsPath: path.join(workspace, 'settings.json'),
    profile: { version: 1, currentAuthor: reviewer },
    profilePath: path.join(workspace, 'profile.local.json'),
    archivePath: path.join(workspace, 'canopy_archive.json'),
    analyticsPath: path.join(workspace, '.analytics.json'),
  });
  await app.register(fileRoutes);
  openApps.push(app);
  return { app, canopyPath, canopy };
}

describe('explicit annotation review', () => {
  it('preserves review evidence when metadata or score approval changes', async () => {
    const priorReviewer = { role: 'agent' as const, name: 'Previous Reviewer' };
    const { app, canopyPath } = await createApp({
      'src/module.ts': {
        summary: 'Previous summary.',
        lastReviewed: '2026-08-01',
        lastReviewedBy: priorReviewer,
        scoresReviewed: false,
      },
    });
    const response = await app.inject({
      method: 'POST', url: '/api/file/meta',
      payload: { path: 'src/module.ts', title: 'New title', tags: ['reference'], scoresReviewed: true },
    });
    expect(response.statusCode).toBe(200);
    expect(readCanopy(canopyPath).files['src/module.ts']).toMatchObject({
      title: 'New title', tags: ['reference'], scoresReviewed: true,
      lastReviewed: '2026-08-01', lastReviewedBy: priorReviewer,
    });
  });

  it('leaves a new annotation unreviewed after an ordinary save', async () => {
    const { app, canopyPath } = await createApp();
    const response = await app.inject({
      method: 'POST', url: '/api/file/meta',
      payload: { path: 'src/new.ts', summary: 'New classification.' },
    });
    expect(response.statusCode).toBe(200);
    const saved = readCanopy(canopyPath).files['src/new.ts'];
    expect(saved.summary).toBe('New classification.');
    expect(saved.lastReviewed).toBeUndefined();
    expect(saved.lastReviewedBy).toBeUndefined();
  });

  it('records explicit annotation review without approving scores or changing authority', async () => {
    const { app, canopyPath } = await createApp({
      'src/module.ts': { summary: 'Experimental candidate.', authorityLevel: 'idea', scoresReviewed: false },
    });
    const response = await app.inject({
      method: 'POST', url: '/api/file/meta',
      payload: { path: 'src/module.ts', reviewAnnotations: true },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ lastReviewed: '2026-10-12', lastReviewedBy: reviewer });
    const saved = readCanopy(canopyPath).files['src/module.ts'];
    expect(saved).toMatchObject({
      lastReviewed: '2026-10-12', lastReviewedBy: reviewer,
      authorityLevel: 'idea', scoresReviewed: false,
    });
    expect(saved).not.toHaveProperty('reviewAnnotations');
  });

  it('does not advance review evidence when the explicit flag is false', async () => {
    const { app, canopyPath } = await createApp({
      'src/module.ts': { summary: 'Prior annotation.', lastReviewed: '2026-08-01' },
    });
    const response = await app.inject({
      method: 'POST', url: '/api/file/meta',
      payload: { path: 'src/module.ts', reviewAnnotations: false, tags: ['updated'] },
    });
    expect(response.statusCode).toBe(200);
    expect(readCanopy(canopyPath).files['src/module.ts'].lastReviewed).toBe('2026-08-01');
  });

  it('rejects an invalid review flag before changing metadata', async () => {
    const { app, canopyPath } = await createApp({
      'src/module.ts': { summary: 'Original annotation.' },
    });
    const before = fs.readFileSync(canopyPath, 'utf8');
    const response = await app.inject({
      method: 'POST', url: '/api/file/meta',
      payload: { path: 'src/module.ts', reviewAnnotations: 'yes', summary: 'Should not save.' },
    });
    expect(response.statusCode).toBe(400);
    expect(fs.readFileSync(canopyPath, 'utf8')).toBe(before);
  });

  it('rejects a review-only request for an unannotated file without creating a card', async () => {
    const { app, canopyPath, canopy } = await createApp();
    const response = await app.inject({
      method: 'POST', url: '/api/file/meta',
      payload: { path: 'src/new.ts', reviewAnnotations: true },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe('Add annotations before marking them reviewed');
    expect(canopy.files['src/new.ts']).toBeUndefined();
    expect(readCanopy(canopyPath).files['src/new.ts']).toBeUndefined();
  });
});
