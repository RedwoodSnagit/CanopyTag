import { describe, it, expect } from 'vitest';
import { buildTodoHistory, collectTodos } from '../todos';
import { createTodo, archiveTodo, commentFollowUps, restoreTodo, todoUpdateSchema, updateTodo } from '../../backend/lib/todos';
import { filterFiles } from '../shared';
import type { Canopy } from '../../shared/types';

const TEST_CANOPY: Canopy = {
  version: 1,
  repoRoot: '.',
  lastModifiedAt: '2026-03-27T12:00:00Z',
  files: {
    'src/main.ts': {
      featureId: 'core',
      authorityLevel: 'specification',
      tags: ['core'],
      todos: [
        {
          id: 'RT-001',
          text: 'Add error handling',
          priority: 1,
          difficulty: 3,
          status: 'open',
          tags: ['reliability'],
          createdAt: '2026-03-20T10:00:00Z',
          createdBy: { role: 'human', name: 'jeff' },
        },
        {
          id: 'RT-002',
          text: 'Done task',
          priority: 3,
          status: 'done',
          tags: [],
          createdAt: '2026-03-19T10:00:00Z',
          completedAt: '2026-03-21T10:00:00Z',
          createdBy: { role: 'agent', name: 'claude' },
        },
      ],
    },
    'src/utils.ts': {
      featureId: 'core',
      tags: ['utilities'],
      todos: [
        {
          id: 'RT-003',
          text: 'Refactor validation',
          priority: 3,
          difficulty: 2,
          status: 'open',
          tags: ['refactor'],
          createdAt: '2026-03-21T10:00:00Z',
          createdBy: { role: 'agent', name: 'claude' },
        },
      ],
    },
    'docs/readme.md': {
      featureId: 'docs',
      tags: ['docs'],
      todos: [
        {
          id: 'RT-004',
          text: 'Update install instructions',
          priority: 2,
          difficulty: 1,
          status: 'in_progress',
          tags: ['docs', 'release-blocker'],
          createdAt: '2026-03-22T10:00:00Z',
          createdBy: { role: 'human', name: 'jeff' },
        },
      ],
    },
    'src/config.ts': {
      tags: ['config'],
    },
  },
  features: {
    core: { name: 'Core Engine' },
    docs: { name: 'Documentation' },
  },
};

