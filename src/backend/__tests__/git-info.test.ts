import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { getLastModified, getLastModifiedBatch } from '../lib/git-info.js';

it('keeps individual author dates across merges, nested paths and missing history', () => {
  const root = mkdtempSync(join(tmpdir(), 'canopy-git-dates-'));
  const dir = join(root, 'docs');
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    ...args,
  ], { cwd: root, stdio: 'pipe' });
  const save = (day: number, file: string) => {
    writeFileSync(join(dir, file), String(day));
    git('add', '--', 'docs');
    git('commit', '--date', `2026-01-0${day}T01:00:00Z`, '-m', file);
  };
  try {
    mkdirSync(dir);
    git('init', '-b', 'trunk');
    save(1, 'old file.md');
    save(2, 'side.md');
    git('checkout', '-b', 'topic');
    save(3, 'side.md');
    git('checkout', 'trunk');
    save(4, 'café.md');
    git('merge', '--no-ff', '--no-edit', 'topic');
    save(5, 'new.md');

    const paths = ['new.md', 'old file.md', 'side.md', 'café.md', 'missing.md', 'new.md'];
    const dates = getLastModifiedBatch(dir, paths);
    expect([...dates.keys()]).toEqual(paths.slice(0, 4));
    expect(dates.get('side.md')).toMatch(/^2026-01-03/);
    for (const file of paths) expect(dates.get(file)).toBe(getLastModified(dir, file));
    expect(getLastModifiedBatch(dir, [])).toEqual(new Map());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
