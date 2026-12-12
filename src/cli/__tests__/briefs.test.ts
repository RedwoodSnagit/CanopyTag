import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { briefValue, briefWarnings, checksFromFlags, parseCheckSpec } from '../../backend/lib/briefs.js';
import { readCanopy, writeCanopy } from '../../backend/lib/canopy.js';
import { handleAddProject, handleAddTodo, handleUpdateProject, handleUpdateTodo } from '../../mcp/tools/writes.js';
import { briefedMarker, briefHasPointer, countBriefWords, formatCheck } from '../../shared/briefs.js';
import { camelToSnake, snakeToCamel } from '../../shared/case-transform.js';
import type { Canopy } from '../../shared/types.js';
import { buildContext } from '../context.js';
import { inspectCanopyDoctor } from '../doctor.js';
import { buildProjectDetail } from '../projects.js';
import { applyClears } from '../todos.js';

const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(' ');

describe('brief word count', () => {
  it('counts link text, not link targets, and treats a path or URL as one word', () => {
    expect(countBriefWords('Start at [the architecture](docs/a/very/long/architecture.md#data-flow).')).toBe(4);
    expect(countBriefWords('See docs/architecture.md and https://example.com/x/y — then run `npm test`.')).toBe(8);
    expect(countBriefWords('- · —')).toBe(0);
  });

  it('knows whether a brief routes anywhere', () => {
    expect(briefHasPointer('Read [notes](docs/notes.md).')).toBe(true);
    expect(briefHasPointer('Thresholds live in src/config.py.')).toBe(true);
    expect(briefHasPointer('See README.md first.')).toBe(true);
    expect(briefHasPointer('This area is about scoring habitats well.')).toBe(false);
  });

  it('keeps a brief over the 100-word guide, warns about it, and clears an empty one', () => {
    expect(briefValue(words(101))).toBe(words(101));
    expect(briefWarnings(words(100))).toEqual([]);
    expect(briefWarnings(words(101))).toEqual(['Warning: Brief is 101 words, over the 100-word guide; move the detail into a document and link to it.']);
    expect(briefValue('  ')).toBeUndefined();
    expect(briefValue(null)).toBeUndefined();
  });
});

