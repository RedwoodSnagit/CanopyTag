import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Project, Task, WorkClaim } from '../../shared/types.js';
import { inspectCanopyDoctor } from '../doctor.js';
import {
  buildProjectStatus, parseSince, parseTracks, readPullRequestList, renderStatus, type PullRequestRecord,
} from '../status.js';

const NOW = new Date('2026-11-27T12:00:00Z');
const SINCE = new Date('2026-11-20T00:00:00Z');

function task(id: string, fields: Partial<Task> = {}): Task {
  return { id, text: `Task ${id}`, priority: 3, status: 'open', createdAt: '2026-11-01T00:00:00Z', createdBy: 'human', ...fields };
}

function claim(summary: string, expiresAt: string): WorkClaim {
  return {
    id: `AW-${summary.length}-${expiresAt}`, paths: [{ path: 'src/x.ts', kind: 'file' }], owner: 'codex', summary,
    exclusive: true, state: 'active', createdAt: '2026-11-27T10:00:00Z', updatedAt: '2026-11-27T10:00:00Z', expiresAt,
  } as WorkClaim;
}

const linkReceipt = (ref: string) => ({
  id: 'AR-1', kind: 'change' as const, outcome: 'recorded' as const, summary: `Linked pull request ${ref}`,
  actor: 'agent' as const, recordedAt: '2026-11-26T00:00:00Z',
  resources: [{ kind: 'pull_request' as const, role: 'implements' as const, ref }],
});

const project: Project = {
  id: 'PRJ-001', name: 'Demo', status: 'active', createdAt: '2026-11-01T00:00:00Z', createdBy: 'human',
  stateLine: { outcome: 'Ship the rollup', health: 'at_risk', updatedAt: '2026-11-26T09:00:00Z', updatedBy: { role: 'human', name: 'pat' } },
  todos: [
    task('RT-001', { status: 'done', completedAt: '2026-11-25T00:00:00Z', receipts: [linkReceipt('#9')] }),
    task('RT-002', { status: 'done', completedAt: '2026-11-10T00:00:00Z' }),
    task('RT-003', { openQuestions: ['Which first?', 'How wide?'] }),
    task('RT-004', { tags: ['decision'] }),
    task('RT-005', { owners: [{ role: 'human', name: 'pat' }] }),
    task('RT-006', { reviewers: ['human'], owners: [{ role: 'agent', name: 'codex' }], receipts: [linkReceipt('#10')] }),
    task('RT-007', { status: 'in_progress' }),
    task('RT-008'),
    task('RT-009'),
    task('RT-010', { tags: ['held'] }),
    task('RT-011', { tags: ['idea'] }),
    task('RT-012', { priority: 1 }),
    task('RT-013', { priority: 2 }),
    task('RT-014', { dependencies: [{ type: 'depends_on', taskId: 'RT-013' }] }),
    task('RT-015', { status: 'deferred' }),
  ],
};

const prs: PullRequestRecord[] = [
  { number: 9, title: 'First', state: 'MERGED', mergedAt: '2026-11-25T00:00:00Z', url: 'https://github.com/acme/app/pull/9' },
  { number: 10, title: 'Review me', state: 'OPEN', isDraft: false, body: '' },
  { number: 11, title: 'Draft for RT-009', state: 'OPEN', isDraft: true, body: 'Tracks: RT-009 · PRJ-001' },
  { number: 12, title: 'Project-only landing', state: 'MERGED', mergedAt: '2026-11-26T00:00:00Z', body: 'Tracks: PRJ-001' },
  { number: 13, title: 'Project-only open', state: 'OPEN', body: '**Tracks:** PRJ-001' },
  { number: 14, title: 'Another project', state: 'OPEN', body: 'Tracks: PRJ-999' },
  { number: 15, title: 'Old landing', state: 'MERGED', mergedAt: '2026-11-01T00:00:00Z', body: 'Tracks: PRJ-001' },
];

const claims = [
  claim('RT-008: wire the rollup', '2026-11-27T18:00:00Z'),
  claim('RT-012 expired claim', '2026-11-27T08:00:00Z'),
];

