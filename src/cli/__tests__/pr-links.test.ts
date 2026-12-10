import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parsePullRequestLinks, planPullRequestActions } from '../../backend/lib/pr-links';
import { isPullRequestRef } from '../../backend/lib/todos';
import { doneUpdate, pullRequestTexts, unlandedCommitWarning } from '../todos';

describe('parsePullRequestLinks', () => {
  it('separates Closes: from Tracks:, and a closed ID is not also tracked', () => {
    const body = 'Summary\n\nCloses: RT-012, RT-013\nTracks: RT-012 · RT-020 · PRJ-002\n';
    expect(parsePullRequestLinks(body)).toEqual({ closes: ['RT-012', 'RT-013'], tracks: ['RT-020', 'PRJ-002'] });
  });

  it('accepts list, quote, and bold forms and random IDs', () => {
    expect(parsePullRequestLinks('- **Closes:** RT-XA0123456789ABCDEF123.\n> closes: RT-7').closes)
      .toEqual(['RT-XA0123456789ABCDEF123', 'RT-7']);
  });

  it('ignores prose, template placeholders, HTML comments, and other repositories', () => {
    expect(parsePullRequestLinks('This closes: RT-001 partly').closes).toEqual([]);
    expect(parsePullRequestLinks('Closes: <TODO-id>').closes).toEqual([]);
    expect(parsePullRequestLinks('<!--\nCloses: RT-001\n-->').closes).toEqual([]);
    expect(parsePullRequestLinks('Closes: RT-004 · OtherRepo RT-009').closes).toEqual(['RT-004']);
  });
});