describe('check specs', () => {
  it('parses objective and subjective CLI specs', () => {
    expect(parseCheckSpec('objective|npm test -- --run|exit 0|src/cli')).toEqual({
      kind: 'objective', run: 'npm test -- --run', pass: 'exit 0', scope: 'src/cli', label: 'npm-test-run',
    });
    expect(parseCheckSpec('objective|npm run build|exit 0')).toEqual({ kind: 'objective', run: 'npm run build', pass: 'exit 0', label: 'npm-run-build' });
    expect(parseCheckSpec('subjective|docs/style.md|review sheet|design-reviewer')).toEqual({
      kind: 'subjective', principles: 'docs/style.md', audit: 'review sheet', judge: 'design-reviewer', label: 'docs-style-md',
    });
    expect(parseCheckSpec('build: objective|npm run build|exit 0')).toEqual({ kind: 'objective', run: 'npm run build', pass: 'exit 0', label: 'build' });
  });

  it('labels each check from its content, never its position', () => {
    const a = 'objective|npx vitest run src/a.test.ts|exit 0';
    const b = 'objective|npx vitest run src/b.test.ts|exit 0';
    const labels = (specs: string[]) => Object.fromEntries(checksFromFlags(specs, undefined)!.map(check => [(check as { run: string }).run, check.label]));
    const forward = labels([a, b, 'lint: objective|npm run lint|exit 0']);
    expect(labels([b, a, 'lint: objective|npm run lint|exit 0'])).toEqual(forward);
    expect(forward['npx vitest run src/a.test.ts']).toMatch(/^npx-vitest-run-src-[0-9a-f]{6}$/);
    expect(forward['npx vitest run src/a.test.ts']).not.toBe(forward['npx vitest run src/b.test.ts']);
    expect(forward['npm run lint']).toBe('lint');
    expect(labels(['objective|npm test|exit 0'])).toEqual({ 'npm test': 'npm-test' });
    expect(() => checksFromFlags(['a: objective|x|y', 'A: objective|z|w'], undefined)).toThrow('Two checks share the label "a"');
  });

  it('rejects malformed specs and a judge that is not a role', () => {
    expect(() => parseCheckSpec('objective|npm test')).toThrow('objective|run|pass');
    expect(() => parseCheckSpec('manual|x|y|z')).toThrow('--checks-json');
    expect(() => parseCheckSpec('subjective|docs/style.md|sheet|Pat Smith')).toThrow('role token');
  });

  it('takes JSON for commands containing a pipe, but not both forms at once', () => {
    expect(checksFromFlags(undefined, '[{"kind":"objective","run":"rg -n foo | wc -l","pass":"0"}]')).toEqual([
      { kind: 'objective', run: 'rg -n foo | wc -l', pass: '0', label: 'rg-n-foo-wc' },
    ]);
    expect(() => checksFromFlags(['objective|a|b'], '[]')).toThrow('not both');
    expect(() => checksFromFlags(undefined, '{"kind":"objective"}')).toThrow('JSON array');
    expect(checksFromFlags(undefined, undefined)).toBeUndefined();
  });

  it('formats one line per check and a list marker', () => {
    expect(formatCheck({ kind: 'objective', run: 'npm test', pass: 'exit 0', scope: 'src/' })).toBe('obj   npm test -> exit 0  [src/]');
    expect(formatCheck({ kind: 'subjective', principles: 'docs/p.md', audit: 'rubric', judge: 'owner', label: 'fit' }))
      .toBe('subj  fit: docs/p.md · audit: rubric · judge: owner');
    expect(briefedMarker({ brief: 'x', checks: [{ kind: 'objective', run: 'a', pass: 'b' }] })).toBe(' [brief · 1 check]');
    expect(briefedMarker({})).toBe('');
  });

  it('round-trips through the snake_case transform unchanged', () => {
    const record = { brief: 'See docs/a.md.', checks: [{ kind: 'objective', run: 'npm test', pass: 'exit 0', scope: 'src/' }] };
    expect(snakeToCamel(camelToSnake(record))).toEqual(record);
  });

  it('clears brief to null and checks to an empty list', () => {
    expect(applyClears({}, ['brief', 'checks'])).toEqual({ brief: null, checks: [] });
  });
});

