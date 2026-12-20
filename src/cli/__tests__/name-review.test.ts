import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatReview, reviewNames } from '../name-review';

describe('organization review', () => {
  let root: string;
  const at = (f: string) => path.join(root, f);
  const dir = (f: string) => fs.mkdirSync(at(f), { recursive: true });
  const put = (f: string, value = '') => {
    dir(path.dirname(f));
    fs.writeFileSync(at(f), value);
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const cli = (...args: string[]) => spawnSync(process.execPath,
    [path.resolve('bin/canopytag.mjs'), 'names', '--repo', root, ...args], { cwd: root, encoding: 'utf8' });
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-names-')); });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('distinguishes equal trees, equal bytes, same names and partial overlaps', () => {
    git('init', '-q');
    for (const folder of ['current/cards', 'archive/frozen', 'other-area/cards']) {
      put(folder + '/one.txt', 'constant');
      put(folder + '/two.txt', folder === 'other-area/cards' ? 'different' : 'same');
    }
    put('first/empty'); put('last/empty');
    git('add', '.');
    put('archive/frozen/two.txt', 'working change');
    put('untracked/one.txt', 'constant');
    const before = git('status', '--porcelain');
    const report = reviewNames(root, { kind: 'directory' });
    expect(report.findings.map(f => [f.action, f.paths])).toEqual([
      ['compare copies', ['archive/frozen', 'current/cards']],
      ['link', ['current/cards', 'other-area/cards']],
    ]);
    expect(reviewNames(root, { explain: 'archive/frozen' }).findings[0].paths).toEqual(['archive/frozen', 'current/cards']);
    const files = reviewNames(root, { kind: 'file', action: 'compare copies' });
    expect(files.findings.map(f => f.totalPaths).sort()).toEqual([2, 3]);
    expect(reviewNames(root, { scope: 'current' }).counts).toEqual({ directory: 2, file: 2 });
    expect(git('status', '--porcelain')).toBe(before);
  });

  it('shows the outermost duplicate once and lets a reviewer drill in', () => {
    git('init', '-q');
    for (const folder of ['stable', 'archive']) {
      put(folder + '/guide/one.md', 'first');
      put(folder + '/guide/two.md', 'second');
    }
    git('add', '.');
    const copies = reviewNames(root, { action: 'compare copies' });
    expect(copies.findings.map(f => f.paths)).toEqual([['archive', 'stable']]);
    const detail = reviewNames(root, { explain: 'archive/guide' });
    expect(detail.findings[0].paths).toEqual(['archive/guide', 'stable/guide']);
  });

  it('keeps dissimilar labels and opaque codes distinct from version and date conventions', () => {
    for (const key of ['dv1212', 'xy3', '2026-12-16', 'v2', 'docs', '山', 'rider-card']) dir('area/' + key);
    const report = reviewNames(root, { local: ['area'] });
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].paths).toEqual(['area/dv1212', 'area/xy3']);
    expect(reviewNames(root, { local: ['area'], explain: 'area/rider-card' }).total).toBe(0);
    expect(() => reviewNames(root, { local: ['area'], explain: 'area/missing' })).toThrow('not found');
  });

  it('does not mistake a folder label for checkout evidence or recursively search a private tree', () => {
    put('.a/current/.git', 'gitdir: secret');
    put('.a/notes/secret.md', 'private');
    dir('.b/demo/.git');
    dir('My-Worktrees/logs');
    const options = { local: ['.a', 'My-Worktrees', '.b', '.a'] };
    const report = reviewNames(root, options);
    expect(report.findings.filter(f => f.priority === 'high').map(f => f.action))
      .toEqual(['combine lookup', 'split', 'verify name']);
    expect(JSON.stringify(report)).not.toMatch(/secret|private\.md/);
    expect(reviewNames(root, { ...options, action: 'split' }).total).toBe(1);
    expect(reviewNames(root, { local: [...options.local].reverse() })).toEqual(report);
    const page = reviewNames(root, { ...options, limit: 2 });
    expect(page.nextOffset).toBe(2);
    expect(reviewNames(root, { ...options, offset: 2 }).findings).toEqual(report.findings.slice(2));
    expect(formatReview(page)).toContain('Continue with --offset 2');
  });

  it('limits examples but can still explain a missing guide beyond the first page', () => {
    for (let i = 0; i < 12; i++) {
      dir('cases/study-' + i);
      if (i < 7) put('cases/study-' + i + '/README.md');
    }
    const r = reviewNames(root, { local: ['cases'], explain: 'cases/study-9' });
    expect(r.findings[0]).toMatchObject({ action: 'link', totalPaths: 6 });
    expect(r.findings[0].paths).toHaveLength(4);
    expect(r.findings[0].paths[0]).toBe('cases/study-9');
  });

  it('rejects unsafe, ambiguous or invalid selections and never follows links', () => {
    dir('candidate/inside');
    dir('separate/hidden');
    fs.symlinkSync(at('separate'), at('candidate/alias'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(reviewNames(root, { local: ['candidate'] }).scope).toMatchObject([{ links: 1, directories: 1 }]);
    for (const s of ['candidate/alias', 'candidate/alias/hidden', '../outside', '/absolute', 'C:\\a', '.git', 'missing'])
      expect(() => reviewNames(root, { local: [s] })).toThrow();
    for (const invalid of [{ kind: 'all' }, { limit: 101 }, { offset: -1 }, { action: 'discard' }, { scope: 'x' }])
      expect(() => reviewNames(root, { local: ['candidate'], ...invalid })).toThrow();
  });

  it('requires explicit local opt-in, works outside Git and produces no metadata', { timeout: 30000 }, () => {
    put('checkouts/logs/test.txt', 'secret');
    put('checkouts/README.md');
    const text = formatReview(reviewNames(root, { local: ['checkouts'] }));
    expect(text).toMatch(/^1 review candidate ·/);
    expect(text).toContain('0 Git markers, 1 other folder, 0 links, 1 file');
    const before = fs.readdirSync(root, { recursive: true });
    const implicit = cli('--local', 'checkouts');
    expect(implicit.status).toBe(1);
    expect(implicit.stderr).toContain('--review');
    const scan = cli('--review', '--local', 'checkouts', '--json');
    expect(scan.status, scan.stderr).toBe(0);
    expect(JSON.parse(scan.stdout).findings[0].action).toBe('verify name');
    expect(scan.stdout).not.toContain('secret');
    expect(fs.readdirSync(root, { recursive: true })).toEqual(before);
  });
});