const report = () => buildProjectStatus('PRJ-001', project, { since: SINCE, now: NOW, claims, pullRequests: prs });
const ids = (items: Array<{ todoId?: string; text: string }>) => items.map(item => item.todoId ?? item.text);

describe('parseTracks', () => {
  it('reads TODO and project IDs from Tracks lines', () => {
    expect(parseTracks('Summary\n\nTracks: RT-022, RT-023 · PRJ-002\n')).toEqual(['RT-022', 'RT-023', 'PRJ-002']);
    expect(parseTracks('**Tracks:** RT-005')).toEqual(['RT-005']);
    expect(parseTracks('Tracks: RT-XA0123456789ABCDEF123 · PRJ-002')).toEqual(['RT-XA0123456789ABCDEF123', 'PRJ-002']);
    expect(parseTracks('- tracks: PRJ-1; RT-7.')).toEqual(['PRJ-1', 'RT-7']);
  });

  it('skips template placeholders, comments, and other repositories\' IDs', () => {
    expect(parseTracks('Tracks: <TODO-id> · <PRJ-id>')).toEqual([]);
    expect(parseTracks('<!--\nTracks: RT-001 · PRJ-001\n-->')).toEqual([]);
    expect(parseTracks('Tracks: RT-004 · CanopyTag PRJ-002')).toEqual(['RT-004']);
    expect(parseTracks('This tracks: nothing')).toEqual([]);
  });
});

describe('buildProjectStatus', () => {
  it('puts each TODO in one list: landed, needs a human, in flight, held, next', () => {
    const status = report();
    expect(ids(status.landed)).toEqual(['Project-only landing', 'RT-001']);
    expect(status.landed[1].pullRequests).toEqual([expect.objectContaining({ ref: '#9', state: 'merged' })]);
    expect(ids(status.needsHuman)).toEqual(['RT-003', 'RT-004', 'RT-005', 'RT-006']);
    expect(status.needsHuman.map(item => item.why)).toEqual([
      'decision: Which first? (+1 more)', 'decision', 'human lane', 'review #10',
    ]);
    expect(ids(status.inFlight)).toEqual(['RT-007', 'RT-008', 'RT-009', 'Project-only open']);
    expect(status.inFlight[1].why).toBe('claimed by codex until 2026-11-27T18:00Z');
    expect(status.inFlight[2].why).toBe('#11 draft');
    expect(ids(status.held)).toEqual(['RT-010']);
    // Ideas and blocked work never appear as next; an expired claim does not hold RT-012 back.
    expect(ids(status.next)).toEqual(['RT-012', 'RT-013']);
    expect(status.counts).toEqual({ open: 12, ready: 2, blocked: 1, held: 1, ideas: 1, deferred: 1 });
  });

  it('works without a pull request list, keeping receipt links as unknown-state refs', () => {
    const status = buildProjectStatus('PRJ-001', project, { since: SINCE, now: NOW });
    expect(ids(status.landed)).toEqual(['RT-001']);
    expect(status.landed[0].pullRequests).toEqual([{ ref: '#9', state: 'unknown' }]);
    // Without the list, #10's state is unknown, so the review is not yet due.
    expect(ids(status.inFlight)).toEqual(['RT-007']);
    expect(ids(status.next)).toContain('RT-006');
  });
});

