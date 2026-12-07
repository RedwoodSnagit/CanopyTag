import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseOwner } from '../projects';
import { applyClears, buildTodoHistory, parseDependency, parseResource } from '../todos';
import { readCanopy, readRepoArchive } from '../../backend/lib/canopy';

const tsxCli = path.join(import.meta.dirname, '..', '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');
const cliDir = path.join(import.meta.dirname, '..');
let repoRoot: string;

function cli(script: 'todos' | 'projects', args: string[]) {
  return spawnSync(process.execPath, [tsxCli, path.join(cliDir, `${script}.ts`), ...args, '--repo', repoRoot], {
    encoding: 'utf-8',
    env: { ...process.env, CANOPYTAG_AGENT_NAME: '', CANOPYTAG_AGENT_SESSION: '', MCP_CLIENT_NAME: '', REPO_ROOT: '' },
  });
}

const canopy = () => JSON.parse(fs.readFileSync(path.join(repoRoot, 'canopytag', 'canopy.json'), 'utf-8'));
const manifest = () => JSON.parse(fs.readFileSync(path.join(repoRoot, 'canopytag', 'agent_manifest.json'), 'utf-8'));

beforeEach(() => {
  repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-create-cli-'));
  fs.mkdirSync(path.join(repoRoot, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repoRoot, 'canopytag'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, 'src', 'a.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(repoRoot, 'canopytag', 'canopy.json'), JSON.stringify({
    version: 1, repo_root: '', files: { 'src/a.ts': { summary: 'A' } }, features: {},
  }));
});

afterEach(() => fs.rmSync(repoRoot, { recursive: true, force: true }));

// Each case starts tsx subprocesses, which take seconds on a loaded Windows machine.
describe('creating work from the CLI', { timeout: 30_000 }, () => {
  it('creates a project and its TODO with attribution and Activity entries', () => {
    const project = cli('projects', [
      'add', '--name', 'Demo work', '--description', 'Why it matters', '--owner', 'human:pat',
      '--file', 'src/a.ts', '--question', 'Which first?', '--agent-name', 'Test Model 1',
    ]);
    expect(project.status).toBe(0);
    const [projectId] = Object.keys(canopy().projects);
    expect(projectId).toMatch(/^PRJ-X[0-9A-F]{20}$/);
    expect(project.stdout).toContain(`Created project ${projectId}: Demo work`);

    const todo = cli('todos', [
      'add', '--project', projectId, '--text', 'Do the first thing', '--priority', '2',
      '--tag', 'dogfood', '--agent-name', 'Test Model 1', '--agent-session', 'run-7',
    ]);
    expect(todo.status).toBe(0);
    expect(todo.stdout).toContain(`(P2) to project ${projectId}`);

    const stored = canopy().projects[projectId];
    expect(stored.owners).toEqual([{ role: 'human', name: 'pat' }]);
    expect(stored.files).toEqual(['src/a.ts']);
    // canopy.json stores snake_case keys on disk.
    expect(stored.open_questions).toEqual(['Which first?']);
    expect(stored.todos[0]).toMatchObject({
      id: expect.stringMatching(/^RT-X[0-9A-F]{20}$/),
      text: 'Do the first thing', priority: 2, tags: ['dogfood'], status: 'open',
    });
    expect(stored.todos[0].created_by).toMatchObject({ role: 'agent', name: 'Test Model 1', session: 'run-7' });
    expect(manifest().entries.map((entry: { kind: string }) => entry.kind)).toEqual(['project-create', 'todo']);
  });

  it('adds a file TODO at the default priority', () => {
    const todo = cli('todos', ['add', '--file', 'src/a.ts', '--text', 'Explain A', '--agent-name', 'Test Model 1']);
    expect(todo.status).toBe(0);
    expect(canopy().files['src/a.ts'].todos[0]).toMatchObject({ text: 'Explain A', priority: 3 });
  });

  it('refuses unattributed writes, unknown projects, and malformed owners', () => {
    const unattributed = cli('todos', ['add', '--file', 'src/a.ts', '--text', 'X']);
    expect(unattributed.status).toBe(1);
    expect(unattributed.stderr).toContain('--agent-name');

    const missing = cli('todos', ['add', '--project', 'PRJ-404', '--text', 'X', '--agent-name', 'Test Model 1']);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('Project not found');

    const owner = cli('projects', ['add', '--name', 'Bad', '--owner', 'robot', '--agent-name', 'Test Model 1']);
    expect(owner.status).toBe(1);
    expect(owner.stderr).toContain('Owner must be');
    expect(canopy().projects ?? {}).toEqual({});
  });
});

