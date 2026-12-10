import type { Canopy, Task } from '../../shared/types.js';
import type { GlanceClaim } from '../glance.js';
import type { PullRequestRecord } from '../status.js';

export const NOW = new Date('2026-12-10T18:00:00Z');
export const day = (offset: number) => new Date(NOW.getTime() + offset * 86_400_000).toISOString();

export function task(id: string, text: string, extra: Partial<Task> = {}): Task {
  return { id, text, priority: 2, status: 'open', createdAt: day(-3), createdBy: 'human', ...extra };
}

/** Two active projects, one quiet one, file TODOs, and pull requests in every state. */
export function glanceFixture(): { canopy: Canopy; pullRequests: PullRequestRecord[]; claims: GlanceClaim[] } {
  const canopy: Canopy = {
    version: 1, repoRoot: '', lastModifiedAt: day(0), features: {},
    files: {
      'src/importer.py': { todos: [task('DT-010', 'Reject malformed observation rows', { priority: 1 })] },
      'docs/guide.md': { todos: [task('DT-011', 'Explain the confidence field', { createdAt: day(-60) })] },
    },
    projects: {
      'PRJ-001': {
        id: 'PRJ-001', name: 'Species import', status: 'active', createdAt: day(-40), createdBy: 'human',
        stateLine: { outcome: 'Import validated observations', health: 'on_track', updatedAt: day(-2), updatedBy: 'human' },
        todos: [
          task('RT-001', 'Parse the import file format'),
          task('RT-002', 'Validate confidence scores', { status: 'in_progress' }),
          task('RT-003', 'Choose the duplicate policy', { openQuestions: ['Keep the first or the latest row?'] }),
          task('RT-004', 'Document the import command', { status: 'done', completedAt: day(-1),
            receipts: [{ id: 'AR-1', kind: 'commit', outcome: 'recorded', summary: 'Docs', actor: 'human', recordedAt: day(-1),
              resources: [{ kind: 'commit', role: 'implements', ref: '3f9c2e1aa' }] }] }),
          task('RT-005', 'Add a sample import fixture', { priority: 1 }),
        ],
      },
      'PRJ-002': {
        id: 'PRJ-002', name: 'Habitat report', status: 'active', createdAt: day(-40), createdBy: 'human',
        todos: [task('RT-020', 'Weight invasive pressure'), task('RT-021', 'Render the report as Markdown')],
      },
      'PRJ-003': {
        id: 'PRJ-003', name: 'Old onboarding', status: 'active', createdAt: day(-90), createdBy: 'human',
        todos: [task('RT-030', 'Refresh screenshots', { createdAt: day(-80) })],
      },
    },
  };
  const pullRequests: PullRequestRecord[] = [
    { number: 41, title: 'Parse import files', state: 'MERGED', mergedAt: day(-2), body: 'Closes: RT-001\nTracks: PRJ-001' },
    { number: 42, title: 'Confidence validation, part 1', state: 'MERGED', mergedAt: day(-1), body: 'Tracks: RT-002 · PRJ-001' },
    { number: 43, title: 'Confidence validation, part 2', state: 'OPEN', isDraft: true, body: 'Tracks: RT-002 · PRJ-001' },
    { number: 44, title: 'Markdown report', state: 'OPEN', body: 'Tracks: RT-021 · PRJ-002' },
    { number: 45, title: 'Cleanup', state: 'OPEN', body: 'Tracks: RT-099 · PRJ-009' },
    { number: 46, title: 'Typo fix', state: 'MERGED', mergedAt: day(-3), body: 'No tracking line.' },
    { number: 47, title: 'Weighting', state: 'MERGED', mergedAt: day(-1), body: 'Tracks: RT-020 · PRJ-001' },
  ];
  const claims: GlanceClaim[] = [
    { id: 'c1', owner: 'agent-a', summary: 'Draft #44 Markdown report', expiresAt: day(0.2), source: 'log', where: 'wt-report' },
    { id: 'c2', owner: 'agent-b', summary: 'Spike on RT-005 fixtures, UTF-8 safe', expiresAt: day(0.1), source: 'log' },
  ];
  return { canopy, pullRequests, claims };
}

