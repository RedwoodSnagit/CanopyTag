import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseOwner } from '../projects';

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
    expect(project.stdout).toContain('Created project PRJ-001: Demo work');

    const todo = cli('todos', [
      'add', '--project', 'PRJ-001', '--text', 'Do the first thing', '--priority', '2',
      '--tag', 'dogfood', '--agent-name', 'Test Model 1', '--agent-session', 'run-7',
    ]);
    expect(todo.status).toBe(0);
    expect(todo.stdout).toMatch(/Added TODO \S+ \(P2\) to project PRJ-001/);

    const stored = canopy().projects['PRJ-001'];
    expect(stored.owners).toEqual([{ role: 'human', name: 'pat' }]);
    expect(stored.files).toEqual(['src/a.ts']);
    // canopy.json stores snake_case keys on disk.
    expect(stored.open_questions).toEqual(['Which first?']);
    expect(stored.todos[0]).toMatchObject({ text: 'Do the first thing', priority: 2, tags: ['dogfood'], status: 'open' });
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

describe('parseOwner', () => {
  it('accepts bare roles and role:name', () => {
    expect(parseOwner('agent')).toBe('agent');
    expect(parseOwner('agent:codex')).toEqual({ role: 'agent', name: 'codex' });
  });
});
