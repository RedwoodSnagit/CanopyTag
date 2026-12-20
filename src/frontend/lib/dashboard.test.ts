import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mergeFileRecord } from '../../backend/lib/merge';
import type { ActionReceipt, Project, ProjectSummary, Task } from '../../shared/types';
import { dashboardEntries, dashboardLists, type Filters } from './dashboard';
import { questionHints } from '../../shared/topics';

const todo: Task = {
  id: 'T-7', text: 'Confirm format', status: 'open', tags: ['format'],
  createdBy: 'agent', createdAt: '2026-01-01', priority: 2,
};
const decision: ActionReceipt = {
  id: 'R-1', kind: 'decision', outcome: 'recorded', summary: 'Format chosen',
  recordedAt: '2026-01-02', actor: 'agent', decision: {
    question: 'What format?', choice: 'Plain text', words: 'Save plain text.',
    answeredBy: 'Reviewer', answeredAt: '2026-01-01',
  },
};
const project: Project = {
  id: 'PRJ-1', name: 'Import', status: 'paused', files: ['source.ts', 'docs.md'],
  createdAt: '2026-01-01', createdBy: 'agent', featureIds: ['import'], openQuestions: ['When?'],
  todos: [{ ...todo, aliases: ['OLD-007'], priority: 1, openQuestions: ['What type?'] }],
};
const summary: ProjectSummary = {
  project, fileCount: 2, todoCount: 1, openTodoCount: 1, readyTaskCount: 0,
  blockedTaskCount: 0, claimedTaskCount: 0, milestoneCount: 0,
};
const files = [
  mergeFileRecord('source.ts', undefined, { featureId: 'import', tags: ['file'], todos: [
    { ...todo, status: 'in_progress' },
    { ...todo, id: 'T-8', status: 'done', receipts: [decision, { ...decision, kind: 'review', id: 'R-2' }] },
    { ...todo, id: 'T-9', status: 'deferred' },
    { ...todo, id: 'T-10', status: 'dismissed' },
  ] }, { p: project }),
  mergeFileRecord('docs.md', undefined, { tags: ['file-format'], lastReviewed: '2026-01-02' }, { p: project }),
];
const entries = dashboardEntries(files, { import: { name: 'Import', openQuestions: ['Which source?'] } }, [summary]);
const lists = (filters: Partial<Filters> = {}) =>
  dashboardLists(entries, { query: '', priority: '', feature: '', unreviewed: false, ...filters });

describe('repository overview', () => {
  it('keeps matching IDs with different owners and never counts inherited work twice', () => {
    expect(lists().Work.map(r => r.source)).toEqual(['PRJ-1', 'source.ts']);
    expect(lists().Work[0].project?.status).toBe('paused');
    expect(new Set(entries.map(e => e.key)).size).toBe(entries.length);
    expect(lists({ priority: '2' }).Work.map(e => e.source)).toEqual(['source.ts']);
    expect(lists({ history: true }).Work.map(e => e.task?.status))
      .toEqual(['open', 'in_progress', 'done', 'deferred', 'dismissed']);
    expect(lists({ query: 'old-007' }).Work.map(e => e.source)).toEqual(['PRJ-1']);
  });

  it('keeps explicit owner questions separate from human answers and other receipts', () => {
    expect(lists().Questions.map(r => r.title)).toEqual(['When?', 'What type?', 'Which source?']);
    expect(lists({ query: 'plain reviewer' }).Decisions.map(r => r.receipt)).toEqual([decision]);
    expect(lists({ feature: 'other' }).Questions).toEqual([]);
    expect(lists({ feature: 'import' }).Work).toHaveLength(2);
  });

  it('follows exact task references and tags without including unrelated siblings', () => {
    const rows = dashboardEntries(files, { import: { name: 'Import' } }, [{
      ...summary, project: { ...project, featureIds: [], todos: [
        { ...todo, resources: [{ kind: 'file', role: 'reference', ref: 'source.ts' }] },
        { ...todo, id: 'T-8', tags: ['import'] },
        { ...todo, id: 'T-9', resources: [{ kind: 'command', role: 'reference', ref: 'source.ts' }] },
      ] },
    }]);
    const scoped = dashboardLists(rows, { feature: 'import', query: 'PRJ-1', priority: '', unreviewed: false });
    expect(scoped.Work.map(row => row.task?.id)).toEqual(['T-7', 'T-8']);
    expect(scoped.Work[0].linkedFiles.map(f => f.path)).toEqual(['source.ts']);
    expect(questionHints('Import new file formats?', ['new'], tag => tag === 'import',
      ['import', 'new', 'file_formats', 'format'], tag => [tag])).toEqual([{ file: 'file_formats', tags: ['file_formats'] }]);
  });

  it('uses exact tags, preserves path context and does not infer drift from missing dates', () => {
    expect(lists({ query: '#FILE' }).Files.map(r => r.source)).toEqual(['source.ts']);
    expect(lists({ query: '#format source.ts' }).Work).toHaveLength(1);
    expect(lists({ unreviewed: true }).Files.map(r => r.source)).toEqual(['source.ts']);
    expect(lists({ feature: 'import' }).Files).toHaveLength(1);
    expect(dashboardEntries([], {}, [])).toEqual([]);
  });

  it('keeps the screen catalogue aligned with component additions and removals', () => {
    const catalogue = readFileSync(new URL('../../../docs/dashboard.md', import.meta.url), 'utf8');
    const linked = [...catalogue.matchAll(/\(\.\.\/src\/frontend\/components\/([\w-]+\.tsx)\)/g)].map(m => m[1]);
    const components = readdirSync(new URL('../components/', import.meta.url))
      .filter(name => name.endsWith('.tsx') && !name.endsWith('.test.tsx'));
    expect([...new Set(linked)].sort()).toEqual(components.sort());
  });
});
