import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { readCanopy, writeCanopy } from '../../backend/lib/canopy.js';
import { readAgentManifest, reviewAgentManifestEntry } from '../../backend/lib/agent-manifest.js';
import {
  handleAddComment,
  handleAddProject,
  handleAnnotate,
  handleAddTodo,
  handleRenameTag,
  resolveAgentAuthor,
  handleStageSuggestion,
  handleUpdateProject,
  handleUpdateTodo,
} from '../tools/writes.js';

let tmpDir: string;
let canopyPath: string;
let manifestPath: string;

const activityId = (index: number) => readAgentManifest(manifestPath).entries[index].id;

function seedCanopy() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-write-'));
  const canopyDir = path.join(tmpDir, 'canopytag');
  fs.mkdirSync(canopyDir, { recursive: true });
  canopyPath = path.join(canopyDir, 'canopy.json');
  manifestPath = path.join(canopyDir, 'agent_manifest.json');

  const seed = {
    version: 1,
    repo_root: tmpDir,
    last_modified_at: '2026-04-01T00:00:00Z',
    files: {
      'src/auth.ts': {
        summary: 'Auth module',
        tags: ['auth', 'backend'],
        authority_level: 'specification',
        status: 'active',
        locked: false,
        todos: [],
        comments: [],
      },
      'src/locked.ts': {
        summary: 'Locked file',
        tags: ['core'],
        locked: true,
        todos: [],
        comments: [],
      },
    },
    features: {},
  };
  fs.writeFileSync(canopyPath, JSON.stringify(seed, null, 2));
}

beforeEach(seedCanopy);
afterEach(() => { try { fs.rmSync(tmpDir, { recursive: true }); } catch {} });

