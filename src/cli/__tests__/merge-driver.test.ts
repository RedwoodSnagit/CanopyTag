import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMergeDriver } from '../merge-driver';
import { applyMergeDriverSetup, mergeDriverCommand, planMergeDriverSetup, removeMergeDriverSetup } from '../setup';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-merge-driver-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const todo = (id: string, text: string) => ({ id, text, priority: 2, status: 'open', created_at: '2026-12-01T00:00:00Z', created_by: 'human' });
const canopy = (todos: object[], extra: object = {}) => ({ version: 1, repo_root: '', ...extra, files: { 'src/a.ts': { todos } }, features: {} });
const entry = (id: string) => ({ id, created_at: '2026-12-01T00:00:00Z', author: 'human', status: 'pending', kind: 'todo', headline: id });

function sides(name: string, base: object, ours: object, theirs: object) {
  const write = (side: string, value: object) => {
    const file = path.join(dir, `${side}-${name}`);
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
    return file;
  };
  return { base: write('base', base), ours: write('ours', ours), theirs: write('theirs', theirs), display: `canopytag/${name}` };
}

describe('runMergeDriver', () => {
  it('merges Activity appended on both sides, in both orders kept', () => {
    const f = sides('agent_manifest.json', { entries: [entry('AM-1')] }, { entries: [entry('AM-1'), entry('AM-2')] },
      { entries: [entry('AM-1'), entry('AM-3')] });
    expect(runMergeDriver(f.base, f.ours, f.theirs, f.display).status).toBe(0);
    const merged = JSON.parse(fs.readFileSync(f.ours, 'utf-8'));
    expect(merged.entries.map((item: { id: string }) => item.id).sort()).toEqual(['AM-1', 'AM-2', 'AM-3']);
  });

  it('merges edits to different TODOs and drops the legacy last_modified_at', () => {
    const base = canopy([todo('RT-1', 'One'), todo('RT-2', 'Two')], { last_modified_at: '2026-12-01T00:00:00Z' });
    const ours = canopy([todo('RT-1', 'One, edited'), todo('RT-2', 'Two')], { last_modified_at: '2026-12-02T00:00:00Z' });
    const theirs = canopy([todo('RT-1', 'One'), todo('RT-2', 'Two, edited')], { last_modified_at: '2026-12-03T00:00:00Z' });
    const f = sides('canopy.json', base, ours, theirs);
    const result = runMergeDriver(f.base, f.ours, f.theirs, f.display);
    expect(result.status, result.message).toBe(0);
    const merged = JSON.parse(fs.readFileSync(f.ours, 'utf-8'));
    expect(merged.files['src/a.ts'].todos.map((item: { text: string }) => item.text)).toEqual(['One, edited', 'Two, edited']);
    expect(merged.last_modified_at).toBeUndefined();
  });

  it('stops on a real record conflict, with conflict markers and the record named', () => {
    const f = sides('canopy.json', canopy([todo('RT-1', 'One')]), canopy([todo('RT-1', 'Ours')]), canopy([todo('RT-1', 'Theirs')]));
    const result = runMergeDriver(f.base, f.ours, f.theirs, f.display);
    expect(result.status).toBe(1);
    expect(result.message).toContain('different-edits at files › src/a.ts › todos › RT-1 › text');
    expect(fs.readFileSync(f.ours, 'utf-8')).toContain('<<<<<<< ours');
  });

  it('leaves other files to Git\'s line merge', () => {
    const f = sides('notes.json', { a: 1 }, { a: 2 }, { a: 1 });
    expect(runMergeDriver(f.base, f.ours, f.theirs, 'notes.json').message).toContain('not a CanopyTag metadata file');
  });
});

describe('setup merge-driver with a real Git merge', { timeout: 60_000 }, () => {
  const git = (...args: string[]) => {
    const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args],
      { cwd: dir, encoding: 'utf-8' });
    return { ...result, stdout: result.stdout.trim() };
  };
  const writeJson = (file: string, value: object) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), JSON.stringify(value, null, 2) + '\n');
  };
  const commitBoth = (message: string) => { git('add', '-A'); git('commit', '-q', '-m', message); };

  it('registers locally, merges two branches that each wrote the metadata, and removes cleanly', () => {
    git('init', '-q', '-b', 'main');
    writeJson('canopytag/canopy.json', canopy([todo('RT-1', 'One'), todo('RT-2', 'Two')]));
    writeJson('canopytag/agent_manifest.json', { entries: [entry('AM-1')] });
    commitBoth('base');
    git('checkout', '-q', '-b', 'topic');
    writeJson('canopytag/canopy.json', canopy([todo('RT-1', 'One, topic'), todo('RT-2', 'Two')]));
    writeJson('canopytag/agent_manifest.json', { entries: [entry('AM-1'), entry('AM-2')] });
    commitBoth('topic');
    git('checkout', '-q', 'main');
    writeJson('canopytag/canopy.json', canopy([todo('RT-1', 'One'), todo('RT-2', 'Two, main')]));
    writeJson('canopytag/agent_manifest.json', { entries: [entry('AM-1'), entry('AM-3')] });
    commitBoth('main');

    const plan = planMergeDriverSetup(dir);
    expect(plan.attributesFile.replace(/\\/g, '/')).toMatch(/\.git\/info\/attributes$/);
    expect(plan.config[1][1]).toBe(mergeDriverCommand());
    applyMergeDriverSetup(dir, plan);
    expect(planMergeDriverSetup(dir).attributeLines).toEqual([]);  // idempotent

    const merge = git('merge', '--no-edit', 'topic');
    expect(merge.status, merge.stdout + merge.stderr).toBe(0);
    const merged = JSON.parse(fs.readFileSync(path.join(dir, 'canopytag', 'canopy.json'), 'utf-8'));
    expect(merged.files['src/a.ts'].todos.map((item: { text: string }) => item.text)).toEqual(['One, topic', 'Two, main']);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'canopytag', 'agent_manifest.json'), 'utf-8'));
    expect(manifest.entries.map((item: { id: string }) => item.id).sort()).toEqual(['AM-1', 'AM-2', 'AM-3']);

    expect(removeMergeDriverSetup(dir)).toHaveLength(2);
    expect(git('config', '--local', '--get', 'merge.canopytag.driver').status).not.toBe(0);
    expect(fs.readFileSync(plan.attributesFile, 'utf-8')).not.toContain('merge=canopytag');
  });
});
