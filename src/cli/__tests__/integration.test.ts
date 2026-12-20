import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inspectIntegration, integrationProgress } from '../../backend/lib/integration';
import { claimWork, resolveActiveWorkPath } from '../../backend/lib/active-work';

describe('integration inspection', () => {
  let dir: string;
  let root: string;
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  function commit(summary: string, files: Record<string, string>) {
    for (const [file, body] of Object.entries(files)) fs.writeFileSync(path.join(root, file), body);
    git('add', '-A');
    git('commit', '-m', summary);
  }

  beforeEach(() => {
    vi.stubEnv('CANOPYTAG_COORDINATION_DIR', undefined);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-integration-'));
    root = path.join(dir, 'selected repo');
    fs.mkdirSync(path.join(root, 'canopytag'), { recursive: true });
    git('init', '-b', 'target');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.com');
    git('config', 'commit.gpgSign', 'false');
    commit('base', { 'a.txt': 'base', 'canopytag/canopy.json': '{"version":1,"files":{}}' });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('distinguishes a verified target commit from later work and incomplete checks', () => {
    const entry = { head: 'tip', ahead: 0, behind: 2, sameTree: false };
    expect(integrationProgress(entry)).toBe('In target history');
    expect(integrationProgress({ ...entry, dirty: ['work'] })).toBe('Local edits');
    expect(integrationProgress({ ...entry, ahead: 1 })).toBe('Outside target history');
    expect(integrationProgress({ ...entry, unavailable: 'missing' })).toBe('Unavailable');
    expect(integrationProgress({})).toBe('Unavailable');
  });

  it('keeps ancestry, equal content, uncommitted work and claims separate', () => {
    git('switch', '-c', 'extra');
    git('commit', '--allow-empty', '-m', 'different history');
    git('switch', 'target');
    const other = path.join(dir, 'other checkout');
    git('worktree', 'add', '--detach', other);
    git('worktree', 'lock', other);
    fs.writeFileSync(path.join(other, 'new file'), 'precious');
    fs.writeFileSync(path.join(root, 'new file'), 'independent edit');
    git('config', 'canopytag.sharedWork', 'true');
    claimWork(root, resolveActiveWorkPath(root), {
      paths: ['a.txt'], owner: 'tester', summary: 'Check claim',
    });
    const report = inspectIntegration(root, 'target');
    expect(report.claimScope).toBe('shared');
    expect(report.concurrent).toEqual([{ file: 'new file', worktrees: expect.any(Array) }]);
    expect(report.concurrent[0].worktrees).toHaveLength(2);
    expect(report.claims[0]).toMatchObject({ owner: 'tester', branch: 'target' });
    expect(report.entries.find(e => e.branch === 'extra')).toMatchObject({ ahead: 1, behind: 0, sameTree: true, progress: 'Same files, different history' });
    expect(report.entries.find(e => e.branch === 'extra')?.worktree).toBeUndefined();
    expect(report.entries.find(e => !e.branch)).toMatchObject({ locked: true, dirty: ['new file'] });
    expect(report.preview).toBeUndefined();
  }, 30_000);

  it('distinguishes text conflicts from compatible records and keeps the index, refs and local edits', () => {
    const file = 'canopytag/canopy.json';
    git('branch', 'incoming');
    commit('ours', { 'a.txt': 'ours', [file]: '{"version":1,"files":{"a":{}}}' });
    git('switch', 'incoming');
    commit('theirs', { 'a.txt': 'theirs', [file]: '{"version":1,"files":{"b":{}}}', 'new file': 'incoming' });
    git('switch', 'target');
    fs.writeFileSync(path.join(root, 'new file'), 'local');
    git('add', 'new file');
    fs.writeFileSync(path.join(root, 'new file'), 'further edit');
    const snapshot = () => [git('show-ref'), git('ls-files', '-s'), git('status', '--porcelain'),
      fs.readFileSync(path.join(root, 'new file'), 'utf8')];
    const before = snapshot();
    const result = spawnSync(process.execPath, ['bin/canopytag.mjs', 'integration', '--repo', root,
      '--base', 'target', '--theirs', 'incoming', '--json'], { encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(2);
    const report = JSON.parse(result.stdout);
    expect(report.claimScope).toBe('checkout');
    expect(report.preview.git.files).toEqual(['a.txt', file]);
    expect(report.preview.metadata.conflicts).toEqual([]);
    expect(report.preview.overlap.committed).toEqual(['a.txt', file]);
    expect(report.preview.overlap.dirty[0].files).toEqual(['new file']);
    expect(snapshot()).toEqual(before);
  }, 30_000);

  it('surfaces a record collision even when Git merges separate lines', () => {
    const file = 'canopytag/canopy.json';
    const body = (a: string, b: string) => JSON.stringify({
      version: 1, files: { a: a ? { todos: [{ id: 'RT-123', text: a }] } : {},
        middle: { summary: 'unchanged' }, b: b ? { todos: [{ id: 'RT-123', text: b }] } : {} },
    }, null, 2);
    commit('setup', { [file]: body('', '') });
    git('branch', 'incoming');
    commit('ours', { [file]: body('ours', '') });
    git('switch', 'incoming');
    commit('theirs', { [file]: body('', 'theirs') });
    git('config', 'canopytag.sharedWork', 'true');
    const { claim } = claimWork(root, resolveActiveWorkPath(root), {
      paths: ['canopytag/'], owner: 'tester', summary: 'Reserve metadata',
    });
    const { preview } = inspectIntegration(root, 'target', 'incoming');
    expect(preview?.overlap.claims).toEqual([claim!.id]);
    expect(preview?.git.conflicted).toBe(false);
    expect(preview?.metadata.conflicts[0].kind).toBe('id-collision');
  }, 30_000);

  it('flags missing worktrees as unavailable and rejects invalid targets', () => {
    const other = path.join(dir, 'missing');
    git('worktree', 'add', '--detach', other);
    fs.renameSync(other, path.join(dir, 'relocated'));
    const missing = inspectIntegration(root, 'target').entries.find(e => !e.branch);
    expect(missing?.unavailable).toBeTruthy();
    expect(missing?.dirty).toBeUndefined();
    expect(() => inspectIntegration(root, '--help')).toThrow();
  }, 30_000);
});