describe('handleUpdateTodo', () => {
  const target = { file: 'src/auth.ts', id: 'RT-001', agent_name: 'Test Model' };

  function seedTodo() {
    handleAddTodo(canopyPath, { ...target, text: 'Add tests', priority: 2, difficulty: 3, tags: ['auth'] });
    const todo = readCanopy(canopyPath).files[target.file].todos![0];
    target.id = todo.id;
    return todo;
  }

  it('records status transitions, preserves authorship, and avoids duplicate activity on retries', () => {
    const original = seedTodo();
    handleUpdateTodo(canopyPath, { ...target, status: 'done', expected_status: 'open' });
    const done = readCanopy(canopyPath).files[target.file].todos![0];
    expect(done).toEqual({ ...original, status: 'done', completedAt: expect.any(String) });
    expect(readAgentManifest(manifestPath).entries[1]).toMatchObject({
      file: target.file,
      status: 'pending',
      author: { name: 'Test Model', role: 'agent' },
      undo: { type: 'todo-update', todoId: target.id, before: { status: 'open' }, after: { status: 'done' } },
    });
    expect(handleUpdateTodo(canopyPath, { ...target, status: 'done' })).toContain('already matches');
    expect(readAgentManifest(manifestPath).entries).toHaveLength(2);
    expect(readCanopy(canopyPath).files[target.file].todos![0]).toEqual(done);
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id: activityId(0), action: 'reject' }))
      .toThrow('changed after creation');

    handleUpdateTodo(canopyPath, { ...target, status: 'in_progress', expected_status: 'done' });
    expect(readCanopy(canopyPath).files[target.file].todos![0]).toEqual({ ...original, status: 'in_progress' });
    reviewAgentManifestEntry(canopyPath, manifestPath, { id: activityId(2), action: 'reject' });
    expect(readCanopy(canopyPath).files[target.file].todos![0]).toEqual(done);
  });

  it('updates a scoped project TODO with a duplicate ID elsewhere and preserves its execution packet', () => {
    const original = seedTodo();
    const canopy = readCanopy(canopyPath);
    const task = { ...original, acceptance: ['Pass review'], ownedPaths: [target.file] };
    canopy.projects = {
      'PRJ-001': {
        id: 'PRJ-001',
        name: 'Auth',
        status: 'active',
        createdAt: original.createdAt,
        createdBy: original.createdBy,
        todos: [task],
      },
    };
    writeCanopy(canopyPath, canopy);

    handleUpdateTodo(canopyPath, { id: target.id, project: 'Auth', text: 'Add review tests', difficulty: null, tags: [] });
    const updated = readCanopy(canopyPath);
    expect(updated.files[target.file].todos![0]).toEqual(original);
    expect(updated.projects!['PRJ-001'].todos![0]).toEqual({
      ...task, text: 'Add review tests', difficulty: undefined, tags: [],
    });
    expect(readAgentManifest(manifestPath).entries[1]).toMatchObject({ projectId: 'PRJ-001' });
    handleUpdateTodo(canopyPath, { id: target.id, project: 'PRJ-001', priority: 1 });
    reviewAgentManifestEntry(canopyPath, manifestPath, { id: activityId(1), action: 'reject' });
    expect(readCanopy(canopyPath).projects!['PRJ-001'].todos![0]).toEqual({ ...task, priority: 1 });
  });

  it('finds the file or project from the ID when no scope is given', () => {
    const original = seedTodo();
    const canopy = readCanopy(canopyPath);
    canopy.projects = {
      'PRJ-001': {
        id: 'PRJ-001', name: 'Auth', status: 'active',
        createdAt: original.createdAt, createdBy: original.createdBy,
        todos: [{ ...original, id: 'RT-002' }],
      },
    };
    writeCanopy(canopyPath, canopy);

    expect(handleUpdateTodo(canopyPath, { id: 'RT-002', status: 'in_progress', agent_name: 'Test Model' }))
      .toContain('in project PRJ-001');
    expect(handleUpdateTodo(canopyPath, { id: target.id, priority: 1, agent_name: 'Test Model' }))
      .toContain(`in ${target.file}`);
    expect(() => handleUpdateTodo(canopyPath, { id: 'RT-404', status: 'done' })).toThrow('RT-404 was not found');
  });

  it('rejects stale status, missing or ambiguous IDs, and locked files', () => {
    const original = seedTodo();
    const canopy = readCanopy(canopyPath);
    canopy.files['src/locked.ts'].todos = [original];
    canopy.files['src/ambiguous.ts'] = { todos: [original, { ...original }] };
    writeCanopy(canopyPath, canopy);
    const before = fs.readFileSync(canopyPath, 'utf-8');
    expect(() => handleUpdateTodo(canopyPath, { id: target.id, status: 'done' })).toThrow('more than one place');
    expect(() => handleUpdateTodo(canopyPath, { ...target, project: 'PRJ-001', status: 'done' })).toThrow('exactly one');
    expect(() => handleUpdateTodo(canopyPath, target)).toThrow('at least one');
    expect(() => handleUpdateTodo(canopyPath, { ...target, id: 'missing', status: 'done' })).toThrow('not found');
    expect(() => handleUpdateTodo(canopyPath, { ...target, file: 'src/ambiguous.ts', status: 'done' })).toThrow('ambiguous');
    expect(() => handleUpdateTodo(canopyPath, { ...target, file: 'src/locked.ts', status: 'done' })).toThrow('locked');
    expect(() => handleUpdateTodo(canopyPath, { ...target, status: 'done', expected_status: 'deferred' })).toThrow('expected deferred');
    expect(fs.readFileSync(canopyPath, 'utf-8')).toBe(before);
    expect(readAgentManifest(manifestPath).entries).toHaveLength(1);
  });

  it('guards rejection after a later edit to the same field and restores metadata if activity cannot be saved', () => {
    seedTodo();
    handleUpdateTodo(canopyPath, { ...target, status: 'in_progress' });
    handleUpdateTodo(canopyPath, { ...target, status: 'deferred' });
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id: activityId(1), action: 'reject' }))
      .toThrow('status changed afterward');

    const before = fs.readFileSync(canopyPath, 'utf-8');
    fs.mkdirSync(manifestPath + '.tmp');
    expect(() => handleUpdateTodo(canopyPath, { ...target, status: 'done' })).toThrow();
    expect(fs.readFileSync(canopyPath, 'utf-8')).toBe(before);
    expect(readAgentManifest(manifestPath).entries).toHaveLength(3);
  });
});

