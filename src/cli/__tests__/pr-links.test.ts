import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parsePullRequestLinks, planPullRequestActions } from '../../backend/lib/pr-links';
import { isPullRequestRef } from '../../backend/lib/todos';
import { doneUpdate, pullRequestTexts } from '../todos';

describe('pullRequestTexts', () => {
  it('keeps the merge time and marks a pull request closed without merging', () => {
    expect(pullRequestTexts(JSON.stringify([
      { number: 1, state: 'CLOSED', mergedAt: null, body: 'Tracks: RT-1' },
      { number: 2, state: 'MERGED', mergedAt: '2026-12-01T00:00:00Z', body: '' },
    ]), 'test')).toEqual([
      { ref: '#1', body: 'Tracks: RT-1', merged: false, closed: true },
      { ref: '#2', body: '', merged: true, mergedAt: '2026-12-01T00:00:00Z' },
    ]);
  });
});

describe('parsePullRequestLinks', () => {
  it('separates Closes: from Tracks:, and a closed ID is not also tracked', () => {
    const body = 'Summary\n\nCloses: RT-012, RT-013\nTracks: RT-012 · RT-020 · PRJ-002\n';
    expect(parsePullRequestLinks(body)).toEqual({ closes: ['RT-012', 'RT-013'], tracks: ['RT-020', 'PRJ-002'], notFull: [], unparsed: [], lowercase: [] });
  });

  it('accepts list, quote, and bold forms and random IDs', () => {
    expect(parsePullRequestLinks('- **Closes:** RT-XA012345678.\n> closes: RT-7').closes)
      .toEqual(['RT-XA012345678', 'RT-7']);
  });

  it('reports a prefix or the 20-character form as not a full ID, and never matches it', () => {
    expect(parsePullRequestLinks('Closes: RT-XB01 · RT-XA0123456789ABCDEF123 · RT-XA012345678')).toEqual({
      closes: ['RT-XA012345678'], tracks: [], notFull: ['RT-XB01', 'RT-XA0123456789ABCDEF123'], unparsed: [], lowercase: [],
    });
  });

  it('accepts hand-named record IDs and reports IDs in prose or small letters instead of dropping them', () => {
    expect(parsePullRequestLinks('Tracks: RELEASE-BRIDGE · PRJ-006').tracks).toEqual(['RELEASE-BRIDGE', 'PRJ-006']);
    expect(parsePullRequestLinks('Tracks: RT-X94').notFull).toEqual(['RT-X94']);
    expect(parsePullRequestLinks('Tracks: CanopyTag PRJ-002')).toMatchObject({ tracks: [], unparsed: [] });
    expect(parsePullRequestLinks('Closes: RT-101, RT-102 and RT-103')).toMatchObject({ closes: ['RT-101'], unparsed: ['RT-102', 'RT-103'] });
    expect(parsePullRequestLinks('Tracks: RT-104 / PRJ-004').unparsed).toEqual(['RT-104', 'PRJ-004']);
    expect(parsePullRequestLinks('Tracks: PRJ-005 (records live on the other branch')).toMatchObject({ tracks: ['PRJ-005'], unparsed: [] });
    expect(parsePullRequestLinks('Tracks: PRJ-003 (see RT-105)')).toMatchObject({ tracks: ['PRJ-003'], unparsed: ['RT-105'] });
    expect(parsePullRequestLinks('Closes: rt-xab12345678')).toMatchObject({ closes: [], lowercase: ['rt-xab12345678'] });
  });

  it('ignores prose, template placeholders, HTML comments, and other repositories', () => {
    expect(parsePullRequestLinks('This closes: RT-001 partly').closes).toEqual([]);
    expect(parsePullRequestLinks('Closes: <TODO-id>').closes).toEqual([]);
    expect(parsePullRequestLinks('<!--\nCloses: RT-001\n-->').closes).toEqual([]);
    expect(parsePullRequestLinks('Closes: RT-004 · OtherRepo RT-009').closes).toEqual(['RT-004']);
  });
});