describe('brief and checks writes', () => {
  let tmpDir: string;
  let canopyPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-briefs-'));
    fs.mkdirSync(path.join(tmpDir, 'canopytag'));
    canopyPath = path.join(tmpDir, 'canopytag', 'canopy.json');
    fs.writeFileSync(canopyPath, JSON.stringify({
      version: 1, repo_root: '', last_modified_at: '2026-12-01T00:00:00Z',
      files: { 'src/a.ts': { summary: 'A', todos: [] } }, features: {},
    }));
  });
  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  it('sets, replaces, and clears brief and checks on a file TODO and a project TODO', () => {
    handleAddTodo(canopyPath, { file: 'src/a.ts', text: 'Fix A', priority: 2, agent_name: 'Test Model' });
    const fileTodoId = readCanopy(canopyPath).files['src/a.ts'].todos![0].id;
    handleUpdateTodo(canopyPath, {
      id: fileTodoId, brief: 'Read docs/a.md.', checks: [{ kind: 'objective', run: 'npm test', pass: 'exit 0' }], agent_name: 'Test Model',
    });
    expect(readCanopy(canopyPath).files['src/a.ts'].todos![0]).toMatchObject({
      brief: 'Read docs/a.md.', checks: [{ kind: 'objective', run: 'npm test', pass: 'exit 0' }],
    });
    expect(fs.readFileSync(canopyPath, 'utf-8')).toContain('"brief"');

    handleUpdateTodo(canopyPath, { id: fileTodoId, brief: null, checks: [], agent_name: 'Test Model' });
    const cleared = readCanopy(canopyPath).files['src/a.ts'].todos![0];
    expect(cleared.brief).toBeUndefined();
    expect(cleared.checks).toBeUndefined();

    const long = handleUpdateTodo(canopyPath, { id: fileTodoId, brief: `${words(101)} docs/a.md`, agent_name: 'Test Model' });
    expect(long).toContain('Warning: Brief is 102 words, over the 100-word guide');
    expect(readCanopy(canopyPath).files['src/a.ts'].todos![0].brief).toContain('word100');

    handleAddProject(canopyPath, { id: 'PRJ-001', name: 'Briefs', agent_name: 'Test Model' });
    handleAddTodo(canopyPath, { project: 'PRJ-001', text: 'Task', priority: 2, agent_name: 'Test Model' });
    const taskId = readCanopy(canopyPath).projects!['PRJ-001'].todos![0].id;
    handleUpdateTodo(canopyPath, {
      id: taskId,
      checks: [{ kind: 'subjective', principles: 'docs/style.md', audit: 'rubric', judge: 'owner' }],
      agent_name: 'Test Model',
    });
    expect(readCanopy(canopyPath).projects!['PRJ-001'].todos![0].checks).toEqual([
      { kind: 'subjective', principles: 'docs/style.md', audit: 'rubric', judge: 'owner', label: 'docs-style-md' },
    ]);
  });

  it('records receipts on a file TODO and validation receipts that name a check', () => {
    handleAddTodo(canopyPath, { file: 'src/a.ts', text: 'Fix A', priority: 2, agent_name: 'Test Model' });
    const id = readCanopy(canopyPath).files['src/a.ts'].todos![0].id;
    handleUpdateTodo(canopyPath, {
      id, checks: [
        { kind: 'objective', run: 'npm test', pass: 'exit 0', label: 'tests' },
        { kind: 'subjective', principles: 'docs/style.md', audit: 'rubric', judge: 'owner' },
      ], agent_name: 'Test Model',
    });
    handleUpdateTodo(canopyPath, { id, pr: '#12', agent_name: 'Test Model' });
    handleUpdateTodo(canopyPath, { id, pr: '#12', validates: 'Tests', agent_name: 'Test Model' });
    handleUpdateTodo(canopyPath, { id, pr: '#12', validates: 'tests', agent_name: 'Test Model' });  // same evidence again: no new receipt
    handleUpdateTodo(canopyPath, { id, validates: 'check 2', receipt: 'Style review passed', agent_name: 'Test Model' });

    const todo = readCanopy(canopyPath).files['src/a.ts'].todos![0];
    expect(todo.receipts!.map(({ kind, outcome, summary, check, resources }) => ({ kind, outcome, summary, check, resources }))).toEqual([
      { kind: 'change', outcome: 'recorded', summary: 'Linked pull request #12', check: undefined,
        resources: [{ kind: 'pull_request', role: 'implements', ref: '#12' }] },
      { kind: 'validation', outcome: 'passed', summary: '#12 validates tests', check: 'tests',
        resources: [{ kind: 'pull_request', role: 'validates', ref: '#12' }] },
      { kind: 'validation', outcome: 'passed', summary: 'Style review passed', check: 'docs-style-md', resources: undefined },
    ]);
    expect(() => handleUpdateTodo(canopyPath, { id, validates: 'lint', agent_name: 'Test Model' }))
      .toThrow('has no check "lint". Its checks: tests, docs-style-md.');

    let detail = buildContext(readCanopy(canopyPath), { file: 'src/a.ts' });
    expect(detail).toContain('obj   tests: npm test -> exit 0  [validated: #12]');
    expect(detail).toContain('subj  docs-style-md: docs/style.md · audit: rubric · judge: owner  [validated: recorded]');

    // Reordered, each receipt still names the check it validated.
    const [first, second] = readCanopy(canopyPath).files['src/a.ts'].todos![0].checks!;
    handleUpdateTodo(canopyPath, { id, checks: [second, first], agent_name: 'Test Model' });
    detail = buildContext(readCanopy(canopyPath), { file: 'src/a.ts' });
    expect(detail).toContain('obj   tests: npm test -> exit 0  [validated: #12]');
    expect(detail).toContain('subj  docs-style-md: docs/style.md · audit: rubric · judge: owner  [validated: recorded]');
  });

  it('keeps the evidence on its check when two similar checks are swapped or a third is added', () => {
    handleAddTodo(canopyPath, { file: 'src/a.ts', text: 'Fix A', priority: 2, agent_name: 'Test Model' });
    const id = readCanopy(canopyPath).files['src/a.ts'].todos![0].id;
    const vitest = (file: string) => ({ kind: 'objective' as const, run: `npx vitest run ${file}`, pass: 'exit 0' });
    const validated = () => {
      const detail = buildContext(readCanopy(canopyPath), { file: 'src/a.ts' });
      return detail.split('\n').filter(line => line.includes('[validated')).map(line => line.trim());
    };
    handleUpdateTodo(canopyPath, { id, checks: [vitest('src/a.test.ts')], agent_name: 'Test Model' });
    handleUpdateTodo(canopyPath, { id, validates: '1', receipt: 'a passes', agent_name: 'Test Model' });
    // A second, similar check: the validated one keeps its stored label.
    handleUpdateTodo(canopyPath, { id, checks: [vitest('src/a.test.ts'), vitest('src/b.test.ts')], agent_name: 'Test Model' });
    expect(validated()).toEqual([expect.stringContaining('npx vitest run src/a.test.ts')]);
    // Swapped, as a CLI user re-sending --check in another order would.
    handleUpdateTodo(canopyPath, { id, checks: [vitest('src/b.test.ts'), vitest('src/a.test.ts')], agent_name: 'Test Model' });
    expect(validated()).toEqual([expect.stringContaining('npx vitest run src/a.test.ts')]);
    handleUpdateTodo(canopyPath, { id, validates: '1', receipt: 'b passes', agent_name: 'Test Model' });
    handleUpdateTodo(canopyPath, { id, checks: [vitest('src/a.test.ts'), vitest('src/b.test.ts')], agent_name: 'Test Model' });
    const todo = readCanopy(canopyPath).files['src/a.ts'].todos![0];
    const labelOf = (file: string) => todo.checks!.find(check => (check as { run: string }).run.endsWith(file))!.label;
    expect(todo.receipts!.filter(receipt => receipt.check).map(receipt => [receipt.summary, receipt.check]))
      .toEqual([['a passes', labelOf('a.test.ts')], ['b passes', labelOf('b.test.ts')]]);
  });

  it('labels an older unlabelled list when a check is validated by number', () => {
    handleAddTodo(canopyPath, { file: 'src/a.ts', text: 'Fix A', priority: 2, agent_name: 'Test Model' });
    const stored = readCanopy(canopyPath);
    const todo = stored.files['src/a.ts'].todos![0];
    todo.checks = [{ kind: 'objective', run: 'npm test', pass: 'exit 0' }, { kind: 'objective', run: 'npm run lint', pass: 'exit 0' }];
    writeCanopy(canopyPath, stored);
    handleUpdateTodo(canopyPath, { id: todo.id, validates: '2', receipt: 'Lint clean', agent_name: 'Test Model' });
    const after = readCanopy(canopyPath).files['src/a.ts'].todos![0];
    expect(after.checks!.map(check => check.label)).toEqual(['npm-test', 'npm-run-lint']);
    expect(after.receipts!.at(-1)).toMatchObject({ check: 'npm-run-lint' });
  });

  it('rewrites receipts that name a check by number to its label when the list is labelled', () => {
    handleAddTodo(canopyPath, { file: 'src/a.ts', text: 'Fix A', priority: 2, agent_name: 'Test Model' });
    const stored = readCanopy(canopyPath);
    const todo = stored.files['src/a.ts'].todos![0];
    const test = { kind: 'objective' as const, run: 'npm test', pass: 'exit 0' };
    const lint = { kind: 'objective' as const, run: 'npm run lint', pass: 'exit 0' };
    todo.checks = [test, lint];
    todo.receipts = [{ id: 'AR-1', kind: 'validation', outcome: 'passed', summary: 'tests pass', check: '1',
      actor: { kind: 'human', name: 'Dana' }, recordedAt: '2026-12-01T00:00:00Z' } as never];
    writeCanopy(canopyPath, stored);
    handleUpdateTodo(canopyPath, { id: todo.id, checks: [lint, test], agent_name: 'Test Model' });
    const after = readCanopy(canopyPath).files['src/a.ts'].todos![0];
    expect(after.receipts![0]).toMatchObject({ check: 'npm-test' });
    expect(buildContext(readCanopy(canopyPath), { file: 'src/a.ts' })).toContain('obj   npm-test: npm test -> exit 0  [validated: recorded]');
    expect(buildContext(readCanopy(canopyPath), { file: 'src/a.ts' })).not.toContain('npm-run-lint: npm run lint -> exit 0  [validated');
  });

  it('sets and clears brief and checks on a project, and shows them in project detail', () => {
    handleAddProject(canopyPath, { id: 'PRJ-001', name: 'Briefs', agent_name: 'Test Model' });
    handleUpdateProject(canopyPath, {
      project: 'PRJ-001',
      brief: 'Plan: [design](docs/design.md).',
      checks: [{ kind: 'objective', run: 'npm run build', pass: 'exit 0', scope: 'src/' }],
      agent_name: 'Test Model',
    });
    const detail = buildProjectDetail(readCanopy(canopyPath), 'PRJ-001');
    expect(detail).toContain('Brief: Plan: [design](docs/design.md).');
    expect(detail).toContain('obj   npm-run-build: npm run build -> exit 0  [src/]');

    expect(() => handleUpdateProject(canopyPath, {
      project: 'PRJ-001', checks: [{ kind: 'subjective', principles: 'p.md', audit: 'a', judge: 'Pat' }], agent_name: 'Test Model',
    })).toThrow('role token');
    handleUpdateProject(canopyPath, { project: 'PRJ-001', brief: null, checks: [], agent_name: 'Test Model' });
    const project = readCanopy(canopyPath).projects!['PRJ-001'];
    expect(project.brief).toBeUndefined();
    expect(project.checks).toBeUndefined();
  });
});