describe('project TODO execution packets', () => {
  const author = { role: 'agent' as const, name: 'Seed' };
  const task = (id: string) => ({ id, text: `Task ${id}`, priority: 3 as const, status: 'open' as const, createdAt: '2026-04-01T00:00:00Z', createdBy: author });
  const project = () => readCanopy(canopyPath).projects!['PRJ-001'];
  const second = { id: 'RT-002', project: 'PRJ-001', agent_name: 'Test Model' };

  beforeEach(() => {
    const canopy = readCanopy(canopyPath);
    canopy.files['src/auth.ts'].todos = [task('RT-009')];
    canopy.projects = {
      'PRJ-001': {
        id: 'PRJ-001', name: 'Auth', status: 'active', createdAt: '2026-04-01T00:00:00Z', createdBy: author,
        milestones: [{ id: 'M1', name: 'First cut' }],
        todos: [task('RT-001'), task('RT-002')],
      },
    };
    writeCanopy(canopyPath, canopy);
  });

  it('writes, clears, and rejects packet fields through Activity', () => {
    handleUpdateTodo(canopyPath, {
      ...second,
      why_now: 'Refresh failures log users out',
      milestone_id: 'M1',
      acceptance: ['Retries once', 'Tests cover expiry'],
      dependencies: [{ type: 'depends_on', task_id: 'RT-001', reason: 'Needs the client' }],
      owners: [{ role: 'agent', name: 'codex' }],
      reviewers: ['human'],
      open_questions: ['Which timeout?'],
      owned_paths: ['src\\auth.ts'],
      excluded_paths: ['docs/'],
      resources: [
        { kind: 'test', role: 'validates', ref: 'src/auth.test.ts' },
        { kind: 'pull_request', role: 'implements', ref: 'https://github.com/acme/app/pull/7' },
      ],
      residual_risks: ['Clock skew untested'],
    });
    const written = project().todos![1];
    expect(written).toMatchObject({
      whyNow: 'Refresh failures log users out',
      milestoneId: 'M1',
      acceptance: ['Retries once', 'Tests cover expiry'],
      dependencies: [{ type: 'depends_on', taskId: 'RT-001', reason: 'Needs the client' }],
      owners: [{ role: 'agent', name: 'codex' }],
      reviewers: ['human'],
      openQuestions: ['Which timeout?'],
      ownedPaths: ['src/auth.ts'],
      excludedPaths: ['docs/'],
      resources: [
        { kind: 'test', role: 'validates', ref: 'src/auth.test.ts' },
        { kind: 'pull_request', role: 'implements', ref: 'acme/app#7' },
      ],
      residualRisks: ['Clock skew untested'],
    });
    const onDisk = fs.readFileSync(canopyPath, 'utf-8');
    expect(onDisk).toContain('"why_now"');
    expect(onDisk).toContain('"task_id"');
    expect(readAgentManifest(manifestPath).entries[0].fields).toEqual(expect.arrayContaining(['todos.whyNow', 'todos.dependencies']));

    handleUpdateTodo(canopyPath, { ...second, why_now: null, acceptance: [], owners: [] });
    const cleared = project().todos![1];
    expect(cleared).not.toHaveProperty('whyNow');
    expect(cleared).not.toHaveProperty('acceptance');
    expect(cleared).not.toHaveProperty('owners');
    expect(cleared.reviewers).toEqual(['human']);

    reviewAgentManifestEntry(canopyPath, manifestPath, { id: activityId(1), action: 'reject' });
    expect(project().todos![1]).toEqual(written);
    reviewAgentManifestEntry(canopyPath, manifestPath, { id: activityId(0), action: 'reject' });
    expect(project().todos![1]).toEqual(task('RT-002'));
  });

  it('refuses packet values that doctor would reject, leaving the file untouched', () => {
    handleUpdateTodo(canopyPath, { ...second, dependencies: [{ type: 'depends_on', task_id: 'RT-001' }] });
    const before = fs.readFileSync(canopyPath, 'utf-8');
    const update = (fields: Record<string, unknown>) => () => handleUpdateTodo(canopyPath, { ...second, ...fields } as never);

    expect(() => handleUpdateTodo(canopyPath, { file: 'src/auth.ts', id: 'RT-009', agent_name: 'Test Model', acceptance: ['x'] }))
      .toThrow('project TODOs only');
    expect(() => handleUpdateTodo(canopyPath, { file: 'src/auth.ts', id: 'RT-009', agent_name: 'Test Model', receipt: 'x' }))
      .toThrow('project TODOs only');
    expect(update({ dependencies: [{ type: 'blocks', task_id: 'RT-404' }] })).toThrow('not a TODO in project PRJ-001');
    expect(update({ dependencies: [{ type: 'related', task_id: 'RT-002' }] })).toThrow('cannot depend on itself');
    expect(update({ dependencies: [{ type: 'related', task_id: 'RT-001' }, { type: 'related', task_id: 'RT-001' }] }))
      .toThrow('listed twice');
    expect(update({ id: 'RT-001', dependencies: [{ type: 'depends_on', task_id: 'RT-002' }] })).toThrow('blocking cycle');
    expect(update({ milestone_id: 'M9' })).toThrow('Milestone M9');
    expect(update({ owned_paths: ['../outside'] })).toThrow('parent-directory traversal');
    expect(update({ excluded_paths: ['C:\\Users\\x'] })).toThrow('absolute path');
    expect(update({ resources: [{ kind: 'file', role: 'input', ref: '/etc/hosts' }] })).toThrow('absolute path');
    expect(update({ owners: [{ role: 'agent', name: 'codex', session: 'run-1' }] })).toThrow();
    expect(update({ pr: 'not a ref' })).toThrow('must not contain spaces');
    expect(fs.readFileSync(canopyPath, 'utf-8')).toBe(before);
    // A related edge is not a blocking cycle.
    expect(update({ id: 'RT-001', dependencies: [{ type: 'related', task_id: 'RT-002' }] })).not.toThrow();
  });

  it('links pull requests with receipts and records each link once', () => {
    handleUpdateTodo(canopyPath, { ...second, pr: '#12' });
    expect(project().todos![1].receipts).toEqual([expect.objectContaining({
      id: expect.stringMatching(/^AR-X[0-9A-F]{10}$/), kind: 'change', outcome: 'recorded', summary: 'Linked pull request #12',
      resources: [{ kind: 'pull_request', role: 'implements', ref: '#12' }],
    })]);
    expect(handleUpdateTodo(canopyPath, { ...second, pr: '12' })).toContain('already matches');

    handleUpdateTodo(canopyPath, { ...second, status: 'done', pr: '12', receipt: 'PR #12 merged' });
    const done = project().todos![1];
    expect(done.status).toBe('done');
    expect(done.receipts!.map(receipt => receipt.summary)).toEqual(['Linked pull request #12', 'PR #12 merged']);
    expect(done.receipts![1].resources).toEqual([{ kind: 'pull_request', role: 'implements', ref: '#12' }]);
  });
});

