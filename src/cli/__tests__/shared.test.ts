import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  resolveCanopyPath, parseBaseFilters, collectFreshnessPaths, getFreshnessStatus, freshnessLabel,
  filterFiles, sortFiles,
} from '../shared.js';
import type { FileCanopy } from '../../shared/types.js';

it('only queues existing ratings for review, including partial ones', () => {
  const entries: [string, FileCanopy][] = [
    ['a.md', { scoresReviewed: false }],
    ['b.md', { clarity: 5, scoresReviewed: true }],
    ['c.md', { stability: 4 }],
    ['d.md', {}],
  ];
  expect(filterFiles(entries, { unreviewed: true }).map(([p]) => p)).toEqual(['c.md']);
  expect(sortFiles(entries, 'attention').map(([p]) => p)).toEqual(['a.md', 'b.md', 'c.md', 'd.md']);
  const origin = { createdAt: '2026-12-01T00:00:00Z', createdBy: 'human' as const };
  entries.push(['work.md', { todos: [{ ...origin, id: 'T-1', text: 'Verify', priority: 1, status: 'open' }] }]);
  entries.push(['check.md', { lifecycleMarks: [
    { ...origin, id: 'LM-1', type: 'review_needed', reason: 'Check the new format.' },
  ] }]);
  expect(sortFiles(entries, 'attention').slice(0, 2).map(([p]) => p)).toEqual(['check.md', 'work.md']);
});

describe('resolveCanopyPath', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses canopytag/ even when another similarly named directory exists', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-'));
    fs.mkdirSync(path.join(tmpDir, 'canopytag'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'canopytag', 'canopy.json'), '{}');
    fs.mkdirSync(path.join(tmpDir, 'other-canopytag'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'other-canopytag', 'canopy.json'), '{}');
    const result = resolveCanopyPath(tmpDir);
    expect(result).toBe(path.join(tmpDir, 'canopytag', 'canopy.json'));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('returns canopytag/ path when canopytag/ does not exist yet', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-'));
    const result = resolveCanopyPath(tmpDir);
    expect(result).toBe(path.join(tmpDir, 'canopytag', 'canopy.json'));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('defaults to canopytag/ path when neither exists', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-'));
    const result = resolveCanopyPath(tmpDir);
    expect(result).toBe(path.join(tmpDir, 'canopytag', 'canopy.json'));
    fs.rmSync(tmpDir, { recursive: true });
  });
});

describe('parseBaseFilters', () => {
  it('throws on invalid --kind instead of calling process.exit', () => {
    expect(() => parseBaseFilters({ kind: 'python' }))
      .toThrow('Invalid --kind');
  });

  it('throws on invalid date format', () => {
    expect(() => parseBaseFilters({ 'tagged-after': 'not-a-date' }))
      .toThrow('Invalid date');
  });

  it('parses valid filters without throwing', () => {
    const filters = parseBaseFilters({
      feature: 'auth',
      tag: 'security',
      kind: 'code',
      unreviewed: true,
      surprising: true,
    });
    expect(filters.feature).toBe('auth');
    expect(filters.tag).toBe('security');
    expect(filters.kind).toBe('module');
    expect(filters.unreviewed).toBe(true);
    expect(filters.surprising).toBe(true);
  });
});

describe('freshness helpers', () => {
  it('collects reviewed files plus close related files', () => {
    const paths = collectFreshnessPaths([
      ['docs/spec.md', {
        lastReviewed: '2026-04-19',
        relatedFiles: [
          { path: 'src/core.ts', closeness: 5 },
          { path: 'src/notes.ts', closeness: 3 },
        ],
      }],
      ['docs/unreviewed.md', {
        relatedFiles: [{ path: 'src/ignored.ts', closeness: 5 }],
      }],
    ]);
    expect(paths).toEqual(['docs/spec.md', 'src/core.ts']);
  });

  it('labels review drift when a close related file changed after review', () => {
    const status = getFreshnessStatus('docs/spec.md', {
      lastReviewed: '2026-04-19',
      relatedFiles: [{ path: 'src/core.ts', closeness: 5 }],
    }, new Map([
      ['docs/spec.md', '2026-04-18'],
      ['src/core.ts', '2026-04-20'],
    ]));
    expect(status).toBe('review-drift');
    expect(freshnessLabel(status)).toBe('Review Drift');
  });

  it('treats files with no review date as unknown', () => {
    const status = getFreshnessStatus('docs/spec.md', {}, new Map());
    expect(status).toBe('unknown');
    expect(freshnessLabel(status)).toBe('Unknown');
  });
});