// One update process carries every packet flag; the parsers and clear rules
// are covered in process below, so this file adds little subprocess load.
describe('updating a project TODO packet from the CLI', { timeout: 30_000 }, () => {
  const seed = { role: 'agent', name: 'Seed' };
  const todo = (id: string, extra = {}) => ({
    id, text: `Task ${id}`, priority: 3, status: 'open', created_at: '2026-04-01T00:00:00Z', created_by: seed, ...extra,
  });
  const agent = ['--agent-name', 'Test Model 1'];

  beforeEach(() => {
    const stored = canopy();
    stored.projects = {
      'PRJ-001': {
        id: 'PRJ-001', name: 'Demo work', status: 'active', created_at: '2026-04-01T00:00:00Z', created_by: seed,
        todos: [todo('RT-001'), todo('RT-002', { reviewers: ['human'] })],
      },
    };
    fs.writeFileSync(path.join(repoRoot, 'canopytag', 'canopy.json'), JSON.stringify(stored));
  });

  it('writes lanes, acceptance, edges, resources and a pull request link, and clears a list', () => {
    const update = cli('todos', [
      'update', 'RT-002', '--project', 'PRJ-001', '--owner', 'agent:codex', '--clear', 'reviewers',
      '--why-now', 'Unblocks the rollup', '--acceptance', 'Shows lanes', '--acceptance', 'Shows PRs',
      '--dependency', 'depends_on:RT-001:needs the list: first', '--owned-path', 'src/',
      '--resource', 'test:validates:src/a.test.ts', '--pr', 'https://github.com/acme/app/pull/5', ...agent,
    ]);
    expect(update.stderr).toBe('');
    expect(update.status).toBe(0);
    const stored = canopy().projects['PRJ-001'].todos[1];
    expect(stored).toMatchObject({
      owners: [{ role: 'agent', name: 'codex' }],
      why_now: 'Unblocks the rollup',
      acceptance: ['Shows lanes', 'Shows PRs'],
      dependencies: [{ type: 'depends_on', task_id: 'RT-001', reason: 'needs the list: first' }],
      owned_paths: ['src/'],
      resources: [{ kind: 'test', role: 'validates', ref: 'src/a.test.ts' }],
    });
    expect(stored).not.toHaveProperty('reviewers');
    expect(stored.receipts[0].resources).toEqual([{ kind: 'pull_request', role: 'implements', ref: 'acme/app#5' }]);

    const canopyPath = path.join(repoRoot, 'canopytag', 'canopy.json');
    expect(buildTodoHistory(readCanopy(canopyPath), readRepoArchive(canopyPath), { id: 'RT-002' }))
      .toContain('Pull requests: acme/app#5');
  });

  it('explains a malformed flag and writes nothing', () => {
    const before = JSON.stringify(canopy());
    const attempt = cli('todos', ['update', 'RT-002', '--project', 'PRJ-001', '--dependency', 'after:RT-001', ...agent]);
    expect(attempt.status).toBe(1);
    expect(attempt.stderr).toContain('Dependency must be');
    expect(JSON.stringify(canopy())).toBe(before);
  });
});

describe('parseOwner', () => {
  it('accepts bare roles and role:name', () => {
    expect(parseOwner('agent')).toBe('agent');
    expect(parseOwner('agent:codex')).toEqual({ role: 'agent', name: 'codex' });
  });
});

describe('packet flag parsers', () => {
  it('keeps colons in reasons and refs', () => {
    expect(parseDependency('blocks:RT-002:waits: on review')).toEqual({ type: 'blocks', task_id: 'RT-002', reason: 'waits: on review' });
    expect(parseDependency('related:RT-003')).toEqual({ type: 'related', task_id: 'RT-003' });
    expect(parseResource('documentation:reference:https://example.com/a:b'))
      .toEqual({ kind: 'documentation', role: 'reference', ref: 'https://example.com/a:b' });
  });

  it('refuses malformed edges and resources', () => {
    expect(() => parseDependency('after:RT-001')).toThrow('Dependency must be');
    expect(() => parseDependency('blocks:')).toThrow('Dependency must be');
    expect(() => parseResource('test:validates')).toThrow('Resource must be');
    expect(() => parseResource('pr:implements:#5')).toThrow('Resource must be');
  });

  it('clears text fields to null and lists to [], refusing unknown names and conflicts', () => {
    expect(applyClears({ tags: undefined }, ['why-now', 'tags'])).toEqual({ tags: [], why_now: null });
    expect(() => applyClears({}, ['constructor'])).toThrow('Cannot clear');
    expect(() => applyClears({ acceptance: ['x'] }, ['acceptance'])).toThrow('conflicts');
  });
});