describe('handleAddComment', () => {
  it('adds a comment with dynamic agent attribution and returns the ID', () => {
    const result = handleAddComment(canopyPath, {
      file: 'src/auth.ts',
      text: 'This bypasses middleware',
      type: 'finding',
      confidence: 4,
      agent_name: 'codex',
      agent_session: 'run-42',
    });
    expect(result).toMatch(/RC-X[0-9A-F]{10}/);

    const canopy = readCanopy(canopyPath);
    const comments = canopy.files['src/auth.ts'].comments!;
    expect(comments).toHaveLength(1);
    expect(comments[0].type).toBe('finding');
    expect(comments[0].confidence).toBe(4);
    expect(comments[0].author).toEqual({ role: 'agent', name: 'codex', session: 'run-42' });

    const manifest = readAgentManifest(manifestPath);
    expect(manifest.entries[0]).toMatchObject({
      kind: 'comment',
      status: 'pending',
      applied: true,
      canReject: true,
      comment: 'This bypasses middleware',
      author: { role: 'agent', name: 'codex', session: 'run-42' },
    });
  });

  it('allows comments on locked files', () => {
    const result = handleAddComment(canopyPath, {
      file: 'src/locked.ts',
      text: 'Observation',
      type: 'note',
    });
    expect(result).toMatch(/RC-X[0-9A-F]{10}/);
  });

  it('creates file entry if not exists', () => {
    const result = handleAddComment(canopyPath, {
      file: 'src/new.ts',
      text: 'Found this',
      type: 'finding',
    });
    expect(result).toMatch(/RC-X[0-9A-F]{10}/);
    const canopy = readCanopy(canopyPath);
    expect(canopy.files['src/new.ts']).toBeDefined();
    expect(canopy.files['src/new.ts'].comments).toHaveLength(1);
  });
});