describe('TODO history and evidence', () => {
  it.each(['file', 'project'] as const)('dismisses, archives and reopens a %s TODO', (scope) => {
    const canopy = structuredClone(TEST_CANOPY);
    const author = { role: 'human' as const, name: 'Reviewer' };
    const project = { id: 'PRJ-001', name: 'Auth', status: 'active' as const, createdAt: '2026-03-20', createdBy: author };
    canopy.projects = { [project.id]: project };
    const owner = scope === 'file' ? { file: 'src/main.ts' } : { project: project.id };
    const archive = { version: 1, items: [] };
    const { todo } = createTodo(canopy, archive, { ...owner, text: 'Old proposal', priority: 2 }, author);
    const { id } = todo;
    const dismiss = () => updateTodo(canopy, todoUpdateSchema.parse({
      ...owner, id, status: 'dismissed', expected_status: 'open',
    }), author);

    dismiss();
    expect(todo).toMatchObject({ id, status: 'dismissed', createdBy: author });
    expect(todo.completedAt).toBeUndefined();
    expect(collectTodos(canopy).some(row => row.id === id)).toBe(false);
    expect(collectTodos(canopy, { all: true })).toContainEqual(expect.objectContaining({ id, status: 'dismissed' }));
    expect(buildTodoHistory(canopy, archive, { id })).toContain('dismissed');

    updateTodo(canopy, todoUpdateSchema.parse({ ...owner, id, status: 'open', expected_status: 'dismissed' }), author);
    expect(collectTodos(canopy)).toContainEqual(expect.objectContaining({ id, status: 'open' }));

    dismiss();
    expect(archiveTodo(canopy, archive, { ...owner, id }).item.status).toBe('dismissed');
    expect(buildTodoHistory(canopy, archive, { id, archive: true })).toContain('dismissed');
    expect(restoreTodo(canopy, archive, { ...owner, id }).todo)
      .toMatchObject({ id, status: 'open', text: 'Old proposal', createdBy: author });
  });


  it('finds every owner for a legacy duplicate and returns complete archived records', () => {
    const canopy = structuredClone(TEST_CANOPY);
    const path = 'src/workflows/a/very/long/path/to/a/source/file.ts';
    const text = 'A detailed TODO with enough description to exceed the aggregate table text width.';
    const archived = { ...canopy.files['src/main.ts'].todos![0], text };
    const archive = { version: 1, items: [{ kind: 'todo' as const, filePath: path, archivedAt: '2026-04-01', item: archived }] };
    const rendered = buildTodoHistory(canopy, archive, { id: archived.id, limit: 1 });
    expect(rendered).toContain(path);
    expect(rendered).toContain(text);
    expect(rendered).toContain('2 matches');
    expect(JSON.parse(buildTodoHistory(canopy, archive, { id: archived.id, archive: true, format: 'json' })).entries)
      .toEqual([{ filePath: path, archivedAt: '2026-04-01', item: archived }]);
    expect(() => restoreTodo(canopy, archive, { id: archived.id, file: path })).toThrow('already in use');
    canopy.files['src/main.ts'].todos!.shift();
    archive.items.push({ ...archive.items[0], archivedAt: '2026-04-02', item: { ...archived, text: 'Second entry' } });
    expect(() => restoreTodo(canopy, archive, { id: archived.id, file: path })).toThrow('ambiguous');
    expect(restoreTodo(canopy, archive, { id: archived.id, file: path, archived_at: '2026-04-02' }).todo.text)
      .toBe('Second entry');
    expect(archive.items.map(entry => entry.archivedAt)).toEqual(['2026-04-01']);
  });

  it('retains IDs and source links when archiving and reopening project tasks', () => {
    const canopy = structuredClone(TEST_CANOPY);
    const file = 'src/main.ts';
    const project = 'PRJ-001';
    const author = { role: 'human' as const, name: 'Reviewer' };
    canopy.files[file].comments = [{ id: 'RC-001', type: 'finding', text: 'Verify', createdAt: '2026-03-20', author }];
    canopy.projects = { [project]: { id: project, name: 'Auth', status: 'active', createdAt: '2026-03-20', createdBy: author } };
    const archive = { version: 1, items: [] };
    const { todo } = createTodo(canopy, archive, {
      project, text: 'Address finding', priority: 2, source_comment: { file, id: 'RC-001' },
    }, author);
    const { id } = todo;
    updateTodo(canopy, { project, id, status: 'done', receipt: 'Tests passed' }, author);
    updateTodo(canopy, { project, id, status: 'done', receipt: 'Tests passed' }, author);
    expect(todo.receipts).toHaveLength(1);
    archiveTodo(canopy, archive, { project, id });
    expect(commentFollowUps(canopy, archive, file)[0]).toMatchObject({ item: { id, status: 'done' }, archivedAt: expect.any(String) });
    const { todo: later } = createTodo(canopy, archive, { file, text: 'Another task', priority: 2 }, author);
    expect(later.id).not.toBe(id);
    const { todo: restored } = restoreTodo(canopy, archive, { project, id });
    expect(restored).toMatchObject({ id, status: 'open', sourceComment: { file, commentId: 'RC-001' }, receipts: [{ summary: 'Tests passed' }] });
    expect(restored.completedAt).toBeUndefined();
    expect(archive.items).toHaveLength(0);
    expect(JSON.parse(buildTodoHistory(canopy, archive, { sourceFile: file, sourceComment: 'RC-001', format: 'json' })).total).toBe(1);
  });
});

