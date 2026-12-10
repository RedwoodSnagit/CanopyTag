import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { briefValue, checksFromFlags, parseCheckSpec } from '../../backend/lib/briefs.js';
import { readCanopy } from '../../backend/lib/canopy.js';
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

  it('refuses a brief over 60 words at write time and clears an empty one', () => {
    expect(briefValue(words(60))).toBe(words(60));
    expect(() => briefValue(words(61))).toThrow('61 words');
    expect(briefValue('  ')).toBeUndefined();
    expect(briefValue(null)).toBeUndefined();
  });
});

describe('check specs', () => {
  it('parses objective and subjective CLI specs', () => {
    expect(parseCheckSpec('objective|npm test -- --run|exit 0|src/cli')).toEqual({
      kind: 'objective', run: 'npm test -- --run', pass: 'exit 0', scope: 'src/cli',
    });
    expect(parseCheckSpec('objective|npm run build|exit 0')).toEqual({ kind: 'objective', run: 'npm run build', pass: 'exit 0' });
    expect(parseCheckSpec('subjective|docs/style.md|review sheet|design-reviewer')).toEqual({
      kind: 'subjective', principles: 'docs/style.md', audit: 'review sheet', judge: 'design-reviewer',
    });
  });

  it('rejects malformed specs and a judge that is not a role', () => {
    expect(() => parseCheckSpec('objective|npm test')).toThrow('objective|run|pass');
    expect(() => parseCheckSpec('manual|x|y|z')).toThrow('--checks-json');
    expect(() => parseCheckSpec('subjective|docs/style.md|sheet|Pat Smith')).toThrow('role token');
  });

  it('takes JSON for commands containing a pipe, but not both forms at once', () => {
    expect(checksFromFlags(undefined, '[{"kind":"objective","run":"rg -n foo | wc -l","pass":"0"}]')).toEqual([
      { kind: 'objective', run: 'rg -n foo | wc -l', pass: '0' },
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

    expect(() => handleUpdateTodo(canopyPath, { id: fileTodoId, brief: words(61), agent_name: 'Test Model' })).toThrow('61 words');

    handleAddProject(canopyPath, { id: 'PRJ-001', name: 'Briefs', agent_name: 'Test Model' });
    handleAddTodo(canopyPath, { project: 'PRJ-001', text: 'Task', priority: 2, agent_name: 'Test Model' });
    const taskId = readCanopy(canopyPath).projects!['PRJ-001'].todos![0].id;
    handleUpdateTodo(canopyPath, {
      id: taskId,
      checks: [{ kind: 'subjective', principles: 'docs/style.md', audit: 'rubric', judge: 'owner' }],
      agent_name: 'Test Model',
    });
    expect(readCanopy(canopyPath).projects!['PRJ-001'].todos![0].checks).toEqual([
      { kind: 'subjective', principles: 'docs/style.md', audit: 'rubric', judge: 'owner' },
    ]);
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
    expect(detail).toContain('obj   npm run build -> exit 0  [src/]');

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
        long: { name: 'Long', brief: `${words(61)} docs/x.md` },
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