function canopyWith(overrides: Partial<Canopy>): Canopy {
  return { version: 1, repoRoot: '', lastModifiedAt: '2026-12-01T00:00:00Z', files: {}, features: {}, ...overrides };
}

describe('doctor on briefs and checks', () => {
  it('reports long briefs, malformed checks, name-like judges, unsafe and missing paths, and duplicates', () => {
    const canopy = canopyWith({
      features: {
        good: {
          name: 'Good', brief: 'Start at [design](docs/design.md).',
          checks: [
            { kind: 'objective', run: 'npm test', pass: 'exit 0' },
            { kind: 'subjective', principles: 'docs/design.md#rules', audit: 'docs/review-sheet.md', judge: 'design-reviewer' },
          ],
        },
        long: { name: 'Long', brief: `${words(101)} docs/x.md` },
      },
      directories: {
        src: {
          brief: 'Code lives here.',
          checks: [
            { kind: 'objective', run: 'npm test' } as never,
            { kind: 'subjective', principles: '../outside.md', audit: 'sheet', judge: 'Pat Smith' },
            { kind: 'subjective', principles: 'docs/gone.md', audit: 'review/missing.md', judge: 'owner' },
            { kind: 'manual' } as never,
          ],
        },
      },
      files: {
        'src/a.ts': {
          todos: [{
            id: 'RT-001', text: 'A', priority: 3, status: 'open', createdAt: '2026-12-01T00:00:00Z', createdBy: 'human',
            brief: '   ',
            checks: [
              { kind: 'objective', run: 'npm test', pass: 'exit 0', scope: 'src/' },
              { kind: 'objective', run: 'npm test', pass: 'all green', scope: 'src/' },
            ],
          }],
        },
      },
    });
    const report = inspectCanopyDoctor(canopy, { repoFiles: new Set(['src/a.ts', 'docs/design.md', 'docs/review-sheet.md']), issueLimit: 500 });
    const codes = (filter: string) => report.issues.filter(issue => issue.path === filter).map(issue => issue.code).sort();

    expect(codes('good')).toEqual([]);
    expect(codes('long')).toEqual(['brief-too-long']);
    expect(codes('src')).toEqual([
      'brief-without-pointer', 'invalid-check', 'invalid-check-judge', 'invalid-objective-check',
      'missing-check-audit', 'missing-check-principles', 'unsafe-check-path',
    ]);
    expect(codes('src/a.ts')).toEqual(['duplicate-check', 'empty-brief']);
    expect(report.issues.find(issue => issue.code === 'invalid-check')?.severity).toBe('error');
    expect(report.issues.find(issue => issue.code === 'brief-too-long')?.severity).toBe('warning');
    expect(report.issues.find(issue => issue.code === 'brief-too-long')?.message)
      .toBe('Feature long: Brief is 102 words, over the 100-word guide; move the detail into a document and link to it.');
  });

  it('warns when a receipt validates a check the TODO no longer has, and suggests moving acceptance into checks', () => {
    const todo = (id: string, extra: object) => ({
      id, text: id, priority: 3 as const, status: 'open' as const, createdAt: '2026-12-01T00:00:00Z', createdBy: 'human' as const, ...extra,
    });
    const receipt = (check: string) => ({
      id: `AR-${check}`, kind: 'validation' as const, outcome: 'passed' as const, summary: 's', actor: 'human' as const,
      recordedAt: '2026-12-01T00:00:00Z', check,
    });
    const canopy = canopyWith({
      files: {
        'src/a.ts': {
          todos: [todo('RT-001', {
            checks: [{ kind: 'objective', run: 'npm test', pass: 'exit 0', label: 'tests' }, { kind: 'objective', run: 'npm run build', pass: 'exit 0' }],
            receipts: [receipt('tests'), receipt('2'), receipt('lint')],
          })],
        },
      },
      projects: {
        'PRJ-001': {
          id: 'PRJ-001', name: 'P', status: 'active', createdAt: '2026-12-01T00:00:00Z', createdBy: 'human',
          todos: [
            todo('RT-002', { acceptance: ['works'] }),
            todo('RT-003', { acceptance: ['done right'], status: 'done', completedAt: '2026-12-02T00:00:00Z' }),
          ],
        },
      },
    });
    const report = inspectCanopyDoctor(canopy, { repoFiles: new Set(['src/a.ts']), issueLimit: 500 });
    const missing = report.issues.filter(issue => issue.code === 'receipt-check-missing');
    expect(missing.map(issue => issue.message)).toEqual(['TODO RT-001 receipt AR-lint validates check "lint", which the TODO no longer has.']);
    const acceptance = report.issues.filter(issue => issue.code === 'acceptance-to-checks');
    expect(acceptance).toHaveLength(1);
    expect(acceptance[0]).toMatchObject({ severity: 'warning', path: 'PRJ-001' });
    expect(acceptance[0].message).toContain('1 open TODO keeps acceptance criteria (RT-002)');
  });
});

describe('context with briefs', () => {
  const canopy = canopyWith({
    features: { core: { name: 'Core', brief: 'Start at [core](docs/core.md).' } },
    directories: { src: { summary: 'Code', brief: 'Read docs/arch.md first.', checks: [{ kind: 'objective', run: 'npm test', pass: 'exit 0' }] } },
    files: {
      'src/a.ts': { featureId: 'core', summary: 'A' },
      'src/b.ts': { featureId: 'core', summary: 'B' },
    },
  });

  it('shows a shared feature or area brief once, at its first file', () => {
    const text = buildContext(canopy, { files: ['src/a.ts', 'src/b.ts'] });
    expect(text.match(/Feature core: Start at/g)).toHaveLength(1);
    expect(text.match(/Area src\/ \(1 check\): Read docs\/arch.md first\./g)).toHaveLength(1);
  });

  it('routes an unannotated path to its area brief', () => {
    expect(buildContext(canopy, { file: 'src/new.ts' })).toContain('Area src/ (1 check): Read docs/arch.md first.');
  });
});