describe('collectTodos', () => {
  it('collects all open/in_progress TODOs by default', () => {
    const rows = collectTodos(TEST_CANOPY);
    expect(rows).toHaveLength(3);
    expect(rows.map(r => r.id).sort()).toEqual(['RT-001', 'RT-003', 'RT-004']);
  });

  it('sorts by priority ascending (P1 first)', () => {
    const rows = collectTodos(TEST_CANOPY);
    expect(rows[0].id).toBe('RT-001');  // P1
    expect(rows[1].id).toBe('RT-004');  // P2
    expect(rows[2].id).toBe('RT-003');  // P3
  });

  it('filters by --tag (matches TODO tags)', () => {
    const rows = collectTodos(TEST_CANOPY, { tag: 'reliability' });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('RT-001');
  });

  it('filters by --tag (matches file tags too)', () => {
    const rows = collectTodos(TEST_CANOPY, { tag: 'docs' });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('RT-004');
  });

  it('filters by --feature (via filterFiles upstream)', () => {
    const fileEntries = filterFiles(Object.entries(TEST_CANOPY.files), { feature: 'docs' });
    const rows = collectTodos(TEST_CANOPY, {}, fileEntries);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('RT-004');
  });

  it('filters by --priority (max priority)', () => {
    const rows = collectTodos(TEST_CANOPY, { maxPriority: 2 });
    expect(rows).toHaveLength(2);
    expect(rows.map(r => r.id)).toEqual(['RT-001', 'RT-004']);
  });

  it('--all includes done/deferred TODOs', () => {
    const rows = collectTodos(TEST_CANOPY, { all: true });
    expect(rows).toHaveLength(4);
    expect(rows.map(r => r.id)).toContain('RT-002');
  });

  it('includes file path and feature in each row', () => {
    const rows = collectTodos(TEST_CANOPY);
    const r1 = rows.find(r => r.id === 'RT-001')!;
    expect(r1.file).toBe('src/main.ts');
    expect(r1.feature).toBe('core');
  });

  it('formats createdBy for structured authors', () => {
    const rows = collectTodos(TEST_CANOPY);
    const r1 = rows.find(r => r.id === 'RT-001')!;
    expect(r1.createdBy).toBe('human:jeff');
    const r3 = rows.find(r => r.id === 'RT-003')!;
    expect(r3.createdBy).toBe('agent:claude');
  });
});

describe('todos table', () => {
  it('sizes the ID column to the widest ID, header and separator included', async () => {
    const { buildTodos } = await import('../todos');
    const task = (id: string) => ({ id, text: id, priority: 2 as const, status: 'open' as const, createdAt: '2026-08-01T00:00:00Z', createdBy: 'human' as const });
    const canopy: Canopy = { version: 1, repoRoot: '', files: { 'src/a.ts': { todos: [task('RT-7'), task('RT-XA012345678')] } }, features: {} };
    const lines = buildTodos(canopy, {}).split('\n');
    const header = lines.findIndex(line => line.startsWith('ID'));
    const rows = [lines[header], ...lines.filter(line => line.startsWith('RT-'))];
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map(line => line.search(/ (P|P2) /)))).toHaveProperty('size', 1);
    expect(lines[header + 1].length).toBeGreaterThanOrEqual(lines[header].trimEnd().length);
  });
});

describe('TODO IDs typed by a person', () => {
  const task = (id: string) => ({ id, text: `Task ${id}`, priority: 2 as const, status: 'open' as const, createdAt: '2026-08-01T00:00:00Z', createdBy: 'human' as const });
  const canopy: Canopy = {
    version: 1, repoRoot: '', features: {},
    files: { 'src/a.ts': { todos: [task('RT-XAB12345678'), task('RT-XAB98765432'), task('RT-XAB')] } },
  };

  it('resolves exact as typed, then in capitals, then by prefix', async () => {
    const { expandTodoId } = await import('../../backend/lib/todos');
    expect(expandTodoId(canopy, 'rt-xab12345678')).toBe('RT-XAB12345678');
    expect(expandTodoId(canopy, 'RT-XAB9')).toBe('RT-XAB98765432');
    expect(expandTodoId(canopy, 'RT-XAB')).toBe('RT-XAB');  // an exact ID beats a prefix of others
    expect(() => expandTodoId(canopy, 'RT-XAB1234567')).not.toThrow();
    expect(() => expandTodoId({ ...canopy, files: { 'src/a.ts': { todos: [task('RT-XAB12345678'), task('RT-XAB98765432')] } } }, 'RT-XA'))
      .toThrow('RT-XA starts 2 TODO IDs (RT-XAB12345678, RT-XAB98765432); type more of the ID.');
  });

  it('todos --id with a shared prefix lists the candidates instead of "No TODOs match."', () => {
    const shared: Canopy = { ...canopy, files: { 'src/a.ts': { todos: [task('RT-XAB12345678'), task('RT-XAB98765432')] } } };
    const output = buildTodoHistory(shared, { version: 1, items: [] }, { id: 'rt-xab' });
    expect(output).toContain('RT-XAB12345678');
    expect(output).toContain('RT-XAB98765432');
    expect(output).toContain('rt-xab starts 2 TODO IDs');
    expect(output).not.toContain('No TODOs match.');
  });
});