describe('handleAnnotate', () => {
  it('updates metadata fields', () => {
    const result = handleAnnotate(canopyPath, {
      file: 'src/auth.ts',
      summary: 'Updated auth module',
      tags: ['auth', 'security'],
    });
    expect(result).toContain('Updated');

    const canopy = readCanopy(canopyPath);
    expect(canopy.files['src/auth.ts'].summary).toBe('Updated auth module');
    expect(canopy.files['src/auth.ts'].tags).toEqual(['auth', 'security']);

    const manifest = readAgentManifest(manifestPath);
    expect(manifest.entries[0]).toMatchObject({
      kind: 'annotate',
      applied: true,
      status: 'pending',
      fields: ['summary', 'tags'],
      proposal: {
        summary: 'Updated auth module',
        tags: ['auth', 'security'],
      },
    });
  });

  it('throws on locked files', () => {
    expect(() => handleAnnotate(canopyPath, {
      file: 'src/locked.ts',
      summary: 'Should fail',
    })).toThrow('locked');
  });

  it('sets scoresReviewed=false when scores change', () => {
    handleAnnotate(canopyPath, {
      file: 'src/auth.ts',
      validity: 4,
    });
    const canopy = readCanopy(canopyPath);
    expect(canopy.files['src/auth.ts'].scoresReviewed).toBe(false);
  });
});

describe('handleAddTodo', () => {
  it('adds a TODO and returns the ID', () => {
    const result = handleAddTodo(canopyPath, {
      file: 'src/auth.ts',
      text: 'Add rate limiting',
      priority: 2,
      difficulty: 3,
    });
    expect(result).toMatch(/RT-X[0-9A-F]{10}/);

    const manifest = readAgentManifest(manifestPath);
    expect(manifest.entries[0]).toMatchObject({
      kind: 'todo',
      applied: true,
      status: 'pending',
      todo: {
        text: 'Add rate limiting',
        priority: 2,
        difficulty: 3,
      },
    });
  });

  it('throws on locked files', () => {
    expect(() => handleAddTodo(canopyPath, {
      file: 'src/locked.ts',
      text: 'Should fail',
      priority: 3,
    })).toThrow('locked');
  });
});

describe('handleRenameTag', () => {
  it('renames a tag across all files', () => {
    handleRenameTag(canopyPath, { old_tag: 'auth', new_tag: 'authentication' });
    const canopy = readCanopy(canopyPath);
    expect(canopy.files['src/auth.ts'].tags).toContain('authentication');
    expect(canopy.files['src/auth.ts'].tags).not.toContain('auth');
  });

  it('deduplicates when target tag already exists', () => {
    handleRenameTag(canopyPath, { old_tag: 'auth', new_tag: 'backend' });
    const canopy = readCanopy(canopyPath);
    const tags = canopy.files['src/auth.ts'].tags!;
    expect(tags.filter(t => t === 'backend')).toHaveLength(1);
  });

  it('errors when old tag not found', () => {
    const result = handleRenameTag(canopyPath, { old_tag: 'nonexistent', new_tag: 'foo' });
    expect(result).toContain('not found');
  });

  it('requires exactly one file or project scope', () => {
    expect(() => handleAddTodo(canopyPath, { text: 'Unscoped', priority: 2 })).toThrow('exactly one');
    expect(() => handleAddTodo(canopyPath, {
      file: 'src/auth.ts', project: 'PRJ-001', text: 'Doubly scoped', priority: 2,
    })).toThrow('exactly one');
  });
});

