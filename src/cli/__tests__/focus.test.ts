import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Canopy } from '../../shared/types.js';
import { readCanopy } from '../../backend/lib/canopy.js';
import { buildFocus, formatFocus, MAX_FOCUS_PATHS } from '../focus.js';
import { searchCatalogue } from '../../shared/catalogue-search.js';

const canopy: Canopy = {
  version: 1, repoRoot: '', features: {},
  files: {
    'outside.md': { title: 'Water storage architecture' },
    'archive.md': {
      summary: 'Earlier reservoir design', status: 'superseded',
      lifecycleMarks: [{
        id: 'LM-001', type: 'superseded', reason: 'A replacement exists. '.repeat(15),
        createdAt: '2026-01-01T00:00:00Z', createdBy: { role: 'human', name: 'reviewer' },
        supersededBy: ['outside.md'],
      }],
    },
    'src/store.ts': { summary: 'Stores water samples and validates measurements.' },
  },
};

describe('focus', () => {
  it('keeps the documented test in the first page before and after a source search', () => {
    const map = readCanopy(path.resolve('canopytag/canopy.json'));
    const question = 'Which test checks the query command?';
    const target = 'src/cli/__tests__/query.test.ts';
    expect(buildFocus(map, question).results.map(r => r.path)).toContain(target);
    const paths = ['src/cli/query.ts', 'src/mcp/tools/reads.ts', 'src/cli/__tests__/projects.test.ts', target];
    const page = buildFocus(map, question, { paths });
    expect(page.results[0].path).toBe(target);
    expect(page.results.every(row => paths.includes(row.path))).toBe(true);
  });

  it('distinguishes a catalogue search from an empty source selection', () => {
    const result = buildFocus(canopy, 'water');
    expect(result.scope).toBe('catalogue');
    expect(result.results.some(item => item.path === 'outside.md')).toBe(true);
    const empty = buildFocus(canopy, 'water', { paths: [] });
    expect(empty).toMatchObject({ total: 0, scope: 'supplied', nextOffset: null, results: [] });
    expect(formatFocus(empty)).toContain('No paths supplied');
    expect(formatFocus(buildFocus(canopy, 'xyzzy'))).toContain('No catalogue matches');
    const list = buildFocus(canopy, 'xyzzy', { paths: ['x.ts', 'a.ts'] });
    expect(formatFocus(list)).toContain('Showing source hits in path order');
    expect(list.results.map(row => row.path)).toEqual(['a.ts', 'x.ts']);
  });

  it('shows the scope, separates path evidence from unmatched hits and retains warnings', () => {
    const paths = ['.\\src\\store.ts', 'src/store.ts', 'src/waterTank.ts', 'archive.md', 'other.txt'];
    const first = buildFocus(canopy, 'water', { paths, limit: 3 });
    expect(first).toMatchObject({ total: 4, matched: 2, unannotated: 2, nextOffset: 3 });
    expect(first.results.find(r => r.path === 'src/waterTank.ts')).toMatchObject({
      annotated: false, fields: ['path'], terms: expect.arrayContaining(['water']),
    });
    expect(first.results.map(r => r.path)).not.toContain('outside.md');
    const text = formatFocus(first);
    expect(text).toContain('superseded');
    expect(text).toContain('→ outside.md');
    expect(text).toContain('--offset 3');
    const last = buildFocus(canopy, 'water', { paths: paths.reverse(), offset: 3 });
    expect(last.nextOffset).toBeNull();
    expect(last.results[0].path).toBe('other.txt');
    expect(formatFocus(last)).toContain('source hit only');
  });

  it('keeps an unannotated filename in view when many rich summaries match', () => {
    const files = Object.fromEntries(['one', 'two', 'three', 'four'].map(name => [
      name + '.md', { title: 'Watershed catchment records', summary: 'Watershed catchment records' },
    ]));
    const paths = [...Object.keys(files), 'src/old/river/watershed.ts'];
    const first = buildFocus({ ...canopy, files }, 'watershed catchment records', { paths });
    expect(first.results.map(row => row.path)).toContain(paths[4]);
    expect(first.results[0].annotated).toBe(true);
  });

  it('fits the page to the captions and keeps explicit 50-file reads stable', () => {
    const paths = Array.from({ length: 60 }, (_, i) => 'samples/river_' + i + '.ts');
    const files = Object.fromEntries(paths.map(p => [p, { summary: 'A measurement. '.repeat(11) }]));
    const data = { ...canopy, files };
    const short = buildFocus(canopy, 'river', { paths });
    const first = buildFocus(data, 'river', { paths });
    expect(short.results.length).toBeGreaterThan(first.results.length);
    expect(first.results.length).toBeGreaterThan(3);
    expect(first.nextOffset).toBe(first.results.length);
    const rows = formatFocus(first).split('\n').slice(1, -1);
    expect(rows.length).toBe(first.results.length);
    expect(rows.join('\n').length).toBeLessThanOrEqual(2400);
    expect(rows[0]).toContain('A measurement.');
    const many = buildFocus(data, 'river', { paths, limit: 50 });
    const second = buildFocus(data, 'river', { paths, offset: first.nextOffset! });
    expect(many.nextOffset).toBe(50);
    expect(many.results[first.results.length]).toEqual(second.results[0]);
    const long = buildFocus(canopy, 'river', { paths: ['river'.repeat(600), 'z.ts'] });
    expect(long.nextOffset).toBe(1);
  });

  it('can page through more than the normal query cap without dropping or duplicating hits', () => {
    const paths = Array.from({ length: 117 }, (_, i) => 'creek_' + i + '.ts');
    const files = Object.fromEntries(paths.map(p => [p, {}]));
    const data = { ...canopy, files };
    expect(searchCatalogue(data, 'creek', { asOfDate: '2026-01-01', limit: 1000 })).toHaveLength(100);
    const seen: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = buildFocus(data, 'creek', { paths, limit: 20, offset });
      expect(page.matched).toBe(117);
      expect(page.results.length).toBeGreaterThan(0);
      seen.push(...page.results.map(r => r.path));
      offset = page.nextOffset;
    }
    expect(seen.sort()).toEqual(paths.sort());
    expect(buildFocus(data, 'creek', { paths, offset: 120 }).nextOffset).toBeNull();
  });

  it('rejects invalid or excessive input instead of widening or silently clipping it', () => {
    for (const p of ['../a', 'src/../b', 'C:\\temp\\a', '/tmp/a', 'src/a:1:code', 'src/a\nb', '\0']) {
      expect(() => buildFocus(canopy, 'x', { paths: [p] })).toThrow('filenames');
    }
    for (const limit of [0, -1, 1.5, 101, NaN]) expect(() => buildFocus(canopy, 'x', { limit })).toThrow();
    expect(() => buildFocus(canopy, ' ')).toThrow();
    expect(() => buildFocus(canopy, 'x', { offset: -1 })).toThrow();
    expect(() => buildFocus(canopy, 'x', { paths: Array(MAX_FOCUS_PATHS + 1).fill('a') })).toThrow();
  });

  it('accepts a real pipe through the dispatcher and tracks only displayed cards', { timeout: 30_000 }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-focus-'));
    try {
      const dir = path.join(root, 'canopytag');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'canopy.json'), JSON.stringify({
        version: 1, repo_root: '', features: {}, files: {
          'sample data.ts': { summary: 'Water measurements.', last_reviewed: '2026-01-01' },
          'z-hidden.ts': { summary: 'Another measurement.' },
        },
      }));
      const invoke = (input: string, extra: string[]) => spawnSync(process.execPath, [
        path.resolve('bin/canopytag.mjs'), 'focus', 'water confidential', '--stdin', '--json', ...extra,
      ], { cwd: root, env: { ...process.env, REPO_ROOT: root }, encoding: 'utf8', input });
      for (const [delimiter, flags] of [['\r\n', []], ['\0', ['--null']]] as const) {
        const result = invoke(['sample data.ts', 'other.ts', 'z-hidden.ts', ''].join(delimiter), [...flags, '--limit', '2']);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).not.toMatch(/fatal:/i);
        expect(JSON.parse(result.stdout)).toMatchObject({ total: 3, matched: 1, nextOffset: 2 });
      }
      const log = fs.readFileSync(path.join(dir, '.analytics.json'), 'utf8');
      expect(log).toContain('sample data.ts');
      expect(log).not.toContain('confidential');
      expect(log).not.toContain('other.ts');
      expect(log).not.toContain('z-hidden.ts');
      const invalid = invoke('src/store.ts:15:secret input\n', []);
      expect(invalid.status).not.toBe(0);
      expect(invalid.stderr).not.toContain('secret input');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
