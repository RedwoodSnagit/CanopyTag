import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { assess, differingAnswers, reviewAssessment, reviewKinds } from '../src/shared/assessment';
import type { ActionReceipt, Canopy, Task, WorkClaim } from '../src/shared/types';
import { assessmentHealth, buildAssessment, compareAssessments, formatAssessment, formatReview } from '../src/cli/assess';
import { buildHealth } from '../src/cli/health';
import { parseBaseFilters } from '../src/cli/shared';
import { readCanopy } from '../src/backend/lib/canopy';
import * as gitInfo from '../src/backend/lib/git-info';
import * as activeWork from '../src/backend/lib/active-work';
import { fileRoutes } from '../src/backend/routes/file';
import { registerReadTools } from '../src/mcp/tools/reads';
import { useWorkspace } from '../src/frontend/stores/workspace';

const at = '2026-12-15T10:00:00Z';
const now = new Date(at);
const receipt: ActionReceipt = {
  id: 'R1', kind: 'decision', actor: { role: 'agent', name: 'Recorder' }, recordedAt: at,
  outcome: 'recorded', summary: 'Compact',
  decision: { question: 'Which layout?', choice: 'Compact', words: ' Yes.\nOnly on phones. ',
    answeredBy: 'Editor', answeredAt: '2026-12-14T09:00:00Z' },
};
const task: Task = {
  id: 'T1', text: 'Choose a layout', createdAt: at, createdBy: 'human', priority: 1, status: 'open',
  receipts: [receipt], ownedPaths: ['phone.ts'], excludedPaths: ['tablet.ts'], openQuestions: ['Which layout?'],
};
function fixture(): Canopy {
  return structuredClone({
    version: 1, repoRoot: '', features: {},
    files: {
      'phone.ts': { authorityLevel: 'specification', summary: 'Phone layout', status: 'active' },
      'tablet.ts': { status: 'draft', todos: [{ ...task, text: 'Separate task', receipts: [] }] },
      'old.md': { authorityLevel: 'standard', status: 'superseded' },
    },
    projects: { P: { id: 'P', name: 'Reader', status: 'paused', createdBy: 'human', createdAt: at,
      files: ['tablet.ts'], todos: [task] } },
  } as Canopy);
}
const root = path.resolve('demo');
const example = 'docs/api-guide.md';
const manifest = path.join(root, 'canopytag/canopy.json');
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('assessment scope and reconsideration', () => {
  it('holds only the affected project task, leaving context questions and other work independent', () => {
    const data = fixture();
    const project = data.projects!.P;
    project.status = 'active';
    project.openQuestions = ['Which devices next?'];
    project.todos!.push({ ...task, id: 'T2', ownedPaths: [], openQuestions: [] });
    const read = (todo: string) => assess(data, { project: 'P', todo });
    const held = read('T1');
    expect(held.items.filter(i => i.text === 'Which layout?')).toMatchObject([{ source: 'P / T1', attention: 'hold' }]);
    expect(held.next).toContain('P / T1');
    for (const kind of reviewKinds) expect(formatReview(held, kind)).toContain('HOLD (1) [P / T1]');
    expect(read('T2').items.some(i => i.attention === 'hold')).toBe(false);
    expect(assess(data, { file: 'tablet.ts' }).items.some(i => i.attention === 'hold')).toBe(false);
    project.todos![0].status = 'dismissed';
    expect(read('T1').items.some(i => i.attention === 'hold')).toBe(false);
  });

  it('keeps a validation with no verdict in gaps until the same check has a result', () => {
    const data = fixture();
    const t = data.files['tablet.ts'].todos![0];
    t.status = 'done';
    t.openQuestions = [];
    t.checks = [{ label: 'width', kind: 'objective', run: 'test', pass: 'fits' }];
    const logged: ActionReceipt = { id: 'R', kind: 'validation', outcome: 'recorded', check: 'WIDTH',
      actor: 'human', recordedAt: at, summary: 'Run started' };
    t.receipts = [logged];
    const read = () => assess(data, { file: 'tablet.ts', todo: 'T1' });
    data.projects!.P.status = 'active';
    expect(read().next).toContain('without a verdict');
    expect(assessmentHealth(data, {})).toContain('No verdict');
    expect(formatReview(read(), 'completeness')).toContain('No verdict');
    t.receipts.push({ ...logged, id: 'R2', outcome: 'passed', summary: 'Fits' });
    expect(read().items.some(i => i.attention === 'gap')).toBe(false);
    t.receipts.push({ ...logged, id: 'R3', outcome: 'failed', summary: 'Later correction. Clipped on phone.' });
    expect(formatReview(read(), 'validity')).toContain('Later correction');
    expect(formatReview(read(), 'completeness')).toContain('Later correction');
  });

  it('keeps guided review bounded with long records and multiple holds without publishing a rating', () => {
    const data = fixture();
    const p = data.projects!.P;
    const t = p.todos![0];
    const long = 'evidence\n'.repeat(200);
    t.openQuestions = [long, 'May we use it on a larger display?'];
    t.receipts = Array.from({ length: 12 }, (_, i) => ({ ...receipt, id: 'R' + i, kind: 'validation',
      outcome: 'failed', decision: undefined, summary: long }));
    const report = assess(data, { project: p.id, todo: t.id });
    for (const kind of reviewKinds) {
      const text = formatReview(report, kind);
      expect(text).toContain('HOLD (3)');
      expect(text).toContain('other flags');
      expect(text.length).toBeLessThan(1200);
      expect(text).not.toMatch(/\/20|rating|Trust order/);
    }
    const blank = assess(data, { file: 'unmapped' });
    for (const kind of reviewKinds) {
      expect(formatReview(blank, kind)).toContain('No authored card');
      expect(formatReview(blank, kind)).toContain('Read the owner document');
      expect(formatReview(blank, kind)).not.toContain('other flag');
    }
    expect(formatReview(assess(data, { file: 'phone.ts' }), 'stability')).toContain('No change signal');
    expect(() => buildAssessment(data, { file: 'phone.ts' }, root, true, 'clarity')).toThrow(/without full/);
  });

  it('routes the four reviews to specific evidence, limits, gaps and changes', () => {
    const demo = readCanopy(manifest);
    demo.files[example].lastReviewed = '2026-04-20';
    const report = assess(demo, { file: example }, { dates: new Map([[example, '2026-05-01']]) });
    expect(reviewAssessment(report, 'validity').rows[0].receipt?.outcome).toBe('passed');
    expect(reviewAssessment(report, 'clarity').rows[0].receipt?.decision?.words).toContain('old observations');
    expect(reviewAssessment(report, 'completeness').rows[0].check?.label).toBe('future-contract');
    expect(reviewAssessment(report, 'stability').rows[0].text).toContain('2026-05-01');
  });

  it('preserves both actors and times, holds and open questions after a choice', () => {
    const data = fixture();
    const before = structuredClone(data);
    const result = assess(data, { file: 'phone.ts' });
    const full = formatAssessment(result, true);
    expect(result.next).toMatch(/hold/);
    for (const text of ['P / T1 / R1', 'Recorder', at, 'Editor', receipt.decision!.answeredAt,
      receipt.decision!.words, 'Open question', 'Excluded paths', 'tablet.ts']) expect(full).toContain(text);
    expect(data).toEqual(before);
    data.projects!.P.status = 'active';
    const resumed = assess(data, { project: 'P', todo: 'T1' });
    expect(resumed.next).not.toMatch(/hold/);
    expect(resumed.items.some(i => i.section === 'decisions')).toBe(true);
    expect(resumed.items.some(i => i.label === 'Open question')).toBe(true);
  });

  it('does not transfer a project answer via backlinks, excluded paths or repeated IDs', () => {
    const data = fixture();
    const text = formatAssessment(assess(data, { file: 'tablet.ts', todo: 'T1' }), true);
    expect(text).toContain('Separate task');
    expect(text).not.toContain('Only on phones');
    expect(() => assess(data, { file: 'phone.ts', todo: 'T1' })).toThrow(/Unknown/);
    expect(() => assess(data, { project: 'P' })).toThrow(/Choose/);
    expect(() => assess(data, { file: 'phone.ts', project: 'P', todo: 'T1' })).toThrow(/Choose/);
    expect(() => assess(data, { project: 'missing', todo: 'T1' })).toThrow(/Unknown/);
    expect(assess(data, { file: 'toString' }).context).toBe('No file card');
  });

  it('retains a useful dismissed alternative and follows only an exact source comment', () => {
    const data = fixture();
    data.files['old.md'].comments = [{ id: 'C', createdAt: at, author: 'human', text: 'Borrow the orange accent.' }];
    const t = data.projects!.P.todos![0];
    t.sourceComment = { file: 'old.md', commentId: 'C', createdAt: at };
    t.status = 'dismissed';
    const target = { project: 'P', todo: 'T1' };
    const ideas = assess(data, target).items.filter(i => i.section === 'reuse');
    expect(ideas.map(i => i.text)).toEqual([task.text, 'Borrow the orange accent.']);
    t.sourceComment.createdAt = 'another revision';
    expect(formatAssessment(assess(data, target), true)).not.toContain('Borrow the orange accent.');
  });

  it('keeps a failed validation visible after a pass and distinguishes missing, mismatched and recorded results', () => {
    const data = fixture();
    const t = data.projects!.P.todos![0];
    t.checks = [
      { kind: 'objective', label: 'width', run: 'check', pass: 'fits' },
      { kind: 'subjective', label: 'review', judge: 'editor', audit: 'readable', principles: 'guide.md' },
      { kind: 'objective', run: 'more', pass: 'ok' },
    ];
    const result: ActionReceipt = { id: 'A', kind: 'validation', actor: 'human', recordedAt: at,
      outcome: 'failed', summary: 'Clipped', check: 'WIDTH' };
    t.receipts = [result, { ...result, id: 'B', summary: 'Fits a larger display', outcome: 'passed' },
      { ...result, id: 'C', outcome: 'recorded', check: '3' }, { ...result, id: 'D', check: '2' }];
    const report = assess(data, { project: 'P', todo: 'T1' });
    expect(report.items.filter(i => i.detail === 'No linked validation')).toHaveLength(1);
    expect(report.items.find(i => i.label === 'Unmatched receipt')?.source).toContain('/ D');
    expect(report.items.find(i => i.label.startsWith('width'))?.detail).toContain('A, B');
    const compact = formatAssessment(report);
    expect(compact).toContain('validation · failed');
    expect(compact).toContain('Fits a larger display');
    expect(compact).toContain('Project paused');
    expect(compact).not.toMatch(/Trust order|\/20/);
  });

  it('separates file drift from related changes, names a successor and ignores resolved warnings', () => {
    const data = fixture();
    const card = data.files['phone.ts'];
    card.lastReviewed = '2026-12-01';
    card.relatedFiles = [{ path: 'tablet.ts', closeness: 4 }, 'old.md'];
    card.lifecycleMarks = [{ type: 'superseded', id: 'M', reason: 'Contract replaced', createdAt: at,
      createdBy: 'human', supersededBy: ['new.md'] }];
    const dates = new Map([['phone.ts', '2026-11-30'], ['tablet.ts', '2026-12-03'], ['old.md', '2026-12-04']]);
    const read = () => assess(data, { file: 'phone.ts' }, { dates, now }).items;
    expect(read().filter(i => i.label.includes('changed')).map(i => i.file)).toEqual(['tablet.ts']);
    expect(read().find(i => i.label === 'Lifecycle')?.file).toBe('new.md');
    card.lifecycleMarks[0].state = 'resolved';
    card.lifecycleMarks[0].resolvedAt = at;
    dates.set('phone.ts', '2026-12-05');
    expect(read().some(i => i.label === 'Lifecycle')).toBe(false);
    expect(read().some(i => i.label === 'File changed')).toBe(true);
    card.lifecycleMarks = 17 as any;
    expect(read().some(i => i.text.includes('INVALID'))).toBe(true);
  });

  it('distinguishes a live file claim, an expired one and a dependency', () => {
    const data = fixture();
    const claim = { id: 'claim', owner: 'Reviewer', state: 'active', summary: 'Editing', exclusive: true,
      expiresAt: '2026-12-15T10:10:00Z', paths: [{ kind: 'file', path: 'tablet.ts' }] } as WorkClaim;
    const claims = [claim];
    expect(assess(data, { file: 'tablet.ts' }, { claims, now }).next).toContain('Reviewer');
    claim.expiresAt = at;
    expect(assess(data, { file: 'tablet.ts' }, { claims, now }).next).not.toContain('Reviewer');
    const p = data.projects!.P;
    p.status = 'active';
    p.todos![0].dependencies = [{ type: 'depends_on', taskId: 'T2' }];
    p.todos!.push({ ...task, id: 'T2', ownedPaths: [] });
    expect(assess(data, { file: 'phone.ts' }).next).toContain('Depends on T2');
  });

  it('surfaces different choices for the same question without naming an automatic winner', () => {
    const data = fixture();
    data.files['tablet.ts'].todos![0].receipts = [{ ...receipt, decision: { ...receipt.decision!, choice: 'Wide' } }];
    const reports = ['phone.ts', 'tablet.ts'].map(file => assess(data, { file }));
    expect(differingAnswers(reports)).toHaveLength(1);
    const text = compareAssessments(data, ['phone.ts', 'tablet.ts', 'old.md'], root);
    expect(text).toContain('Different answers');
    expect(text).toContain('Historical source');
    expect(text).not.toContain('Trust order');
  });

  it('shows stale governing sources, paused work and missing receipts without blanket rating coverage warnings', () => {
    const data = fixture();
    const t = data.projects!.P.todos![0];
    t.resources = [{ role: 'governs', kind: 'documentation', ref: 'old.md#format' }];
    t.status = 'done';
    t.receipts = [];
    const report = assessmentHealth(data, parseBaseFilters({ kind: 'code' }));
    expect(report).toContain('P / T1 cites old.md');
    expect(report).toContain('old.md is superseded');
    expect(report).toContain('Project paused');
    expect(report).toContain('Completion only');
    expect(report).not.toContain('unscored');
  });

  it('never lets a high total mask a validity warning in legacy health', () => {
    const data = fixture();
    data.files = { 'old.md': { authorityLevel: 'standard', validity: 1, clarity: 5, completeness: 5, stability: 5, scoresReviewed: true } };
    const text = buildHealth(data, {}, false);
    expect(text).toContain('validity 1/5');
    expect(text).not.toContain('are healthy');
  });
});

