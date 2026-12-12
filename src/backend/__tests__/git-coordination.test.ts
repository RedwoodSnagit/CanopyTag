import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { claimWork, resolveActiveWorkPath } from '../lib/active-work';
import { listLiveComments, submitLiveComment } from '../lib/comment-inbox';
import { resolveCoordinationDir, resolveGitCommonDir } from '../lib/git-repo';

it('relocates claims and comments per real Git common directory while reading source from the selected checkout', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-coordination-'));
  const main = path.join(temp, 'main');
  const linked = path.join(temp, 'linked');
  const clone = path.join(temp, 'clone');
  const base = path.join(temp, 'storage');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' });
  try {
    git(temp, 'init', main);
    fs.writeFileSync(path.join(main, 'example.txt'), 'committed');
    git(main, 'add', 'example.txt');
    git(main, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'base');
    git(main, 'worktree', 'add', '--detach', linked, 'HEAD');
    git(temp, 'clone', main, clone);
    vi.stubEnv('CANOPYTAG_COORDINATION_DIR', base);
    expect(path.dirname(resolveCoordinationDir(main))).toBe(base);
    expect(resolveCoordinationDir(linked)).toBe(resolveCoordinationDir(main));
    expect(resolveCoordinationDir(clone)).not.toBe(resolveCoordinationDir(main));
    const claim = { paths: ['example.txt'], owner: 'one', summary: 'Review source' };
    const claimPath = resolveActiveWorkPath(main);
    expect(resolveActiveWorkPath(linked)).toBe(claimPath);
    expect(claimWork(main, claimPath, claim).claim).toBeDefined();
    expect(claimWork(linked, claimPath, { ...claim, owner: 'two' }).conflicts).toHaveLength(1);
    expect(claimWork(clone, resolveActiveWorkPath(clone), claim).claim).toBeDefined();
    expect(fs.existsSync(path.join(resolveGitCommonDir(main), 'canopytag', '.active_work.json'))).toBe(false);
    fs.writeFileSync(path.join(linked, 'example.txt'), 'linked checkout only');
    const submitted = submitLiveComment(linked, { path: 'example.txt', text: 'Review the change.', author: 'human' });
    expect(listLiveComments(linked)[0]).toMatchObject({ id: submitted.id, applicability: 'matching' });
    expect(listLiveComments(main)[0]).toMatchObject({ id: submitted.id, applicability: 'changed' });
    expect(listLiveComments(clone)).toEqual([]);
    expect(fs.existsSync(path.join(resolveGitCommonDir(main), 'canopytag-comment-inbox'))).toBe(false);
    expect(fs.existsSync(path.join(resolveCoordinationDir(main), 'canopytag-comment-inbox', submitted.id + '.json'))).toBe(true);
    vi.stubEnv('CANOPYTAG_COORDINATION_DIR', 'relative');
    expect(() => listLiveComments(main)).toThrow(/absolute/);
  } finally {
    vi.unstubAllEnvs();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}, 30_000);
