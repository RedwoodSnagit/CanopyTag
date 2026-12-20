import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { readCanopy, readRepoArchive } from '../lib/canopy';
import { numberProjects } from '../lib/project-numbering';
import { issueTicket, ticketStore } from '../lib/todo-tickets';
import { resolveTodoLink } from '../lib/active-work';
import { readAgentManifest } from '../lib/agent-manifest';
import { mergeMetadataDocument } from '../lib/metadata-merge';
import { findProject } from '../../cli/projects';
import { buildGlance } from '../../cli/glance';
import { handleAddProject, handleUpdateProject } from '../../mcp/tools/writes';

const old = 'PRJ-XABCDEF1234';
const next = 'PRJ-005';
const task = { id: 'T-8', text: 'Review ' + old, created_at: '2025-11-09', priority: 1, status: 'open' };
const original = { id: old, name: 'Example', created_at: '2025-10-01', status: 'active', todos: [task] };
const options = { apply: true, issuer: true, agentName: 'test', reserveThrough: 4 };
let root: string, file: string, dir: string;
const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
const put = (name: string, value: object) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-projects-'));
  git('init', '-q');
  dir = path.join(root, 'canopytag');
  fs.mkdirSync(dir);
  file = path.join(dir, 'canopy.json');
  put('canopy.json', { version: 1, repo_root: '', files: {}, projects: {
    'PRJ-003': { id: 'PRJ-003', name: 'Three', status: 'done' }, [old]: original,
  } });
  put('canopy_archive.json', { version: 1, items: [
    { kind: 'todo', project_id: old, archived_at: '2026-01-01', item: { ...task, id: 'T-7' } },
  ] });
  put('agent_manifest.json', { version: 1, entries: [
    { id: 'AM-1', project_id: old, headline: 'Created ' + old,
      undo: { type: 'project-create', project_id: old, project: original } },
    { id: 'AM-2', project_id: old, undo: { type: 'project-update', project_id: old, before: {}, after: {} } },
  ] });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('project numbers', { timeout: 30000 }, () => {
  it('previews without issuing, preserves scope and history, and accepts both names', () => {
    const before = fs.readFileSync(file);
    expect(numberProjects(file, { reserveThrough: 4 }).changes).toEqual([{ from: old, to: next }]);
    expect(fs.existsSync(ticketStore(file)!)).toBe(false);
    expect(() => numberProjects(file, { ...options, issuer: false })).toThrow(/issuer/);
    const result = numberProjects(file, options);
    expect(fs.readFileSync(path.join(result.backup!, 'canopy.json'))).toEqual(before);
    const after = fs.readFileSync(file);
    expect(numberProjects(file, options).changes).toEqual([]);
    expect(fs.readFileSync(file)).toEqual(after);
    const c = readCanopy(file);
    expect(findProject(c, old)).toEqual(findProject(c, next));
    expect(c.projects![next]).toMatchObject({ aliases: [old], todos: [{ id: task.id, text: task.text }] });
    expect(resolveTodoLink(c, task.id, undefined, old)).toEqual({ id: task.id, projectId: next });
    expect(readRepoArchive(file).items[0]).toMatchObject({ projectId: next });
    const log = readAgentManifest(path.join(dir, 'agent_manifest.json'));
    expect(log.entries[0]).toMatchObject({ projectId: next, headline: 'Created ' + old,
      undo: { projectId: next, project: { id: next, aliases: [old] } } });
    expect(log.entries[1].undo).toMatchObject({ projectId: next });
    expect(log.entries).toHaveLength(3);
    const pr = { number: 5, state: 'OPEN', body: 'Tracks: T-8 · ' + old };
    expect(buildGlance({ label: 'Test', canopy: c, since: new Date(0), pullRequests: [pr] }).gaps.missing).toEqual([]);
    handleUpdateProject(file, { project: old, description: 'Found', agent_name: 'test' });
    expect(readCanopy(file).projects![next].description).toBe('Found');
    expect(() => handleAddProject(file, { id: old, name: 'Duplicate', agent_name: 'test' })).toThrow(/already exists/);
    expect(() => handleAddProject(file, { id: 'PRJ-004', name: 'Reserved', agent_name: 'test' })).toThrow(/reserved/);
    expect(issueTicket(file, c, readRepoArchive(file))).toBe('T-9');
    expect(handleAddProject(file, { name: 'Six', agent_name: 'test' })).toContain('PRJ-006');
  });

  it('shares reservations across sibling worktrees, including concurrent creation and replay', async () => {
    git('add', 'canopytag');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'base');
    const sibling = path.join(root, 'other');
    git('worktree', 'add', '-q', '--detach', sibling, 'HEAD');
    numberProjects(file, options);
    const run = promisify(execFile);
    const add = (repo: string) => run(process.execPath, [
      '--import', 'tsx', 'src/cli/projects.ts', 'add', '--repo', repo, '--name', 'New', '--agent-name', 'test',
    ]);
    const results = await Promise.all([add(root), add(sibling)]);
    expect(results.map(r => r.stdout.match(/PRJ-\d+/)?.[0]).sort()).toEqual(['PRJ-006', 'PRJ-007']);
    const second = path.join(sibling, 'canopytag/canopy.json');
    expect(numberProjects(second, options).changes).toEqual([{ from: old, to: next }]);
    const body = path.join(root, 'pr.txt');
    fs.writeFileSync(body, 'Closes: T-8 · ' + old);
    await run(process.execPath, ['--import', 'tsx', 'src/cli/todos.ts', 'from-pr', '--repo', sibling,
      '--body', body, '--merged', '--pr', '8', '--agent-name', 'test']);
    expect(readCanopy(second).projects![next].todos![0].status).toBe('done');
  });

  it('keeps other clones provisional and rejects ambiguous identities before writing', () => {
    git('remote', 'add', 'origin', 'https://example.invalid/demo');
    expect(handleAddProject(file, { name: 'Other', agent_name: 'test' })).toMatch(/PRJ-X[0-9A-F]{10}/);
    const base = { version: 1, files: {}, projects: {} };
    const ours = { ...base, projects: { [next]: { id: next, aliases: [old] } } };
    const theirs = { ...base, projects: { [old]: { id: old } } };
    expect(mergeMetadataDocument('canopy.json', base, ours, theirs).preview.conflicts)
      .toContainEqual(expect.objectContaining({ kind: 'id-collision', id: old }));
    put('canopy.json', { ...base, projects: { ...ours.projects, ...theirs.projects } });
    const before = fs.readFileSync(file);
    expect(() => numberProjects(file, options)).toThrow(/ambiguous/);
    expect(fs.readFileSync(file)).toEqual(before);
  });

  it('restores all three documents on write failure and retries the same reservation', () => {
    const paths = ['canopy.json', 'canopy_archive.json', 'agent_manifest.json'].map(name => path.join(dir, name));
    const before = paths.map(p => fs.readFileSync(p));
    const obstruction = path.join(dir, 'agent_manifest.json.tmp');
    fs.mkdirSync(obstruction);
    expect(() => numberProjects(file, options)).toThrow(/Original records saved/);
    expect(paths.map(p => fs.readFileSync(p))).toEqual(before);
    fs.rmdirSync(obstruction);
    expect(numberProjects(file, options).changes).toEqual([{ from: old, to: next }]);
  });

  it('starts an independent project sequence on an empty local Git repository', () => {
    put('canopy.json', { version: 1, files: {}, projects: {} });
    put('canopy_archive.json', { version: 1, items: [] });
    put('agent_manifest.json', { version: 1, entries: [] });
    expect(handleAddProject(file, { name: 'First', agent_name: 'test' })).toContain('PRJ-001');
    expect(issueTicket(file, readCanopy(file), readRepoArchive(file))).toBe('T-1');
    expect(handleAddProject(file, { name: 'Second', agent_name: 'test' })).toContain('PRJ-002');
  });

  it('fails closed when the same old ID appears on a different project after rollback', () => {
    numberProjects(file, options);
    put('canopy.json', { version: 1, files: {}, projects: { [old]: { ...original, created_at: '2025-12-20' } } });
    expect(() => numberProjects(file, options)).toThrow(/Conflicting project reservation/);
  });
});