describe('assessment readers', () => {
  it('keeps project selection on the route used to inspect a task', () => {
    const before = useWorkspace.getState();
    try {
      for (const viewMode of ['explorer', 'projects', 'table'] as const) {
        useWorkspace.setState({ viewMode });
        useWorkspace.getState().openProject('P');
        expect(useWorkspace.getState()).toMatchObject({
          activeProjectId: 'P', viewMode: viewMode === 'table' ? 'table' : 'projects',
        });
      }
    } finally { useWorkspace.setState(before); }
  });

  it('serves the demo through HTTP without changing its map and rejects ambiguous input', async () => {
    const bytes = readFileSync(manifest);
    const server = Fastify();
    server.decorate('serverState', { repoRoot: root, canopy: readCanopy(manifest) } as any);
    await fileRoutes(server);
    try {
      const response = await server.inject('/api/assessment?file=docs/api-guide.md&todo=DT-001');
      expect(response.statusCode).toBe(200);
      expect(response.json().items).toContainEqual(expect.objectContaining({ section: 'decisions', text: expect.stringContaining('optional') }));
      expect((await server.inject('/api/assessment?file=a&file=b')).statusCode).toBe(400);
      expect((await server.inject('/api/assessment?project=P')).statusCode).toBe(400);
      expect(readFileSync(manifest)).toEqual(bytes);
    } finally { await server.close(); }
  });

  it('uses the same scope and evidence in MCP assessment, compare and health', async () => {
    vi.stubEnv('REPO_ROOT', root);
    // Compare the fixture records independently of the developer's Git history and claims.
    vi.spyOn(activeWork, 'resolveActiveWorkPath').mockReturnValue(path.join(root, 'test-no-claims'));
    vi.spyOn(gitInfo, 'getLastModifiedBatch').mockReturnValue(new Map());
    const tools = new Map();
    registerReadTools({ tool: (name: string, _desc: string, _opts: unknown, handler: unknown) => tools.set(name, handler) } as any);
    const read = async (name: string, params: object) => (await tools.get('canopytag_' + name)(params)).content[0].text;
    const report = await read('assess', { file: example, full: true });
    expect(report).toContain('Keep the old observations readable.');
    expect(report).toContain('No linked validation');
    expect(await read('assess', { file: example, review: 'completeness' })).toBe(
      formatReview(assess(readCanopy(manifest), { file: example }), 'completeness'));
    expect((await tools.get('canopytag_assess')({ file: example, review: 'validity', full: true })).isError).toBe(true);
    expect(await read('compare', { files: [example], assessment: true })).toContain('sample-input');
    expect(await read('health', {})).toContain('future-contract');
    expect(await read('health', { assessment: true })).toEqual(await read('health', {}));
    expect(await read('health', { ratings: true, all: true })).toContain('RATING COVERAGE');
    expect(await read('health', { unreviewed: true, all: true })).toContain('RATING COVERAGE');
    expect(await read('context', { file: example })).not.toContain('Quality scores');
    expect(await read('context', { file: example, ratings: true })).toContain('Quality scores');
    expect(await read('compare', { files: [example] })).not.toContain('QUALITY');
    expect(await read('compare', { files: [example], ratings: true })).toContain('10/20');
    for (const name of ['compare', 'health']) {
      const result = await tools.get('canopytag_' + name)({ files: [example], assessment: true, ratings: true });
      expect(result.isError).toBe(true);
    }
    expect((await tools.get('canopytag_assess')({ project: 'P' })).isError).toBe(true);
  });
});
