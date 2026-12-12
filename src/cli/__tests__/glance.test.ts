import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { buildGlance, readClaimLog, readGlanceSettings } from '../glance.js';
import { glanceForRepo } from '../status.js';
import { day, glanceFixture, NOW, task } from './glance-fixture.js';

describe('buildGlance', () => {
  const { canopy, pullRequests, claims } = glanceFixture();
  const glance = buildGlance({ canopy, label: 'forest-demo', since: new Date(day(-7)), now: NOW, pullRequests, claims });
  const text = glance.lines.join('\n');

  it('puts human decisions first, then merged work to close with a ready command', () => {
    expect(glance.needsYou[0]).toMatch(/^ {2}decide {3}RT-003 Choose the duplicate policy .*decision: Keep the first.*\(PRJ-001\)$/);
    expect(glance.needsYou).toContainEqual(expect.stringMatching(/^ {2}close\? .* #41 merged 12-08 -> canopytag todo done RT-001 --receipt "#41"$/));
    // Merged under another project: ask to check rather than offer to close.
    expect(glance.needsYou).toContainEqual(expect.stringMatching(/^ {2}check\? {3}RT-020 #47 merged 12-09 under PRJ-001; the record has it in PRJ-002$/));
    // A TODO an open pull request still tracks is not offered for closing.
    expect(glance.needsYou.join(' ')).not.toMatch(/RT-002|partial/);
  });

  it('offers a file TODO close with the pull request as receipt, like a project TODO', () => {
    const fixture = glanceFixture();
    fixture.pullRequests.push({ number: 48, title: 'File fix', state: 'MERGED', mergedAt: day(-1), body: 'Closes: DT-011' });
    const rows = buildGlance({ ...fixture, label: 'x', since: new Date(day(-7)), now: NOW }).needsYou;
    expect(rows).toContainEqual(expect.stringMatching(/-> canopytag todo done DT-011 --receipt "#48"$/));
  });

  it('offers close? only to repair a merged Closes:, never for a TODO a pull request only tracked', () => {
    const fixture = glanceFixture();
    fixture.pullRequests.push({ number: 48, title: 'Fixture, part 1', state: 'MERGED', mergedAt: day(-1), body: 'Tracks: RT-005 · PRJ-001' });
    const result = buildGlance({ ...fixture, label: 'x', since: new Date(day(-7)), now: NOW });
    expect(result.needsYou.some(line => line.includes('RT-005') || line.includes('#48'))).toBe(false);
    expect(result.needsYou).toContainEqual(expect.stringMatching(/close\? +Parse the import file.*#41 merged .* -> canopytag todo done RT-001 --receipt "#41"$/));
  });

  it('reports a pull request that works on a done TODO, and nothing for one merged before it closed', () => {
    const fixture = glanceFixture();
    fixture.pullRequests.push(
      { number: 48, title: 'More docs', state: 'OPEN', body: 'Tracks: RT-004 · PRJ-001' },
      { number: 49, title: 'Earlier docs', state: 'MERGED', mergedAt: day(-2), body: 'Tracks: RT-004 · PRJ-001' },
    );
    const result = buildGlance({ ...fixture, label: 'x', since: new Date(day(-7)), now: NOW, audit: true });
    expect(result.needsYou.at(-1)).toBe('  done?    #48 works on done RT-004: reopen it or open a follow-up');
    expect(result.gaps.worksOnDone).toEqual(['#48 works on done RT-004: reopen it or open a follow-up']);
    expect(result.lines.join('\n')).toContain('1 works-on-done');
  });

  it('joins claims to pull requests, keeps loose claims, and lists unclaimed pull requests', () => {
    expect(glance.running).toContainEqual(expect.stringMatching(/^ {2}#44 +Markdown report +agent-a@wt-report {2}RT-021$/));
    expect(glance.running).toContainEqual(expect.stringMatching(/\(no PR\) Spike on RT-005 fixtures, UTF-8 safe +agent-b, 2h left {2}RT-005$/));
    // The open part 2 notes that part 1 already merged.
    expect(glance.running).toContainEqual(expect.stringMatching(/#43 +Confidence validation, part 2 \(#42 merged\) +draft, no claim {2}RT-002$/));
    // IDs are never clipped, and a record gap is marked.
    expect(glance.running).toContainEqual(expect.stringMatching(/#45 +Cleanup +no claim {2}RT-099 PRJ-009 !$/));
  });

  it('lands merged pull requests and TODOs done without one, newest first', () => {
    expect(glance.landed[0]).toMatch(/12-09 #42 /);
    expect(glance.landed.some(line => /RT-004 Document the import command$/.test(line))).toBe(true);
    const dates = glance.landed.map(line => line.trim().slice(0, 5));
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it('folds quiet projects and counts file TODOs', () => {
    expect(glance.projects).toContainEqual(expect.stringMatching(/PRJ-001 Species import .* 4 open \(1 P1\) running #43/));
    expect(glance.projects).toContain('  1 quiet project (1 open; --all shows them)');
    expect(glance.projects).toContain('  2 file TODOs (1 P1)');
  });

  it('summarizes record health in one line, and --audit lists the gaps', () => {
    expect(text).toContain('record: 1 cited-but-absent, 1 wrong-project, 1 unknown projects, 1 merged-not-closed, 2 open >30d (--audit lists each)');
    expect(glance.gaps.missing).toEqual(['RT-099 cited by #45; no TODO has it']);
    expect(glance.gaps.reused).toEqual(['RT-020 cited under PRJ-001 by #47; the record has it in PRJ-002']);
    expect(glance.gaps.unknownProjects).toEqual(['PRJ-009 cited by #45; no such project']);
    const audit = buildGlance({ canopy, label: 'x', since: new Date(day(-7)), now: NOW, pullRequests, claims, audit: true }).lines;
    expect(audit).toContain('  [cited-but-absent] RT-099 cited by #45; no TODO has it');
    expect(audit).toContain('  [merged-not-closed] RT-001 open; #41 merged 12-08 -> canopytag todo done RT-001 --receipt "#41"');
    expect(audit.filter(line => line.startsWith('  [open >30d]'))).toHaveLength(2);
  });

  it('says the record is clean when nothing is out of step', () => {
    const empty = { version: 1, repoRoot: '', lastModifiedAt: day(0), features: {}, files: {} } as unknown as Parameters<typeof buildGlance>[0]['canopy'];
    expect(buildGlance({ canopy: empty, label: 'x', since: new Date(day(-7)), now: NOW }).lines.at(-1)).toBe('record: clean');
  });

  it('does not treat a pull request that names several projects as wrong when one is home', () => {
    const fixture = glanceFixture();
    fixture.pullRequests.push({ number: 49, title: 'Both', state: 'OPEN', body: 'Tracks: RT-021 · PRJ-001 · PRJ-002' });
    expect(buildGlance({ ...fixture, label: 'x', since: new Date(day(-7)), now: NOW }).gaps.reused.join(' ')).not.toContain('#49');
  });

  it('says how old the pull request list is, or that there is none', () => {
    expect(glance.header).not.toContain('PRs');
    const aged = buildGlance({ canopy, label: 'x', since: new Date(day(-7)), now: NOW, pullRequests, claims, prsAsOf: new Date(NOW.getTime() - 5 * 3_600_000) });
    expect(aged.header).toMatch(/ · PRs 5h old$/);
    expect(buildGlance({ canopy, label: 'x', since: new Date(day(-7)), now: NOW }).header).toMatch(/ · no PR list$/);
  });

  it('does not count a word like UTF-8 in a claim as a missing ID', () => {
    expect(glance.gaps.missing.join(' ')).not.toContain('UTF-8');
  });

  it('stays within about 40 lines in the worst case', () => {
    const many = glanceFixture();
    for (let n = 100; n < 160; n += 1) {
      many.pullRequests.push({ number: n, title: `Change ${n}`, state: n % 2 ? 'OPEN' : 'MERGED', mergedAt: n % 2 ? undefined : day(-1), body: `Closes: RT-${n}` });
      many.canopy.projects!['PRJ-002'].todos!.push(task(`RT-${n}`, `Work ${n}`, { openQuestions: n % 3 ? undefined : ['Which?'] }));
    }
    const lines = buildGlance({ ...many, label: 'x', since: new Date(day(-7)), now: NOW }).lines;
    expect(lines.length).toBeLessThanOrEqual(42);
  });
});

describe('claim log', () => {
  it('reads live claims, drops released and expired ones, and accepts alternate field names', () => {
    const log = [
      JSON.stringify({ kind: 'claim', id: 'a', by: 'one', purpose: 'Work on #12', until: day(1), checkout: 'wt-1' }),
      JSON.stringify({ kind: 'claim', id: 'b', owner: 'two', summary: 'Released work', expires_at: day(1) }),
      JSON.stringify({ kind: 'release', claim: 'b' }),
      JSON.stringify({ kind: 'claim', id: 'c', by: 'three', purpose: 'Expired', until: day(-1) }),
      JSON.stringify({ kind: 'post', id: 'd', body: 'not a claim' }),
      'not json',
    ].join('\n');
    expect(readClaimLog(log, NOW)).toEqual([
      { id: 'a', owner: 'one', summary: 'Work on #12', expiresAt: day(1), where: 'wt-1', source: 'log' },
    ]);
  });

  it('reads glance defaults from settings, resolving paths against the repo', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-glance-'));
    try {
      fs.mkdirSync(path.join(repo, 'canopytag'));
      fs.writeFileSync(path.join(repo, 'canopytag', 'settings.json'), JSON.stringify({
        archive_retention: '7d', glance: { since: '14d', claims: '.local/claims.jsonl' },
      }));
      expect(readGlanceSettings(repo)).toEqual({ since: '14d', claims: path.resolve(repo, '.local/claims.jsonl') });
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe('glance at a Git ref', { timeout: 30_000 }, () => {
  it('reads the committed record, and refuses a ref that looks like an option', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-glance-ref-'));
    const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf-8' });
    const record = (name: string) => JSON.stringify({
      version: 1, repo_root: '', features: {}, files: {},
      projects: { 'PRJ-001': { id: 'PRJ-001', name, status: 'active', created_at: day(-1), created_by: 'human', todos: [] } },
    });
    try {
      fs.mkdirSync(path.join(repo, 'canopytag'));
      fs.writeFileSync(path.join(repo, 'canopytag', 'canopy.json'), record('Committed'));
      git('init', '-q', '-b', 'main');
      git('add', '.');
      git('commit', '-q', '-m', 'record');
      fs.writeFileSync(path.join(repo, 'canopytag', 'canopy.json'), record('Working copy'));
      const atHead = glanceForRepo(repo, { ref: 'HEAD', all: true, now: NOW });
      expect(atHead.header).toMatch(/ HEAD [0-9a-f]{7}/);
      expect(atHead.projects.join(' ')).toContain('Committed');
      expect(glanceForRepo(repo, { all: true, now: NOW }).projects.join(' ')).toContain('Working copy');
      expect(() => glanceForRepo(repo, { ref: '--output=owned', now: NOW })).toThrow();
      expect(fs.existsSync(path.join(repo, 'owned'))).toBe(false);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe('glance: verification fixes', () => {
  const NOW2 = new Date('2026-12-10T12:00:00Z');
  const task = (id: string, status: string, extra: object = {}) =>
    ({ id, text: `Task ${id}`, priority: 2, status, createdAt: '2026-12-01T00:00:00Z', createdBy: 'human', ...extra });
  const canopyWith = (todos: object[]) => ({
    version: 1, repoRoot: '', features: {}, files: {},
    projects: {
      'PRJ-A': { id: 'PRJ-A', name: 'A', status: 'active', createdAt: '2026-12-01', createdBy: 'human', todos },
      'PRJ-B': { id: 'PRJ-B', name: 'B', status: 'active', createdAt: '2026-12-01', createdBy: 'human', todos: [] },
    },
  }) as unknown as Parameters<typeof buildGlance>[0]['canopy'];
  const claim = (summary: string) => ({ id: summary, owner: 'agent-ten', summary, expiresAt: '2026-12-10T16:00:00Z', source: 'log' as const });

  it('matches 10-character IDs in claim text, and never inside a longer ID', () => {
    const result = buildGlance({
      canopy: canopyWith([task('RT-XA0B1C2D3E4', 'in_progress')]),
      label: 'x', since: new Date('2026-12-03T00:00:00Z'), now: NOW2,
      claims: [claim('Spike on RT-XA0B1C2D3E4 fixtures'), claim('Look at RT-XFFFFFFFFFF'), claim('Old RT-XA0B1C2D3E4F5A6B7C8D9 note')],
    } as Parameters<typeof buildGlance>[0]);
    const running = result.lines.join('\n');
    expect(running).toMatch(/Spike on RT-XA0B1C2D3E4 fixtures.*RT-XA0B1C2D3E4/);
    expect(running).not.toContain('(in progress) Task RT-XA0B1C2D3E4');
    expect(result.gaps.missing).toContainEqual(expect.stringContaining('RT-XFFFFFFFFFF'));
    expect(result.gaps.missing.join('\n')).not.toContain('RT-XA0B1C2D3E4F');
  });

  it('names the pull request that cites a TODO under the wrong project, never one that cites it rightly', () => {
    const result = buildGlance({
      canopy: canopyWith([task('RT-1', 'open')]),
      label: 'x', since: new Date('2026-12-03T00:00:00Z'), now: NOW2,
      pullRequests: [
        { number: 1, title: 'Right', state: 'MERGED', mergedAt: '2026-12-08T00:00:00Z', body: 'Tracks: RT-1 · PRJ-A' },
        { number: 2, title: 'Wrong', state: 'OPEN', body: 'Tracks: RT-1 · PRJ-B' },
      ],
    } as Parameters<typeof buildGlance>[0]);
    const checks = result.needsYou.filter(line => line.includes('check?'));
    expect(checks).toEqual(['  check?   RT-1 #2 open under PRJ-B; the record has it in PRJ-A']);
  });

  it('lists IDs on PR lines that were not linked in record health', () => {
    const result = buildGlance({
      canopy: canopyWith([task('RT-1', 'open')]),
      label: 'x', since: new Date('2026-12-03T00:00:00Z'), now: NOW2, audit: true,
      pullRequests: [{ number: 3, title: 'Old IDs', state: 'OPEN', body: 'Tracks: RT-XA0123456789ABCDEF123, RT-XB01, RT-1 and RT-2 · PRJ-A' }],
    } as Parameters<typeof buildGlance>[0]);
    expect(result.gaps.notFull).toEqual([
      'RT-1 cited by #3: in prose or small letters, not linked',
      'RT-2 cited by #3: in prose or small letters, not linked',
      'RT-XA0123456789ABCDEF123 cited by #3: the earlier 20-character form; the record should name it RT-XA012345678',
      'RT-XB01 cited by #3: not a full ID',
    ]);
    expect(result.lines.join('\n')).toContain('4 unlinked IDs');
  });

  it('counts IDs, not citations, and reports a claim that names the 20-character form', () => {
    const result = buildGlance({
      canopy: canopyWith([task('RT-1', 'open')]),
      label: 'x', since: new Date('2026-12-03T00:00:00Z'), now: NOW2, audit: true,
      pullRequests: [1, 2, 3].map(number => ({ number, title: `PR ${number}`, state: 'OPEN', body: 'Tracks: RT-XB01 · PRJ-9' })),
      claims: [claim('Finish RT-XA0123456789ABCDEF123 import'), claim('Also PRJ-9')],
    } as Parameters<typeof buildGlance>[0]);
    expect(result.gaps.notFull).toEqual([
      'RT-XA0123456789ABCDEF123 cited by a claim of agent-ten: the earlier 20-character form; the record should name it RT-XA012345678',
      'RT-XB01 cited by #1, #2, #3: not a full ID',
    ]);
    expect(result.gaps.unknownProjects).toEqual(['PRJ-9 cited by #1, #2, #3, a claim of agent-ten; no such project']);
    const record = result.lines.find(line => line.startsWith('record:'))!;
    expect(record).toContain('2 unlinked IDs');
    expect(record).toContain('1 unknown projects');
    expect(result.gaps.missing.join('\n')).not.toContain('RT-XA012345678');
  });
});

describe('loadPullRequests', () => {
  it('joins several exports, one record per number', async () => {
    const { loadPullRequests } = await import('../status');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-prs-'));
    try {
      fs.writeFileSync(path.join(dir, 'open.json'), JSON.stringify([{ number: 41, state: 'OPEN', body: '' }, { number: 42, state: 'OPEN', body: '' }]));
      fs.writeFileSync(path.join(dir, 'merged.json'), JSON.stringify([{ number: 42, state: 'MERGED', mergedAt: '2026-12-09T00:00:00Z', body: '' }]));
      const records = loadPullRequests(['open.json', 'merged.json'], dir);
      expect(records.map(record => `${record.number} ${record.state}`)).toEqual(['41 OPEN', '42 MERGED']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