describe('pull request references', () => {
  it('recognises pull and merge requests on any host, and nothing else', () => {
    for (const ref of ['#12', '12', 'owner/repo#12', 'https://github.com/o/r/pull/12', 'https://gitlab.example/g/p/-/merge_requests/3']) {
      expect(isPullRequestRef(ref)).toBe(true);
    }
    for (const ref of ['abc1234', 'tests pass', 'https://example.com/docs']) expect(isPullRequestRef(ref)).toBe(false);
  });

  it('maps a done receipt to a pull request, a commit, or a summary', () => {
    expect(doneUpdate('#12')).toEqual({ status: 'done', pr: '#12' });
    expect(doneUpdate('#12', 'Shipped the parser')).toEqual({ status: 'done', pr: '#12', receipt: 'Shipped the parser' });
    expect(doneUpdate('A1B2C3D')).toEqual({ status: 'done', commit: 'A1B2C3D' });
    expect(doneUpdate('Verified by hand on the demo')).toEqual({ status: 'done', receipt: 'Verified by hand on the demo' });
    expect(() => doneUpdate('notes', 'extra')).toThrow('--summary');
  });

  it('asks which one a run of seven or more digits means', () => {
    expect(() => doneUpdate('1234567')).toThrow('could be a pull request or a commit');
    expect(doneUpdate('#1234567')).toEqual({ status: 'done', pr: '#1234567' });
    expect(doneUpdate('123')).toEqual({ status: 'done', pr: '123' });
  });

  it('warns when a commit receipt is not on the default branch yet', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-unlanded-'));
    const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf-8' }).stdout.trim();
    try {
      git('init', '-q', '-b', 'main');
      git('commit', '-q', '--allow-empty', '-m', 'base');
      const landed = git('rev-parse', 'HEAD');
      git('checkout', '-q', '-b', 'topic');
      git('commit', '-q', '--allow-empty', '-m', 'topic');
      const unlanded = git('rev-parse', 'HEAD');
      expect(unlandedCommitWarning(repo, landed)).toBeUndefined();
      expect(unlandedCommitWarning(repo, unlanded)).toContain('is not on main yet');
      expect(unlandedCommitWarning(repo, 'deadbeefdeadbeef')).toBeUndefined();
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('reads gh-style pull request JSON, one object or a list', () => {
    expect(pullRequestTexts('{"number":12,"body":"Closes: RT-1","state":"MERGED"}', 'x')).toEqual([
      { ref: '#12', body: 'Closes: RT-1', merged: true },
    ]);
    expect(pullRequestTexts('[{"number":3,"body":null,"state":"OPEN","mergedAt":null},{"ref":"g/p!4","merged":true}]', 'x')).toEqual([
      { ref: '#3', body: '', merged: false },
      { ref: 'g/p!4', body: '', merged: true },
    ]);
    expect(() => pullRequestTexts('[{"body":"x"}]', 'x')).toThrow('numeric "number"');
  });
});

describe('planPullRequestActions', () => {
  const todos: Record<string, { status: string; projectId?: string; file?: string; receipts?: any[] }> = {
    'RT-1': { status: 'open', projectId: 'PRJ-001' },
    'RT-2': { status: 'open', projectId: 'PRJ-001', receipts: [{ resources: [{ kind: 'pull_request', ref: '#9' }] }] },
    'RT-3': { status: 'done', projectId: 'PRJ-001' },
    'RT-4': { status: 'open', file: 'src/a.ts' },
  };
  const locate = (id: string) => {
    const todo = todos[id];
    return todo ? [{ projectId: todo.projectId, file: todo.file, todo }] : [];
  };
  const plan = (body: string, merged: boolean, ref = '#9') =>
    planPullRequestActions([{ ref, body, merged }], locate, id => id.startsWith('PRJ-'))
      .map(action => `${action.kind} ${action.id}${action.note ? ` (${action.note})` : ''}`);

  it('closes on merge and links before it', () => {
    expect(plan('Closes: RT-1', true)).toEqual(['close RT-1']);
    expect(plan('Closes: RT-1', false)).toEqual(['link RT-1 (closes on merge)']);
  });

  it('links tracked work, skips what is already linked or done, and reports what cannot apply', () => {
    expect(plan('Tracks: RT-1 · RT-2 · RT-3 · PRJ-001', true)).toEqual([
      'link RT-1', 'unchanged RT-2 (already links this pull request)', 'link RT-3',
    ]);
    expect(plan('Closes: RT-404 · PRJ-001', true)).toEqual([
      'missing RT-404 (#9 names RT-404, which no live TODO has)', 'not-a-todo PRJ-001 (projects are not closed by a merge)',
    ]);
  });

  it('closes a file TODO on merge but does not link it', () => {
    expect(plan('Closes: RT-4', true)).toEqual(['close RT-4']);
    expect(plan('Tracks: RT-4', true)).toEqual(['unchanged RT-4 (file TODO; receipts are for project TODOs)']);
  });
});

const tsxCli = path.join(import.meta.dirname, '..', '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');
const todosCli = path.join(import.meta.dirname, '..', 'todos.ts');
let repoRoot: string;

function todo(args: string[], input?: string) {
  return spawnSync(process.execPath, [tsxCli, todosCli, ...args, '--repo', repoRoot], {
    encoding: 'utf-8', input,
    env: { ...process.env, CANOPYTAG_AGENT_NAME: 'Test Model', CANOPYTAG_AGENT_SESSION: '', MCP_CLIENT_NAME: '', REPO_ROOT: '' },
  });
}
const canopy = () => JSON.parse(fs.readFileSync(path.join(repoRoot, 'canopytag', 'canopy.json'), 'utf-8'));
const task = (id: string) => canopy().projects['PRJ-001'].todos.find((item: { id: string }) => item.id === id);

// Each case starts tsx subprocesses, which take seconds on a loaded Windows machine.
describe('closing TODOs from the CLI', { timeout: 30_000 }, () => {
  beforeEach(() => {
    repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-done-cli-'));
    fs.mkdirSync(path.join(repoRoot, 'canopytag'));
    const base = { priority: 2, status: 'open', created_at: '2026-12-01T00:00:00Z', created_by: 'human' };
    fs.writeFileSync(path.join(repoRoot, 'canopytag', 'canopy.json'), JSON.stringify({
      version: 1, repo_root: '', features: {},
      files: { 'src/a.ts': { todos: [{ ...base, id: 'RT-4', text: 'File work' }] } },
      projects: {
        'PRJ-001': {
          id: 'PRJ-001', name: 'P', status: 'active', created_at: '2026-12-01T00:00:00Z', created_by: 'human',
          todos: [{ ...base, id: 'RT-1', text: 'One' }, { ...base, id: 'RT-2', text: 'Two' }, { ...base, id: 'RT-3', text: 'Three' }],
        },
      },
    }));
  });
  afterEach(() => fs.rmSync(repoRoot, { recursive: true, force: true }));

  it('todos done closes a project TODO with a pull request or commit receipt and refuses one without evidence', () => {
    expect(todo(['done', 'RT-1']).stderr).toContain('pass --receipt');
    const closed = todo(['done', 'RT-1', '--receipt', 'https://github.com/o/r/pull/12', '--summary', 'Parser landed']);
    expect(closed.status, closed.stderr).toBe(0);
    expect(task('RT-1')).toMatchObject({ status: 'done', receipts: [{ kind: 'change', summary: 'Parser landed', resources: [{ kind: 'pull_request', ref: 'o/r#12' }] }] });
    expect(task('RT-1').completed_at).toBeTruthy();

    expect(todo(['done', 'RT-2', '--receipt', 'ABCDEF1']).status).toBe(0);
    expect(task('RT-2').receipts[0]).toMatchObject({ kind: 'commit', resources: [{ kind: 'commit', role: 'implements', ref: 'abcdef1' }] });

    expect(todo(['done', 'RT-4', '--receipt', '#3']).stderr).toContain('file TODO');
    expect(todo(['done', 'RT-4']).status).toBe(0);
    expect(canopy().files['src/a.ts'].todos[0].status).toBe('done');
  });

  it('todos from-pr closes on merge, links tracked work, and reports missing IDs', () => {
    const pr = JSON.stringify({ number: 7, state: 'MERGED', body: 'Closes: RT-1 · RT-404\nTracks: RT-2 · PRJ-001' });
    const dry = todo(['from-pr', '--pr-json', '-', '--dry-run'], pr);
    expect(dry.stdout).toContain('Plan: 1 closed, 1 linked, 0 unchanged, 1 missing');
    expect(task('RT-1').status).toBe('open');

    const applied = todo(['from-pr', '--pr-json', '-'], pr);
    expect(applied.status, applied.stderr).toBe(0);
    expect(task('RT-1')).toMatchObject({ status: 'done', receipts: [{ summary: 'Closed by #7', resources: [{ kind: 'pull_request', ref: '#7' }] }] });
    expect(task('RT-2')).toMatchObject({ status: 'open', receipts: [{ summary: 'Linked pull request #7' }] });
    expect(applied.stdout).toContain('missing    RT-404');

    // One write for the whole pull request: one Activity entry per update, nothing for the rest.
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'canopytag', 'agent_manifest.json'), 'utf-8'));
    expect(manifest.entries.map((entry: { headline: string }) => entry.headline)).toEqual([
      expect.stringContaining('RT-1'), expect.stringContaining('RT-2'),
    ]);

    const again = todo(['from-pr', '--pr-json', '-'], pr);
    expect(again.stdout).toContain('Applied: 0 closed, 0 linked, 2 unchanged');

    const body = path.join(repoRoot, 'body.md');
    fs.writeFileSync(body, 'Closes: RT-3');
    expect(todo(['from-pr', '--body', body, '--pr', '#8']).stdout).toContain('link       RT-3 #8 (project PRJ-001) — closes on merge');
    expect(task('RT-3').status).toBe('open');
  });
});
