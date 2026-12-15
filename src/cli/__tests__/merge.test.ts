import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { previewMetadataMerge } from '../../backend/lib/metadata-merge';

type Snapshot = Parameters<typeof previewMetadataMerge>[0];

describe('CanopyTag metadata merge', () => {
  it('merges individual record fields and independent legacy comment appends', () => {
    const old = { text: 'Legacy comment', author: 'agent', created_at: '2026-01-01' };
    const base: Snapshot = { 'canopy.json': { version: 1, files: {
      'docs/a.md': { comments: [old], todos: [{ id: 'RT-001', text: 'Initial', status: 'open' }] },
    } } };
    const ours: Snapshot = { 'canopy.json': { version: 1, files: {
      'docs/a.md': { comments: [old, { id: 'RC-XYZ', text: 'One' }], todos: [{ id: 'RT-001', text: 'Ours', status: 'open' }] },
    } } };
    const theirs: Snapshot = { 'canopy.json': { version: 1, files: {
      'docs/a.md': { comments: [old, { id: 'RC-ABC', text: 'Two' }], todos: [{ id: 'RT-001', text: 'Initial', status: 'in_progress' }] },
    } } };

    const preview = previewMetadataMerge(base, ours, theirs);
    expect(preview.conflicts).toEqual([]);
    expect(preview.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ side: 'ours', path: ['files', 'docs/a.md', 'comments', 'RC-XYZ'] }),
      expect.objectContaining({ side: 'theirs', path: ['files', 'docs/a.md', 'comments', 'RC-ABC'] }),
      expect.objectContaining({ side: 'ours', path: ['files', 'docs/a.md', 'todos', 'RT-001', 'text'] }),
      expect.objectContaining({ side: 'theirs', path: ['files', 'docs/a.md', 'todos', 'RT-001', 'status'] }),
    ]));
  });

  it('reports incompatible edits to an authored field and removal against annotation edits', () => {
    const snapshot = (files: Record<string, { summary: string }>): Snapshot => ({ 'canopy.json': { version: 1, files } });
    const base = snapshot({ 'a.md': { summary: 'A' }, 'b.md': { summary: 'B' } });
    const ours = snapshot({ 'a.md': { summary: 'ours' } });
    const theirs = snapshot({ 'a.md': { summary: 'theirs' }, 'b.md': { summary: 'edited' } });

    expect(previewMetadataMerge(base, ours, theirs).conflicts).toEqual([
      { document: 'canopy.json', path: ['files', 'a.md', 'summary'], kind: 'different-edits' },
      { document: 'canopy.json', path: ['files', 'b.md'], kind: 'delete-edit' },
    ]);
  });

  it('reports competing global legacy IDs across owners and between archive and live metadata', () => {
    const base: Snapshot = { 'canopy.json': { version: 1, files: { 'a.md': {}, 'b.md': {} } } };
    const ours: Snapshot = {
      'canopy.json': { version: 1, files: { 'a.md': { todos: [{ id: 'RT-001', text: 'Ours' }] }, 'b.md': {} } },
      'agent_manifest.json': { version: 1, entries: [{ id: 'AM-001', file: 'a.md' }] },
    };
    const theirs: Snapshot = {
      'canopy.json': { version: 1, files: { 'a.md': {}, 'b.md': {} } },
      'agent_manifest.json': { version: 1, entries: [{ id: 'AM-001', file: 'b.md' }] },
      'canopy_archive.json': { version: 1, items: [{ kind: 'todo', file_path: 'b.md', item: { id: 'RT-001', text: 'Theirs' } }] },
    };

    const { conflicts } = previewMetadataMerge(base, ours, theirs);
    expect(conflicts).toEqual(expect.arrayContaining([
      { document: 'agent_manifest.json', path: ['entries', 'AM-001'], kind: 'id-collision', id: 'AM-001' },
      expect.objectContaining({ kind: 'id-collision', id: 'RT-001', locations: [
        { document: 'canopy.json', path: ['files', 'a.md', 'todos', 'RT-001'] },
        expect.objectContaining({ document: 'canopy_archive.json' }),
      ] }),
    ]));
  });

  it('reports opposing order edits and does not turn unknown arrays into sets', () => {
    const snapshot = (order: string[], acceptance: string[]): Snapshot => ({
      'canopy.json': { version: 1, files: {}, projects: {
        'PRJ-001': { milestones: order.map(id => ({ id })), todos: [{ id: 'RT-001', acceptance }] },
      } },
    });
    const base = snapshot(['a', 'b', 'c'], ['base']);
    const ours = snapshot(['b', 'a', 'c'], ['ours']);
    const theirs = snapshot(['a', 'c', 'b'], ['theirs']);

    expect(previewMetadataMerge(base, ours, theirs).conflicts).toEqual([
      { document: 'canopy.json', path: ['projects', 'PRJ-001', 'milestones'], kind: 'array-order' },
      { document: 'canopy.json', path: ['projects', 'PRJ-001', 'todos', 'RT-001', 'acceptance'], kind: 'different-edits' },
    ]);
  });

  it('merges changes to tag membership despite incidental tag ordering', () => {
    const snapshot = (tags: string[]): Snapshot => ({ 'canopy.json': { version: 1, files: { 'a.md': { tags } } } });
    const base = snapshot(['a', 'b', 'c']);
    const ours = snapshot(['b', 'a', 'ours', 'c']);
    const theirs = snapshot(['a', 'c', 'b', 'theirs']);

    expect(previewMetadataMerge(base, ours, theirs)).toEqual({
      changes: [
        { document: 'canopy.json', path: ['files', 'a.md', 'tags', 'ours'], kind: 'add', side: 'ours' },
        { document: 'canopy.json', path: ['files', 'a.md', 'tags', 'theirs'], kind: 'add', side: 'theirs' },
      ],
      conflicts: [], ignoredFields: [],
    });
  });

  it('rejects dependency cycles created by independent changes to the same project', () => {
    const snapshot = (a: string[], b: string[]): Snapshot => ({ 'canopy.json': { version: 1, files: {}, projects: {
      'PRJ-001': { todos: [
        { id: 'RT-001', dependencies: a.map(task_id => ({ type: 'depends_on', task_id })) },
        { id: 'RT-002', dependencies: b.map(task_id => ({ type: 'depends_on', task_id })) },
      ] },
    } } });
    const base = snapshot([], []);
    const ours = snapshot(['RT-002'], []);
    const theirs = snapshot([], ['RT-001']);

    expect(previewMetadataMerge(base, ours, theirs).conflicts).toEqual([
      { document: 'canopy.json', path: ['projects', 'PRJ-001', 'todos'], kind: 'dependency-cycle', relatedIds: ['RT-001', 'RT-002'] },
    ]);
  });

  it('reports newly dangling dependency and source-comment links while accepting an archived source', () => {
    const comment = { id: 'RC-001', text: 'Finding', created_at: '2026-01-01' };
    const base: Snapshot = { 'canopy.json': { version: 1, files: { 'a.md': { comments: [comment] } }, projects: {
      'PRJ-001': { todos: [{ id: 'RT-001' }, { id: 'RT-002' }] },
    } } };
    const ours: Snapshot = { 'canopy.json': { version: 1, files: { 'a.md': {} }, projects: {
      'PRJ-001': { todos: [{ id: 'RT-001' }] },
    } } };
    const theirs: Snapshot = { 'canopy.json': { version: 1, files: { 'a.md': { comments: [comment] } }, projects: {
      'PRJ-001': { todos: [{
        id: 'RT-001',
        source_comment: { file: 'a.md', comment_id: 'RC-001', created_at: '2026-01-01' },
        dependencies: [{ type: 'depends_on', task_id: 'RT-002' }],
      }, { id: 'RT-002' }] },
    } } };
    expect(previewMetadataMerge(base, ours, theirs).conflicts).toEqual(expect.arrayContaining([
      { document: 'canopy.json', path: ['projects', 'PRJ-001', 'todos', 'RT-001', 'source_comment'], kind: 'dangling-reference', id: 'RC-001' },
      expect.objectContaining({ kind: 'dangling-reference', id: 'RT-002' }),
    ]));

    const archived: Snapshot = {
      ...ours,
      'canopy_archive.json': { version: 1, items: [{ kind: 'comment', file_path: 'a.md', item: comment }] },
    };
    expect(previewMetadataMerge(base, archived, theirs).conflicts).toEqual([
      expect.objectContaining({ kind: 'dangling-reference', id: 'RT-002' }),
    ]);
  });
});