describe('planPullRequestActions', () => {
  type Place = { file?: string; projectId?: string; todo: { status: string; completedAt?: string } };
  const places: Record<string, Place> = {
    'RT-1': { projectId: 'PRJ-A', todo: { status: 'open' } },
    'FT-1': { file: 'src/a.ts', todo: { status: 'open' } },
    'RT-D': { projectId: 'PRJ-A', todo: { status: 'done', completedAt: '2026-12-05T00:00:00Z' } },
    'RELEASE-BRIDGE': { projectId: 'PRJ-A', todo: { status: 'open' } },
  };
  const kinds = (body: string, pr: Partial<{ merged: boolean; mergedAt: string; closed: boolean }> = {}) =>
    planPullRequestActions([{ ref: '#9', body, merged: false, ...pr }], id => places[id] ? [places[id]] : [], id => id.startsWith('PRJ-'))
      .map(action => `${action.kind} ${action.id}`);

  it('skips a project TODO cited under another project, for links and closes alike, never for file TODOs', () => {
    expect(kinds('Tracks: RT-1 · PRJ-B')).toEqual(['wrong-project RT-1']);
    expect(kinds('Tracks: RT-1 · PRJ-A, PRJ-B')).toEqual(['link RT-1']);
    expect(kinds('Tracks: RT-1')).toEqual(['link RT-1']);
    expect(kinds('Tracks: FT-1 · PRJ-B')).toEqual(['link FT-1']);
    expect(kinds('Closes: RT-1\nTracks: PRJ-B', { merged: true })).toEqual(['wrong-project RT-1']);
    const [action] = planPullRequestActions([{ ref: '#9', body: 'Tracks: RT-1 · PRJ-B', merged: false }],
      id => places[id] ? [places[id]] : [], id => id.startsWith('PRJ-'));
    expect(action).toMatchObject({ projectId: 'PRJ-A', note: '#9 cites RT-1 under PRJ-B; the record has it in PRJ-A' });
  });

  it('links a hand-named ID, reports an unknown one, and reports IDs in prose', () => {
    expect(kinds('Tracks: RELEASE-BRIDGE · PRJ-A')).toEqual(['link RELEASE-BRIDGE']);
    expect(kinds('Tracks: HISTORY-BACKLOG')).toEqual(['missing HISTORY-BACKLOG']);
    expect(kinds('Closes: RT-1, FT-1 and RT-D')).toEqual(['unparsed FT-1', 'unparsed RT-D', 'link RT-1']);
  });

  it('does nothing for a pull request closed without merging', () => {
    expect(kinds('Tracks: RT-1', { closed: true })).toEqual(['closed-unmerged -']);
  });

  it('treats a pull request that merged before its TODO closed as history, not as work on a done TODO', () => {
    expect(kinds('Tracks: RT-D', { merged: true, mergedAt: '2026-12-04T00:00:00Z' })).toEqual(['unchanged RT-D']);
    expect(kinds('Tracks: RT-D', { merged: true, mergedAt: '2026-12-06T00:00:00Z' })).toEqual(['done RT-D']);
  });
});

