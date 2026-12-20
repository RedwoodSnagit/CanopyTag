import { describe, expect, it } from 'vitest';
import type { AgentManifestEntry, MergedFileRecord, ProjectSummary } from '../../shared/types';
import { buildManifestKinds, buildManifestPreview, buildTodoRows, countOpenTodoRows, filterManifestRowsByRecency, toManifestRow } from './TableView';

function entry(overrides: Partial<AgentManifestEntry> = {}): AgentManifestEntry {
  return {
    id: 'AM-001',
    file: 'src/auth.ts',
    createdAt: '2026-04-22T12:00:00.000Z',
    author: { role: 'agent', name: 'claude' },
    status: 'pending',
    ...overrides,
  };
}

describe('TableView manifest helpers', () => {
  it('builds a compact preview from staged fields', () => {
    const preview = buildManifestPreview(entry({
      headline: 'Updated metadata: summary, tags',
      proposal: { summary: 'Review token rotation guidance.', tags: ['auth'] },
      comment: 'Might be missing logout caveats.',
      todo: { text: 'Audit session invalidation' },
      followUps: ['tests/auth.test.ts', 'src/api.ts', 'docs/auth.md'],
      reviewNote: 'Human agreed with one caveat.',
    }));

    expect(preview).toContain('Updated metadata: summary, tags');
    expect(preview).toContain('Review token rotation guidance.');
    expect(preview).toContain('Comment: Might be missing logout caveats.');
    expect(preview).toContain('TODO: Audit session invalidation');
    expect(preview).toContain('Follow-ups: tests/auth.test.ts, src/api.ts +1');
    expect(preview).toContain('Review: Human agreed with one caveat.');
  });

  it('labels freshness signals as activity kinds', () => {
    const kinds = buildManifestKinds(entry({ suggestedFreshness: 'stale', applied: true, kind: 'annotate' }));
    const row = toManifestRow(entry({ suggestedFreshness: 'review-drift' }));

    expect(kinds).toContain('Applied');
    expect(kinds).toContain('Meta');
    expect(kinds).toContain('Stale');
    expect(row.kinds).toContain('Review Drift');
  });

  it('renders a project subject without fabricating a file path', () => {
    const row = toManifestRow(entry({
      file: undefined,
      projectId: 'PRJ-001',
      kind: 'project-update',
    }));
    expect(row.file).toBe('project:PRJ-001');
    expect(row.entry.file).toBeUndefined();
  });

  it('filters manifest rows by recency window', () => {
    const recent = toManifestRow(entry({ id: 'AM-001', createdAt: '2026-04-21T12:00:00.000Z' }));
    const older = toManifestRow(entry({ id: 'AM-002', createdAt: '2026-03-10T12:00:00.000Z' }));

    const rows = filterManifestRowsByRecency([recent, older], '30d', new Date('2026-04-23T12:00:00.000Z'));

    expect(rows).toEqual([recent]);
  });

  it('keeps older pending and unapplied staged entries in the review queue', () => {
    const pending = toManifestRow(entry({ id: 'AM-001', status: 'pending', createdAt: '2026-03-10T12:00:00.000Z' }));
    const migrated = toManifestRow(entry({ id: 'AM-002', status: 'agreed', applied: false, kind: 'suggestion' }));
    const applied = toManifestRow(entry({ id: 'AM-003', status: 'agreed', applied: true, kind: 'suggestion' }));
    expect(filterManifestRowsByRecency([pending, migrated, applied], 'pending')).toEqual([pending, migrated]);
  });

  it('aggregates project-owned TODOs with file TODOs without fabricating a file scope', () => {
    const fileTodo = {
      id: 'RT-001',
      text: 'File task',
      priority: 2 as const,
      status: 'open' as const,
      createdAt: '2026-08-20T00:00:00Z',
      createdBy: { role: 'human' as const, name: 'Owner' },
    };
    const file: MergedFileRecord = {
      path: 'src/file.ts',
      extension: '.ts',
      tags: [],
      todos: [{ ...fileTodo, aliases: ['RT-XAAAAAAAAAA'] }],
      featureId: 'search',
      comments: [],
      relatedFiles: [],
      openTodoCount: 1,
      projects: [],
    };
    const project: ProjectSummary = {
      project: {
        id: 'PRJ-001',
        name: 'Project context',
        status: 'active',
        featureIds: ['search', 'navigation'],
        todos: [{ ...fileTodo, id: 'RT-002', text: 'Project task' }],
        createdAt: '2026-08-20T00:00:00Z',
        createdBy: { role: 'human', name: 'Owner' },
      },
      fileCount: 1,
      todoCount: 1,
      openTodoCount: 1,
      readyTaskCount: 1,
      blockedTaskCount: 0,
      claimedTaskCount: 0,
      milestoneCount: 0,
    };

    const rows = buildTodoRows([file], [project]);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ todoId: 'RT-001', aliases: ['RT-XAAAAAAAAAA'], features: ['search'], filePath: 'src/file.ts', scopeKind: 'file' }),
      expect.objectContaining({ todoId: 'RT-002', features: ['search', 'navigation'], filePath: 'PRJ-001', scopeKind: 'project' }),
    ]));
    expect(countOpenTodoRows([
      ...rows,
      { ...rows[0], todoId: 'RT-003', status: 'deferred' },
      { ...rows[0], todoId: 'RT-004', status: 'done' },
    ])).toBe(2);
  });
});
