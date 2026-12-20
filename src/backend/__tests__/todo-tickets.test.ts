import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { readCanopy, readRepoArchive } from '../lib/canopy';
import { numberTodos } from '../lib/todo-numbering';
import { issueTicket, nextTicket, readCounter, reserveTickets, ticketStore } from '../lib/todo-tickets';
import { archiveTodo, createTodo, restoreTodo, updateTodo } from '../lib/todos';
import { resolveTodoLink } from '../lib/active-work';
import { buildGlance } from '../../cli/glance';
import { buildProjectStatus } from '../../cli/status';
import { buildTodoHistory } from '../../cli/todos';
import { mergeMetadataDocument } from '../lib/metadata-merge';
import { handleAddTodo } from '../../mcp/tools/writes';
import { readAgentManifest } from '../lib/agent-manifest';

let root: string, dir: string, file: string;
const agent = { role: 'agent' as const, name: 'test' };
const apply = { apply: true, issuer: true, agentName: agent.name };
const old = 'RT-XAABBCCDDEE';
const newer = 'RT-X0123456789';
const project = 'PRJ-001';
const task = (id: string, day: number) => ({
  id, text: 'Preserve ' + id, created_at: '2026-01-0' + day, status: 'open', priority: 2, created_by: agent,
});
const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
const put = (name: string, content: object) => fs.writeFileSync(path.join(dir, name), JSON.stringify(content));
const command = (...args: string[]) => execFileSync(process.execPath, [
  '--import', 'tsx', 'src/cli/todos.ts', ...args, '--repo', root, '--agent-name', 'test',
], { encoding: 'utf8' });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-tickets-'));
  git('init', '-q');
  dir = path.join(root, 'canopytag');
  fs.mkdirSync(dir);
  file = path.join(dir, 'canopy.json');
  put('canopy.json', {
    version: 1, repo_root: '', todo_id_high_water: 8,
    files: { 'a.ts': { todos: [task(newer, 3)] } },
    projects: { [project]: { id: project, name: 'Example', status: 'active', todos: [
      task(old, 1), { ...task('RT-004', 2), dependencies: [{ type: 'related', task_id: old }] },
    ] } },
  });
  put('canopy_archive.json', { version: 1, items: [
    { kind: 'todo', file_path: 'a.ts', archived_at: '2026-01-04', item: task('RT-012', 1) },
  ] });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('TODO tickets', { timeout: 30000 }, () => {
  it('reserves consecutive, different tickets for simultaneous processes in linked worktrees', async () => {
    git('add', 'canopytag');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'base');
    const sibling = path.join(root, 'other');
    git('worktree', 'add', '-q', '--detach', sibling, 'HEAD');
    const run = promisify(execFile);
    const add = (repo: string, scope: string[]) => run(process.execPath, [
      '--import', 'tsx', 'src/cli/todos.ts', 'add', '--repo', repo, ...scope, '--text', 'New', '--agent-name', 'test',
    ]);
    const results = await Promise.all([add(root, ['--project', project]), add(sibling, ['--file', 'a.ts'])]);
    expect(results.map(r => /Added TODO (T-\d+)/.exec(r.stdout)?.[1]).sort()).toEqual(['T-13', 'T-14']);
    expect(ticketStore(file)).toBe(ticketStore(path.join(sibling, 'canopytag', 'canopy.json')));
    const canopy = readCanopy(file);
    const archive = readRepoArchive(file);
    expect(issueTicket(file, canopy, archive)).toBe('T-15'); // abandoned reservation
    expect(createTodo(canopy, archive, { file: 'a.ts', text: 'Next', priority: 2 }, agent, file).todo.id).toBe('T-16');
    expect(git('status', '--porcelain').toString()).not.toContain('canopytag-tickets');
  });

  it('imports the issuing clone once, preserving gaps, old reservations and a read-only preview', () => {
    const store = ticketStore(file)!;
    const legacy = path.join(root, '.git', 'canopytag-tickets.json');
    const state = { version: 1, last: 90, initial: 12, assigned: { [old]: { id: 'T-13', created: task(old, 1).created_at } } };
    const bytes = JSON.stringify(state);
    fs.writeFileSync(legacy, bytes);
    const preview = numberTodos(file);
    expect(preview.needsIssuer).toBe(false);
    expect(preview.changes).toContainEqual({ from: old, to: 'T-13' });
    expect(preview.changes).toContainEqual({ from: newer, to: 'T-91' });
    expect(fs.existsSync(store)).toBe(false);
    expect(fs.readFileSync(legacy, 'utf8')).toBe(bytes);
    expect(numberTodos(file, { apply: true, agentName: 'test' }).changes).toEqual(preview.changes);
    expect(fs.readFileSync(store).subarray(0, 16).toString()).toBe('SQLite format 3\0');
    expect(JSON.parse(fs.readFileSync(legacy, 'utf8'))).toMatchObject({ version: 2, previous: state });
    expect(readCounter(store)).toMatchObject({ last: 91, initial: 12, assigned: state.assigned });
    expect(reserveTickets(store, nextTicket)).toBe('T-92');
    expect(numberTodos(file).changes).toEqual([]);
    fs.renameSync(store, store + '.saved');
    expect(() => numberTodos(file)).toThrow(/Missing or mismatched/);
    expect(() => reserveTickets(store, nextTicket)).toThrow(/Missing or mismatched/);
    expect(fs.existsSync(store)).toBe(false);
  });

  it('rolls back an interrupted handoff and serializes both processes recovering the dead writer', async () => {
    const store = ticketStore(file)!;
    const legacy = path.join(root, '.git', 'canopytag-tickets.json');
    fs.writeFileSync(legacy, JSON.stringify({ version: 1, last: 0, assigned: {} }));
    const run = promisify(execFile);
    const worker = (crash: boolean) => run(process.execPath, ['--import', 'tsx', '-e', `
      const fs = require('node:fs');
      const { reserveTickets, nextTicket } = require('./src/backend/lib/todo-tickets.ts');
      const [store, legacy, mode] = process.argv.slice(1);
      if (mode === 'crash') {
        // Exit after the old file is sealed, with the SQLite writes still uncommitted.
        const rename = fs.renameSync;
        fs.renameSync = (from, to) => {
          rename(from, to);
          if (to === legacy) process.exit(81);
        };
      }
      console.log(reserveTickets(store, nextTicket));
    `, store, legacy, crash ? 'crash' : 'recover'], { encoding: 'utf8' });
    await expect(worker(true)).rejects.toMatchObject({ code: 81 });
    expect(fs.existsSync(legacy + '.lock')).toBe(true);
    expect(JSON.parse(fs.readFileSync(legacy, 'utf8')).version).toBe(2);
    const results = await Promise.all([worker(false), worker(false)]);
    expect(results.map(r => r.stdout.trim()).sort()).toEqual(['T-1', 'T-2']);
    expect(readCounter(store).last).toBe(2);
    expect(fs.existsSync(legacy + '.lock')).toBe(false);
    expect(reserveTickets(store, nextTicket)).toBe('T-3');
  });

  it('rolls back a rejected reservation and refuses a swapped database or a corrupt import', () => {
    const store = ticketStore(file)!;
    const legacy = path.join(root, '.git', 'canopytag-tickets.json');
    fs.writeFileSync(legacy, '{');
    expect(() => reserveTickets(store, nextTicket)).toThrow();
    expect(fs.readFileSync(legacy, 'utf8')).toBe('{');
    fs.unlinkSync(legacy);
    expect(reserveTickets(store, nextTicket)).toBe('T-1');
    expect(() => reserveTickets(store, state => { nextTicket(state); throw new Error('Abort'); })).toThrow('Abort');
    expect(reserveTickets(store, nextTicket)).toBe('T-2');
    const other = path.join(root, 'other.sqlite');
    reserveTickets(other, nextTicket);
    fs.copyFileSync(other, store);
    expect(() => readCounter(store)).toThrow(/mismatched/);
    expect(() => reserveTickets(store, nextTicket)).toThrow(/mismatched/);
  });

  it('previews without side effects, backs up the originals, preserves aliases and skips a repeat run', () => {
    const original = fs.readFileSync(file);
    const preview = numberTodos(file);
    expect(preview.changes).toContainEqual({ from: old, to: 'T-13' });
    expect(preview.changes).toContainEqual({ from: newer, to: 'T-14' });
    expect(fs.readFileSync(file)).toEqual(original);
    expect(fs.existsSync(ticketStore(file)!)).toBe(false);
    expect(() => numberTodos(file, { apply: true, agentName: 'test' })).toThrow(/issuer/);
    const result = numberTodos(file, apply);
    expect(result.changes).toEqual(preview.changes);
    expect(fs.readFileSync(path.join(result.backup!, 'canopy.json'))).toEqual(original);
    const canopy = readCanopy(file);
    const archive = readRepoArchive(file);
    const tasks = canopy.projects![project].todos!;
    expect(tasks[0]).toMatchObject({ id: 'T-13', aliases: [old], text: 'Preserve ' + old });
    expect(tasks[1]).toMatchObject({ id: 'T-4', aliases: ['RT-004'], dependencies: [{ taskId: 'T-13' }] });
    expect(buildTodoHistory(canopy, archive, { id: old })).toContain('T-13');
    expect(buildTodoHistory(canopy, archive, { id: 'RT-XAAB' })).toContain('T-13');
    expect(resolveTodoLink(canopy, old)).toEqual({ projectId: project, id: 'T-13' });
    expect(restoreTodo(canopy, archive, { file: 'a.ts', id: 'RT-012' }).todo.id).toBe('T-12');
    updateTodo(canopy, { id: newer, status: 'done' }, agent);
    archiveTodo(canopy, archive, { file: 'a.ts', id: newer });
    expect(restoreTodo(canopy, archive, { file: 'a.ts', id: newer }).todo.id).toBe('T-14');
    const bytes = () => fs.readdirSync(dir).map(name => fs.readFileSync(path.join(dir, name), 'utf8'));
    const before = bytes();
    expect(numberTodos(file, apply).changes).toEqual([]);
    expect(bytes()).toEqual(before);
  });

  it('keeps remote work provisional until selected, including Activity undo records', () => {
    git('remote', 'add', 'origin', 'https://example.invalid/repo');
    handleAddTodo(file, { file: 'a.ts', text: 'Remote', priority: 1, agent_name: 'test' });
    const ref = readCanopy(file).files['a.ts'].todos![1].id;
    expect(ref).toMatch(/^RT-X/);
    numberTodos(file, apply);
    const todo = readCanopy(file).files['a.ts'].todos![1];
    expect(todo.id).toBe('T-15');
    expect(readAgentManifest(path.join(dir, 'agent_manifest.json')).entries[0].undo)
      .toMatchObject({ todoId: todo.id, todo: { id: todo.id, aliases: [ref] } });
    expect(handleAddTodo(file, { project, text: 'Local', priority: 1, agent_name: 'test' })).toContain('T-16');
  });

  it('links full old IDs from claims and pull requests, canonicalizes new dependencies and closes by alias', () => {
    numberTodos(file, apply);
    const canopy = readCanopy(file);
    const prs = [{ number: 8, state: 'OPEN', body: 'Tracks: ' + old + ' · ' + project }];
    const since = new Date(0);
    expect(buildProjectStatus(project, canopy.projects![project], { since, pullRequests: prs }).inFlight[0].todoId).toBe('T-13');
    expect(buildGlance({ label: 'Test', canopy, since, pullRequests: prs,
      claims: [{ id: 'c', owner: 'test', source: 'local', summary: old, todoId: old }],
    }).gaps.missing).toEqual([]);
    expect(updateTodo(canopy, { id: 'RT-004', dependencies: [{ type: 'depends_on', task_id: old }] }, agent)
      .todo.dependencies?.[0].taskId).toBe('T-13');
    const body = path.join(root, 'pr.txt');
    fs.writeFileSync(body, 'Closes: ' + old + ' · ' + project);
    command('from-pr', '--body', body, '--merged', '--pr', '8');
    expect(readCanopy(file).projects![project].todos![0]).toMatchObject({ id: 'T-13', status: 'done' });
  });

  it('reuses reservations across replays but blocks a different task requesting an issued number', () => {
    const result = numberTodos(file, apply);
    for (const name of ['canopy.json', 'canopy_archive.json']) {
      fs.copyFileSync(path.join(result.backup!, name), path.join(dir, name));
    }
    expect(numberTodos(file).changes).toEqual(result.changes);
    expect(issueTicket(file, readCanopy(file), readRepoArchive(file))).toBe('T-15');
    put('canopy.json', { version: 1, files: { 'b.ts': { todos: [task('RT-015', 4)] } } });
    expect(() => numberTodos(file, apply)).toThrow(/already reserved/);
  });

  it('restores all originals on an Activity write failure and allows a safe retry', () => {
    const before = fs.readFileSync(file);
    const archive = fs.readFileSync(path.join(dir, 'canopy_archive.json'));
    const obstruction = path.join(dir, 'agent_manifest.json.tmp');
    fs.mkdirSync(obstruction);
    expect(() => numberTodos(file, apply)).toThrow(/Original records saved/);
    expect(fs.readFileSync(file)).toEqual(before);
    expect(fs.readFileSync(path.join(dir, 'canopy_archive.json'))).toEqual(archive);
    expect(fs.existsSync(path.join(dir, 'agent_manifest.json'))).toBe(false);
    fs.rmdirSync(obstruction);
    expect(numberTodos(file, apply).changes).toContainEqual({ from: old, to: 'T-13' });
  });

  it('refuses ambiguous aliases and a damaged counter, and marks a duplicate introduced by merging', () => {
    const original = fs.readFileSync(file);
    put('canopy_archive.json', { version: 1, items: [
      { kind: 'todo', file_path: 'a.ts', archived_at: '2026-01-04', item: task(old, 2) },
    ] });
    expect(() => numberTodos(file, apply)).toThrow(/ambiguous/);
    expect(fs.readFileSync(file)).toEqual(original);
    fs.writeFileSync(ticketStore(file)!, '{');
    expect(() => issueTicket(file, readCanopy(file), readRepoArchive(file))).toThrow();
    const base = { version: 1, files: { a: {}, b: {} } };
    const ours = { ...base, files: { ...base.files, a: { todos: [{ id: 'T-1', aliases: [old] }] } } };
    const theirs = { ...base, files: { ...base.files, b: { todos: [{ id: old }] } } };
    expect(mergeMetadataDocument('canopy.json', base, ours, theirs).preview.conflicts)
      .toContainEqual(expect.objectContaining({ kind: 'id-collision', id: old }));
  });
});