describe('renderStatus', () => {
  it('leads with the state line and lists each section in text and Markdown', () => {
    const text = renderStatus([report()], 'text', 2);
    expect(text).toContain('State: At risk. Ship the rollup (2026-11-26, human:pat)');
    expect(text).toContain('Landed since 2026-11-20 (2)');
    expect(text).toContain('  - RT-001 P3 Task RT-001 — #9 merged · 2026-11-25');
    expect(text).toContain('  - 2 more; use --limit 4');
    expect(text).toContain('12 open TODOs: 3 in flight, 4 need a human, 2 ready, 1 blocked, 1 held, 1 idea; 1 deferred');

    const markdown = renderStatus([report()], 'markdown');
    expect(markdown).toContain('## PRJ-001 Demo');
    expect(markdown).toContain('**State:** At risk. Ship the rollup');
    expect(markdown).toContain('- **RT-006** P3 Task RT-006 — review #10 · agent:codex');

    expect(JSON.parse(renderStatus([report()], 'json')).projects[0].next[0].todoId).toBe('RT-012');
  });

  it('asks for a missing state line and folds empty lists into one line', () => {
    const empty = buildProjectStatus('PRJ-002', { ...project, id: 'PRJ-002', stateLine: undefined, todos: [] }, { since: SINCE, now: NOW });
    const text = renderStatus([empty]);
    expect(text).toContain('State: not written. Add it with canopytag projects update PRJ-002');
    expect(text).toContain('Empty: Landed since 2026-11-20; In flight; Needs a human; Next ready');
    expect(text).toContain('0 open TODOs');
  });
});

describe('status inputs', () => {
  it('reads spans and dates for --since', () => {
    expect(parseSince('7d', NOW).toISOString()).toBe('2026-11-20T12:00:00.000Z');
    expect(parseSince('2w', NOW).toISOString()).toBe('2026-11-13T12:00:00.000Z');
    expect(parseSince('2026-11-01', NOW).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(() => parseSince('last week', NOW)).toThrow('--since');
  });

  it('accepts gh pr list JSON and explains anything else', () => {
    expect(readPullRequestList('[{"number":1,"state":"OPEN"}]', 'prs.json')).toHaveLength(1);
    expect(() => readPullRequestList('{"number":1}', 'prs.json')).toThrow('JSON array');
    expect(() => readPullRequestList('not json', 'prs.json')).toThrow('not JSON');
  });

  it('lets doctor reject a malformed state line', () => {
    const issues = inspectCanopyDoctor({
      version: 1, repoRoot: '', lastModifiedAt: '2026-11-27T00:00:00Z', files: {}, features: {},
      projects: { 'PRJ-001': { ...project, todos: [], stateLine: { outcome: '', health: 'fine' } as never } },
    }, { repoFiles: new Set() }).issues;
    expect(issues.map(issue => issue.code)).toContain('invalid-project-state-line');
  });
});

// One subprocess pair checks the CLI wiring; everything else runs in process.
describe('status and the state line from the CLI', { timeout: 30_000 }, () => {
  let repoRoot: string;
  afterEach(() => fs.rmSync(repoRoot, { recursive: true, force: true }));

  it('writes a state line with projects update and prints it with status', () => {
    repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-status-'));
    fs.mkdirSync(path.join(repoRoot, 'canopytag'));
    fs.writeFileSync(path.join(repoRoot, 'canopytag', 'canopy.json'), JSON.stringify({
      version: 1, repo_root: '', files: {}, features: {},
      projects: { 'PRJ-001': { id: 'PRJ-001', name: 'Demo', status: 'active', created_at: '2026-11-01T00:00:00Z', created_by: 'human', todos: [] } },
    }));
    const tsx = path.join(import.meta.dirname, '..', '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const env = { ...process.env, CANOPYTAG_AGENT_NAME: '', MCP_CLIENT_NAME: '', REPO_ROOT: '' };
    const run = (script: string, args: string[]) => spawnSync(process.execPath, [
      tsx, path.join(import.meta.dirname, '..', script), ...args, '--repo', repoRoot,
    ], { encoding: 'utf-8', env });

    const update = run('projects.ts', ['update', 'PRJ-001', '--state', 'Ship the rollup', '--health', 'on_track', '--agent-name', 'Test Model 1']);
    expect(update.stderr).toBe('');
    expect(update.status).toBe(0);

    const status = run('status.ts', ['PRJ-001', '--format', 'markdown']);
    expect(status.status).toBe(0);
    expect(status.stdout).toContain('**State:** On track. Ship the rollup');
    expect(status.stdout).toContain('agent:Test Model 1');
  });
});