const entry = path.resolve(import.meta.dirname, '../../../bin/canopytag.mjs');

function withRepo(action: (repo: string, scratch: string) => void) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-merge-'));
  const repo = path.join(scratch, 'repo');
  fs.mkdirSync(path.join(repo, 'canopytag'), { recursive: true });
  try {
    git(repo, 'init', '-q', '-b', 'main');
    action(repo, scratch);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function gitArgs(repo: string, args: string[]): string[] {
  return ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', ...args];
}

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', gitArgs(repo, args), { encoding: 'utf8' }).trim();
}

function commit(repo: string, message: string): string {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
  return git(repo, 'rev-parse', 'HEAD');
}

function put(repo: string, document: string, body: object) {
  fs.writeFileSync(path.join(repo, 'canopytag', document), JSON.stringify(body, null, 2) + '\n');
}

function cli(repo: string, ...args: string[]) {
  return spawnSync(process.execPath, [entry, 'merge', '--preview', '--repo', repo, ...args], {
    encoding: 'utf8', timeout: 25_000,
  });
}

describe('merge preview through the CLI', { timeout: 45_000 }, () => {
  it('refuses to export a candidate from a commit containing a duplicate file path', () => {
    withRepo((repo, scratch) => {
      put(repo, 'canopy.json', { version: 1, files: {} });
      const base = commit(repo, 'base');
      fs.writeFileSync(path.join(repo, 'canopytag', 'canopy.json'), '{"version":1,"files":{"a":{},"a":{}}}');
      const incoming = commit(repo, 'duplicate path');
      const target = path.join(scratch, 'candidate');
      const result = cli(repo, '--ours', base, '--theirs', incoming, '--write', target);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Duplicate JSON key "a"');
      expect(fs.existsSync(target)).toBe(false);
    });
  });

  it('exports a complete clean candidate while leaving metadata, source conflicts, and the Git index alone', () => {
    withRepo((repo, scratch) => {
      const putCanopy = (ids: string[], timestamp: string, highWater: number) => put(repo, 'canopy.json', {
        version: 1, last_modified_at: timestamp, todo_id_high_water: highWater,
        files: { 'a.md': { todos: ids.map(id => ({ id })) } },
      });
      const notes = path.join(repo, 'notes.txt');
      putCanopy(['RT-001', 'RT-002'], '2026-01-01T00:00:00Z', 15);
      put(repo, 'agent_manifest.json', { version: 1, entries: [] });
      put(repo, 'canopy_archive.json', { version: 1, items: [] });
      fs.writeFileSync(notes, 'base\n');
      const base = commit(repo, 'base');

      git(repo, 'switch', '-q', '-c', 'incoming');
      putCanopy(['RT-001', 'RT-002', 'RT-NEWB'], '2026-01-03T00:00:00Z', 14);
      put(repo, 'agent_manifest.json', { version: 1, entries: [{ id: 'AM-NEWB' }] });
      fs.unlinkSync(path.join(repo, 'canopytag', 'canopy_archive.json'));
      fs.writeFileSync(notes, 'incoming\n');
      const theirs = commit(repo, 'incoming');

      git(repo, 'switch', '-q', 'main');
      putCanopy(['RT-001', 'RT-NEWA', 'RT-002'], '2026-01-02T00:00:00Z', 16);
      put(repo, 'agent_manifest.json', { version: 1, entries: [{ id: 'AM-NEWA' }] });
      fs.writeFileSync(notes, 'current\n');
      const ours = commit(repo, 'current');
      const actualMerge = spawnSync('git', gitArgs(repo, ['merge', '--no-commit', 'incoming']), { encoding: 'utf8' });
      expect(actualMerge.status, actualMerge.stderr).toBe(1);
      const index = git(repo, 'ls-files', '--stage');
      const gitStatus = git(repo, 'status', '--porcelain');
      const contents = fs.readFileSync(path.join(repo, 'canopytag', 'canopy.json'), 'utf8');
      const unresolvedNotes = fs.readFileSync(notes, 'utf8');
      expect(unresolvedNotes).toContain('<<<<<<<');
      expect(contents).toContain('<<<<<<<');

      const output = path.join(scratch, 'candidate');
      const result = cli(repo, '--theirs', 'incoming', '--json', '--write', output);
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        base, ours, theirs, conflicts: [], ignoredFields: ['last_modified_at', 'todo_id_high_water'],
        written: { files: ['canopy.json', 'agent_manifest.json'], absent: ['canopy_archive.json'] },
      });
      const canopy = JSON.parse(fs.readFileSync(path.join(output, 'canopy.json'), 'utf8'));
      const activity = JSON.parse(fs.readFileSync(path.join(output, 'agent_manifest.json'), 'utf8'));
      expect(canopy.files['a.md'].todos.map((todo: { id: string }) => todo.id)).toEqual(['RT-001', 'RT-NEWA', 'RT-002', 'RT-NEWB']);
      expect(canopy).toMatchObject({ todo_id_high_water: 16 });
      expect(canopy.last_modified_at).toBeUndefined();  // legacy: no longer written
      expect(activity.entries).toEqual([{ id: 'AM-NEWA' }, { id: 'AM-NEWB' }]);
      expect(fs.readdirSync(output).sort()).toEqual(['agent_manifest.json', 'canopy.json']);
      expect(fs.readFileSync(path.join(repo, 'canopytag', 'canopy.json'), 'utf8')).toBe(contents);
      expect(fs.readFileSync(notes, 'utf8')).toBe(unresolvedNotes);
      expect(git(repo, 'ls-files', '--stage')).toBe(index);
      expect(git(repo, 'status', '--porcelain')).toBe(gitStatus);
      expect(git(repo, 'rev-parse', 'MERGE_HEAD')).toBe(theirs);
    });
  });

  it('returns status 2 for a semantic conflict without creating the requested export directory', () => {
    withRepo((repo, scratch) => {
      const putSummary = (summary: string) => put(repo, 'canopy.json', { version: 1, files: { 'a.md': { summary } } });
      putSummary('base');
      const base = commit(repo, 'base');
      git(repo, 'switch', '-q', '-c', 'incoming');
      putSummary('theirs');
      commit(repo, 'incoming');
      git(repo, 'switch', '-q', 'main');
      putSummary('ours');
      commit(repo, 'current');

      const output = path.join(scratch, 'refused');
      const result = cli(repo, '--base', base, '--ours', 'main', '--theirs', 'incoming', '--format', 'json', '--write', output);
      expect(result.status, result.stderr).toBe(2);
      expect(fs.existsSync(output)).toBe(false);
      expect(JSON.parse(result.stdout).conflicts).toEqual([
        { document: 'canopy.json', path: ['files', 'a.md', 'summary'], kind: 'different-edits' },
      ]);
    });
  });
});