describe('project writes', () => {
  it('creates and updates a project through reviewable manifest entries', () => {
    const created = handleAddProject(canopyPath, {
      id: 'PRJ-001',
      name: 'Context layer',
      description: 'Connect work across files.',
      files: ['src/auth.ts'],
      feature_ids: ['core'],
      agent_name: 'ChatGPT 5.6 Sol',
    });
    expect(created).toContain('PRJ-001');

    const todoResult = handleAddTodo(canopyPath, {
      project: 'PRJ-001',
      text: 'Validate project retrieval',
      priority: 2,
      agent_name: 'ChatGPT 5.6 Sol',
    });
    expect(todoResult).toContain('project PRJ-001');

    handleUpdateProject(canopyPath, {
      project: 'PRJ-001',
      status: 'paused',
      open_questions: ['What is the smallest useful UI?'],
      agent_name: 'ChatGPT 5.6 Sol',
    });

    const canopy = readCanopy(canopyPath);
    expect(canopy.projects?.['PRJ-001']).toMatchObject({
      name: 'Context layer',
      status: 'paused',
      files: ['src/auth.ts'],
      featureIds: ['core'],
      openQuestions: ['What is the smallest useful UI?'],
    });
    expect(canopy.projects?.['PRJ-001'].todos?.[0].id).toMatch(/^RT-X[0-9A-F]{10}$/);

    const manifest = readAgentManifest(manifestPath);
    expect(manifest.entries.map(entry => entry.kind)).toEqual(['project-create', 'todo', 'project-update']);
    expect(manifest.entries.every(entry => entry.file === undefined)).toBe(true);
    expect(manifest.entries.every(entry => entry.projectId === 'PRJ-001')).toBe(true);
  });

  it('writes, amends, clears, and rejects the hand-written state line', () => {
    handleAddProject(canopyPath, { id: 'PRJ-001', name: 'Rollup', agent_name: 'Test Model' });
    const stateLine = () => readCanopy(canopyPath).projects!['PRJ-001'].stateLine;
    const update = (state_line: { outcome?: string; health?: 'on_track' | 'at_risk' | 'waiting_on_human' } | null) =>
      handleUpdateProject(canopyPath, { project: 'PRJ-001', state_line, agent_name: 'Test Model' });

    expect(() => update({ outcome: 'Ship it' })).toThrow('needs an outcome and a health');
    expect(stateLine()).toBeUndefined();

    update({ outcome: 'Ship the rollup', health: 'on_track' });
    expect(stateLine()).toMatchObject({
      outcome: 'Ship the rollup', health: 'on_track', updatedBy: { role: 'agent', name: 'Test Model' },
    });
    expect(fs.readFileSync(canopyPath, 'utf-8')).toContain('"state_line"');

    update({ health: 'at_risk' });
    expect(stateLine()).toMatchObject({ outcome: 'Ship the rollup', health: 'at_risk' });

    update(null);
    expect(stateLine()).toBeUndefined();
    reviewAgentManifestEntry(canopyPath, manifestPath, { id: activityId(3), action: 'reject' });
    expect(stateLine()).toMatchObject({ outcome: 'Ship the rollup', health: 'at_risk' });
  });
});

describe('resolveAgentAuthor', () => {
  it('falls back to environment attribution before generic agent', () => {
    const previousName = process.env.CANOPYTAG_AGENT_NAME;
    const previousSession = process.env.CANOPYTAG_AGENT_SESSION;
    try {
      process.env.CANOPYTAG_AGENT_NAME = 'canopy-agent';
      process.env.CANOPYTAG_AGENT_SESSION = 'session-99';
      expect(resolveAgentAuthor()).toEqual({
        role: 'agent',
        name: 'canopy-agent',
        session: 'session-99',
      });
    } finally {
      if (previousName === undefined) {
        delete process.env.CANOPYTAG_AGENT_NAME;
      } else {
        process.env.CANOPYTAG_AGENT_NAME = previousName;
      }
      if (previousSession === undefined) {
        delete process.env.CANOPYTAG_AGENT_SESSION;
      } else {
        process.env.CANOPYTAG_AGENT_SESSION = previousSession;
      }
    }
  });
});

describe('handleStageSuggestion', () => {
  it('writes non-canonical suggestions to agent_manifest.json', () => {
    const result = handleStageSuggestion(canopyPath, manifestPath, {
      file: 'src/auth.ts',
      summary: 'Likely needs stronger token lifecycle notes',
      tags: ['auth', 'security'],
      related_files: [{ path: 'src/api.ts', closeness: 4, relation: 'implements' }],
      suggested_freshness: 'stale',
      comment: 'Manual review suggested after session rewrite.',
      todo_text: 'Review refresh token invariants',
      todo_priority: 2,
      follow_ups: ['src/api.ts', 'tests/auth.test.ts'],
      rationale: 'Holding this in the sidecar until a human confirms the rewrite settled.',
    });

    expect(result).toMatch(/AM-X[0-9A-F]{10}/);
    expect(result).toContain('agent_manifest.json');

    const manifest = readAgentManifest(manifestPath);
    expect(manifest.entries).toHaveLength(1);
    expect(manifest.entries[0]).toMatchObject({
      id: expect.stringMatching(/^AM-X[0-9A-F]{10}$/),
      file: 'src/auth.ts',
      status: 'pending',
      suggestedFreshness: 'stale',
      comment: 'Manual review suggested after session rewrite.',
      followUps: ['src/api.ts', 'tests/auth.test.ts'],
      proposal: {
        summary: 'Likely needs stronger token lifecycle notes',
        tags: ['auth', 'security'],
      },
      todo: {
        text: 'Review refresh token invariants',
        priority: 2,
      },
    });
  });

  it('rejects orphaned todo metadata without todo text', () => {
    expect(() => handleStageSuggestion(canopyPath, manifestPath, {
      file: 'src/auth.ts',
      todo_priority: 2,
    })).toThrow('todo_priority requires todo_text');
  });
});