describe('pull request references', () => {
  it('recognises pull and merge requests on any host, and nothing else', () => {
    for (const ref of ['#12', '12', 'owner/repo#12', 'https://github.com/o/r/pull/12', 'https://gitlab.example/g/p/-/merge_requests/3']) {
      expect(isPullRequestRef(ref)).toBe(true);
    }
    for (const ref of ['abc1234', 'tests pass', 'https://example.com/docs']) expect(isPullRequestRef(ref)).toBe(false);
  });

  it('maps a done receipt to a pull request or a summary; a SHA is only a summary', () => {
    expect(doneUpdate('#12')).toEqual({ status: 'done', pr: '#12' });
    expect(doneUpdate('1234567')).toEqual({ status: 'done', pr: '1234567' });
    expect(doneUpdate('#12', 'Shipped the parser')).toEqual({ status: 'done', pr: '#12', receipt: 'Shipped the parser' });
    expect(doneUpdate('A1B2C3D')).toEqual({ status: 'done', receipt: 'A1B2C3D' });
    expect(doneUpdate('Verified by hand on the demo')).toEqual({ status: 'done', receipt: 'Verified by hand on the demo' });
    expect(() => doneUpdate('notes', 'extra')).toThrow('--summary');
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

  it('repairs a merged Closes: and, before merge, links and says to close on the branch', () => {
    expect(plan('Closes: RT-1', true)).toEqual(['close RT-1']);
    expect(plan('Closes: RT-1', false)).toEqual(['link RT-1 (close it on that branch: canopytag todo done RT-1 --receipt "#9")']);
  });

  it('links tracked work, never writes to a done TODO, and reports what cannot apply', () => {
    expect(plan('Tracks: RT-1 · RT-2 · RT-3 · PRJ-001', true)).toEqual([
      'link RT-1', 'unchanged RT-2 (already links this pull request)',
      'done RT-3 (#9 works on done RT-3: reopen it or open a follow-up)',
    ]);
    expect(plan('Closes: RT-3', true)).toEqual(['done RT-3 (#9 works on done RT-3: reopen it or open a follow-up)']);
    expect(plan('Closes: RT-404 · PRJ-001', true)).toEqual([
      'missing RT-404 (#9 names RT-404, which no live TODO has)', 'not-a-todo PRJ-001 (projects are not closed by a merge)',
    ]);
  });

  it('treats a file TODO like a project TODO', () => {
    expect(plan('Closes: RT-4', true)).toEqual(['close RT-4']);
    expect(plan('Tracks: RT-4', true)).toEqual(['link RT-4']);
    expect(plan('Closes: RT-4', false)).toEqual(['link RT-4 (close it on that branch: canopytag todo done RT-4 --receipt "#9")']);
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

  it('rejects an unknown todos subcommand, and the CLI reports its version', () => {
    const bogus = todo(['bogus', 'RT-1']);
    expect(bogus.status).toBe(1);
    expect(bogus.stderr).toContain('Unknown todos subcommand "bogus"');
    const help = todo(['from-pr', '--help']).stdout;
    expect(help).toContain('reported as wrong-project and\nnot written');
    expect(help).toContain('gh pr list --state open --limit 1000');
    expect(help).not.toContain('only group');
    const bin = path.resolve(__dirname, '..', '..', '..', 'bin', 'canopytag.mjs');
    const { version } = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'package.json'), 'utf-8'));
    const shown = spawnSync(process.execPath, [bin, '--version'], { encoding: 'utf-8' });
    expect(shown.status).toBe(0);
    expect(shown.stdout).toMatch(new RegExp(`^canopytag ${version.replace(/\./g, '\\.')}( \\([0-9a-f]+\\))?\\n$`));
  });

  it('todos done closes a TODO with a pull request or summary receipt and refuses a project TODO without evidence', () => {
    expect(todo(['done', 'RT-1']).stderr).toContain('pass --receipt');
    const closed = todo(['done', 'RT-1', '--receipt', 'https://github.com/o/r/pull/12', '--summary', 'Parser landed']);
    expect(closed.status, closed.stderr).toBe(0);
    expect(task('RT-1')).toMatchObject({ status: 'done', receipts: [{ kind: 'change', summary: 'Parser landed', resources: [{ kind: 'pull_request', ref: 'o/r#12' }] }] });
    expect(task('RT-1').completed_at).toBeTruthy();

    expect(todo(['done', 'RT-2', '--receipt', 'Checked by hand']).status).toBe(0);
    expect(task('RT-2').receipts[0]).toMatchObject({ kind: 'change', summary: 'Checked by hand' });
    expect(task('RT-2').receipts[0].resources).toBeUndefined();

    const fileDone = todo(['done', 'RT-4', '--receipt', '#3']);
    expect(fileDone.status, fileDone.stderr).toBe(0);
    expect(canopy().files['src/a.ts'].todos[0]).toMatchObject({ status: 'done', receipts: [{ resources: [{ kind: 'pull_request', ref: '#3' }] }] });
  });

  it('reading commands accept a unique ID prefix and save the full ID; from-pr does not', () => {
    const record = canopy();
    const base = record.projects['PRJ-001'].todos[0];
    record.projects['PRJ-001'].todos.push(
      { ...base, id: 'RT-XAB12345678', text: 'Prefix one', status: 'open' },
      { ...base, id: 'RT-XAB98765432', text: 'Prefix two', status: 'open' },
    );
    fs.writeFileSync(path.join(repoRoot, 'canopytag', 'canopy.json'), JSON.stringify(record, null, 2));

    expect(todo(['done', 'RT-XAB', '--receipt', '#5']).stderr).toContain('RT-XAB starts 2 TODO IDs (RT-XAB12345678, RT-XAB98765432)');
    expect(todo(['done', 'RT-XFF', '--receipt', '#5']).stderr).toContain('No TODO ID starts with RT-XFF');
    const done = todo(['done', 'RT-XAB1', '--receipt', '#5']);
    expect(done.status, done.stderr).toBe(0);
    expect(task('RT-XAB12345678')).toMatchObject({ status: 'done', receipts: [{ resources: [{ ref: '#5' }] }] });
    expect(todo(['update', 'rt-xab9', '--project', 'PRJ-001', '--status', 'in_progress']).status).toBe(0);
    expect(task('RT-XAB98765432').status).toBe('in_progress');
    expect(todo(['--id', 'RT-XAB9']).stdout).toContain('Prefix two');

    const prefixed = todo(['from-pr', '--body', '-', '--pr', '#9'], 'Tracks: RT-XAB9');
    expect(prefixed.stdout).toContain('#9 names RT-XAB9, which is not a full ID; write the full ID');
    expect(prefixed.stdout).toContain('1 not full IDs');
    expect(task('RT-XAB98765432').receipts ?? []).toHaveLength(0);

    const legacy = todo(['from-pr', '--body', '-', '--pr', '#10'], 'Closes: RT-XA0123456789ABCDEF123');
    expect(legacy.stdout).toContain('#10 names RT-XA0123456789ABCDEF123, the earlier 20-character form; once the record is renamed (canopytag doctor lists it), write RT-XA012345678');
  });

  it('todos from-pr closes on merge, links tracked work, and reports missing IDs', () => {
    const pr = JSON.stringify({ number: 7, state: 'MERGED', body: 'Closes: RT-1 · RT-404\nTracks: RT-2 · RT-4 · PRJ-001' });
    const dry = todo(['from-pr', '--pr-json', '-', '--dry-run'], pr);
    expect(dry.stdout).toContain('Plan: 1 closed, 2 linked, 0 unchanged, 0 already done, 1 missing');
    expect(task('RT-1').status).toBe('open');

    const applied = todo(['from-pr', '--pr-json', '-'], pr);
    expect(applied.status, applied.stderr).toBe(0);
    expect(task('RT-1')).toMatchObject({ status: 'done', receipts: [{ summary: 'Closed by #7', resources: [{ kind: 'pull_request', ref: '#7' }] }] });
    expect(task('RT-2')).toMatchObject({ status: 'open', receipts: [{ summary: 'Linked pull request #7' }] });
    expect(canopy().files['src/a.ts'].todos[0]).toMatchObject({ status: 'open', receipts: [{ resources: [{ role: 'implements', ref: '#7' }] }] });
    expect(applied.stdout).toContain('missing    RT-404');

    // One write for the whole pull request: one Activity entry per update, nothing for the rest.
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'canopytag', 'agent_manifest.json'), 'utf-8'));
    expect(manifest.entries.map((entry: { headline: string }) => entry.headline)).toEqual([
      expect.stringContaining('RT-1'), expect.stringContaining('RT-2'), expect.stringContaining('RT-4'),
    ]);

    const again = todo(['from-pr', '--pr-json', '-'], pr);
    expect(again.stdout).toContain('Applied: 0 closed, 0 linked, 3 unchanged');

    // A later pull request that names the now-done RT-1 is reported, not written.
    const later = todo(['from-pr', '--pr-json', '-'], JSON.stringify({ number: 11, state: 'OPEN', body: 'Tracks: RT-1' }));
    expect(later.stdout).toContain('#11 works on done RT-1: reopen it or open a follow-up');
    expect(task('RT-1').receipts).toHaveLength(1);

    const body = path.join(repoRoot, 'body.md');
    fs.writeFileSync(body, 'Closes: RT-3');
    expect(todo(['from-pr', '--body', body, '--pr', '#8']).stdout).toContain('link       RT-3 #8 (project PRJ-001) — close it on that branch: canopytag todo done RT-3 --receipt "#8"');
    expect(task('RT-3').status).toBe('open');
  });
});

describe('from-pr: suggestions and help', () => {
  const places: Record<string, { file?: string; projectId?: string; todo: { status: string } }> = {
    'RT-1': { projectId: 'PRJ-A', todo: { status: 'open' } },
    'FT-1': { file: 'src/a.ts', todo: { status: 'open' } },
  };
  const notes = (body: string) => planPullRequestActions([{ ref: '#9', body, merged: false }],
    id => places[id] ? [places[id]] : [], id => id.startsWith('PRJ-')).filter(action => action.kind === 'unparsed').map(action => action.note);

  it('suggests the TODO\'s own project, or none, when an ID is in prose', () => {
    expect(notes('Tracks: FT-1 and RT-1 and RT-9 / PRJ-C')).toEqual([
      '#9 mentions FT-1 in prose; to link it, list it as its own part, such as "Tracks: FT-1"',
      '#9 mentions RT-1 in prose; to link it, list it as its own part, such as "Tracks: RT-1 · PRJ-A"',
      '#9 mentions RT-9 in prose; to link it, list it as its own part, such as "Tracks: RT-9"',
      '#9 mentions PRJ-C in prose; to link it, list it as its own part, such as "Tracks: PRJ-C"',
    ]);
  });
});
