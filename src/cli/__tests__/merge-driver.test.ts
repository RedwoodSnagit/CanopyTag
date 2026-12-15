import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFLICT_EXIT, runMergeDriver } from '../merge-driver';
import {
  applyMergeDriverSetup, inspectMergeDriverSetup, mergeDriverCommand, planMergeDriverSetup, removeMergeDriverSetup,
} from '../setup';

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
  it('stops on a duplicated key even if a line merge would succeed without markers', () => {
    const f = sides('canopy.json', canopy([]), canopy([]), canopy([]));
    const duplicate = '{"version":1,"files":{"a.ts":{"todos":[]},"a.ts":{"summary":"from another edit"}}}\n';
    fs.writeFileSync(f.theirs, duplicate);
    const result = runMergeDriver(f.base, f.ours, f.theirs, f.display);
    expect(result.status).toBe(CONFLICT_EXIT);
    expect(result.message).toContain('Duplicate JSON key "a.ts"');
    expect(fs.readFileSync(f.ours, 'utf8')).toBe(duplicate);

    fs.writeFileSync(f.base, 'malformed');
    fs.writeFileSync(f.ours, 'malformed');
    const fallback = runMergeDriver(f.base, f.ours, f.theirs, f.display);
    expect(fallback.status).toBe(CONFLICT_EXIT);
    expect(fallback.message).toContain('Duplicate JSON key "a.ts"');
  });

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
    expect(result.status).toBe(CONFLICT_EXIT);
    expect(result.message).toContain('different-edits at files › src/a.ts › todos › RT-1 › text');
    expect(fs.readFileSync(f.ours, 'utf-8')).toContain('<<<<<<< ours');
  });

  it('uses the marker size Git passes', () => {
    const f = sides('canopy.json', canopy([todo('RT-1', 'One')]), canopy([todo('RT-1', 'Ours')]), canopy([todo('RT-1', 'Theirs')]));
    expect(runMergeDriver(f.base, f.ours, f.theirs, f.display, 9).status).toBe(CONFLICT_EXIT);
    expect(fs.readFileSync(f.ours, 'utf-8')).toContain('<<<<<<<<< ours');
  });

  it('says so when records conflict but the line merge left no markers', () => {
    const base = { version: 1, files: { 'src/a.ts': { todos: [] }, 'src/b.ts': { todos: [] } }, features: {} };
    const ours = { ...base, files: { ...base.files, 'src/a.ts': { todos: [todo('RT-X1', 'On a')] } } };
    const theirs = { ...base, files: { ...base.files, 'src/b.ts': { todos: [todo('RT-X1', 'On b')] } } };
    const f = sides('canopy.json', base, ours, theirs);
    const result = runMergeDriver(f.base, f.ours, f.theirs, f.display);
    expect(result.status).toBe(CONFLICT_EXIT);
    expect(result.message).toContain('Git reports a conflict, but the line merge left no markers: fix these records before git add.');
    expect(result.message).toContain('id-collision RT-X1');
    expect(fs.readFileSync(f.ours, 'utf-8')).not.toContain('<<<<<<<');
  });

  it('keeps each side\'s appended run together, ours first, and counts records', () => {
    const f = sides('agent_manifest.json', { entries: [entry('AM-1')] },
      { entries: [entry('AM-1'), entry('AM-2'), entry('AM-3')] }, { entries: [entry('AM-1'), entry('AM-4'), entry('AM-5')] });
    const result = runMergeDriver(f.base, f.ours, f.theirs, f.display);
    expect(result.message).toContain('merged 4 changed records.');
    expect(JSON.parse(fs.readFileSync(f.ours, 'utf-8')).entries.map((item: { id: string }) => item.id))
      .toEqual(['AM-1', 'AM-2', 'AM-3', 'AM-4', 'AM-5']);
    const same = sides('agent_manifest.json', { entries: [entry('AM-1')] },
      { entries: [entry('AM-1'), entry('AM-2')] }, { entries: [entry('AM-1'), entry('AM-2')] });
    expect(runMergeDriver(same.base, same.ours, same.theirs, same.display).message).toContain('merged 1 changed record.');
  });
});

describe('reference checks in a one-document merge', () => {
  const T0 = '2026-12-01T00:00:00Z';
  const T1 = '2026-12-02T00:00:00Z';
  const comment = (id: string, created_at = T0) => ({ id, type: 'note', text: id, author: 'human', created_at });
  const linked = (id: string, file: string, commentId: string, created_at = T0) =>
    ({ ...todo(id, id), source_comment: { file, comment_id: commentId, created_at } });
  const doc = (files: object, projects: object = {}) => ({ version: 1, features: {}, files, projects });
  const run = (base: object, ours: object, theirs: object) => {
    const f = sides('canopy.json', base, ours, theirs);
    return runMergeDriver(f.base, f.ours, f.theirs, f.display);
  };

  it('A: archiving a linked comment on one side does not block an unrelated edit on the other', () => {
    const base = doc({ 'src/a.ts': { comments: [comment('RC-C1')], todos: [linked('RT-L', 'src/a.ts', 'RC-C1')] } });
    const ours = doc({ 'src/a.ts': { comments: [], todos: [linked('RT-L', 'src/a.ts', 'RC-C1')] } });
    const theirs = doc({ 'src/a.ts': { comments: [comment('RC-C1')], todos: [linked('RT-L', 'src/a.ts', 'RC-C1'), todo('RT-N', 'New')] } });
    expect(run(base, ours, theirs).status).toBe(0);
  });

  it('B: a follow-up to a comment the other side deleted is still a conflict', () => {
    const base = doc({ 'src/a.ts': { comments: [comment('RC-C1')], todos: [] } });
    const ours = doc({ 'src/a.ts': { comments: [], todos: [] } });
    const theirs = doc({ 'src/a.ts': { comments: [comment('RC-C1')], todos: [linked('RT-F', 'src/a.ts', 'RC-C1')] } });
    const result = run(base, ours, theirs);
    expect(result.status).toBe(CONFLICT_EXIT);
    expect(result.message).toContain('dangling-reference RC-C1');
  });

  it('D: a new dangling target at a TODO that already dangled on one side is still a conflict', () => {
    const base = doc({
      'src/a.ts': { comments: [comment('RC-C1')], todos: [linked('RT-L', 'src/a.ts', 'RC-C1')] },
      'src/g.ts': { comments: [comment('RC-C1', T1)] },
    });
    const ours = doc({ 'src/a.ts': { comments: [], todos: [linked('RT-L', 'src/a.ts', 'RC-C1')] }, 'src/g.ts': { comments: [] } });
    const theirs = doc({
      'src/a.ts': { comments: [comment('RC-C1')], todos: [linked('RT-L', 'src/g.ts', 'RC-C1', T1)] },
      'src/g.ts': { comments: [comment('RC-C1', T1)] },
    });
    const result = run(base, ours, theirs);
    expect(result.status).toBe(CONFLICT_EXIT);
    expect(result.message).toContain('dangling-reference RC-C1');
  });

  it('E1: a cycle one side already had does not excuse a cycle the merge completes', () => {
    const task = (id: string, ...deps: string[]) => ({ ...todo(id, id), dependencies: deps.map(task_id => ({ type: 'blocks', task_id })) });
    const project = (...todos: object[]) => ({ 'PRJ-1': { id: 'PRJ-1', name: 'P', status: 'active', todos } });
    const base = doc({}, project(task('RT-A'), task('RT-B'), task('RT-C')));
    const ours = doc({}, project(task('RT-A', 'RT-B', 'RT-C'), task('RT-B', 'RT-A'), task('RT-C')));
    const theirs = doc({}, project(task('RT-A'), task('RT-B'), task('RT-C', 'RT-B')));
    const result = run(base, ours, theirs);
    expect(result.status).toBe(CONFLICT_EXIT);
    expect(result.message).toContain('dependency-cycle');
  });

  it('R5-8: a comment without an ID, changed on both sides, is a conflict', () => {
    const legacy = (text: string) => ({ type: 'note', text, author: 'human', created_at: T0 });
    const card = (...comments: object[]) => doc({ 'src/a.ts': { comments } });
    expect(run(card(legacy('typo')), card(legacy('typo fixed by ours')), card(legacy('typo fixed by theirs'))).message)
      .toContain('different-edits at files › src/a.ts › comments');
    // One side backfills an ID, the other deletes the comment: not a resurrection.
    expect(run(card(legacy('typo')), card({ ...legacy('typo'), id: 'RC-016' }), card()).status).toBe(CONFLICT_EXIT);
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

    expect(removeMergeDriverSetup(dir).changed).toHaveLength(2);
    expect(git('config', '--local', '--get', 'merge.canopytag.driver').status).not.toBe(0);
    expect(fs.existsSync(plan.attributesFile)).toBe(false);  // it held only setup's lines
  });

  function conflictingBranches() {
    git('init', '-q', '-b', 'main');
    writeJson('canopytag/canopy.json', canopy([todo('RT-1', 'One')]));
    writeJson('canopytag/agent_manifest.json', { entries: [entry('AM-1')] });
    commitBoth('base');
    git('checkout', '-q', '-b', 'topic');
    writeJson('canopytag/canopy.json', canopy([todo('RT-1', 'One, topic')]));
    writeJson('canopytag/agent_manifest.json', { entries: [{ ...entry('AM-1'), headline: 'topic' }] });
    commitBoth('topic');
    git('checkout', '-q', 'main');
    writeJson('canopytag/canopy.json', canopy([todo('RT-1', 'One, main')]));
    writeJson('canopytag/agent_manifest.json', { entries: [{ ...entry('AM-1'), headline: 'main' }] });
    commitBoth('main');
  }
  const read = (file: string) => fs.readFileSync(path.join(dir, file), 'utf-8');

  it('falls back to Git\'s line merge, with markers, when the driver cannot start', () => {
    conflictingBranches();
    applyMergeDriverSetup(dir, planMergeDriverSetup(dir, { command: mergeDriverCommand(process.execPath, path.join(dir, 'gone', 'canopytag.mjs')) }));
    expect(git('merge', '--no-edit', 'topic').status).not.toBe(0);
    expect(read('canopytag/canopy.json')).toContain('<<<<<<< ours');
    expect(read('canopytag/canopy.json')).toContain('One, topic');
    expect(read('canopytag/agent_manifest.json')).toContain('<<<<<<< ours');
    expect(inspectMergeDriverSetup(dir)).toEqual([expect.objectContaining({ code: 'merge-driver-missing' })]);
  });

  it('merges once on a record conflict whose line merge is clean', () => {
    git('init', '-q', '-b', 'main');
    const files = (a: object[], b: object[]) => ({ version: 1, features: {}, files: { 'src/a.ts': { todos: a }, 'src/b.ts': { todos: b } } });
    writeJson('canopytag/canopy.json', files([], []));
    commitBoth('base');
    git('checkout', '-q', '-b', 'topic');
    writeJson('canopytag/canopy.json', files([], [todo('RT-X1', 'On b')]));
    commitBoth('topic');
    git('checkout', '-q', 'main');
    writeJson('canopytag/canopy.json', files([todo('RT-X1', 'On a')], []));
    commitBoth('main');
    applyMergeDriverSetup(dir, planMergeDriverSetup(dir));
    const merge = git('merge', '--no-edit', 'topic');
    expect(merge.status).not.toBe(0);
    expect(merge.stderr).toContain('left no markers');
    const merged = read('canopytag/canopy.json');
    expect(merged).not.toContain('<<<<<<<');
    expect(JSON.parse(merged).files['src/b.ts'].todos).toHaveLength(1);
  });

  it('quotes paths so Git and sh pass them through unchanged', () => {
    conflictingBranches();
    const odd = path.join(dir, `odd $HOME \`x\` it's 100%A%%`);
    fs.mkdirSync(odd);
    const probe = path.join(odd, 'probe.mjs');
    const log = path.join(dir, 'argv.json');
    fs.writeFileSync(probe, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(1)));`);
    applyMergeDriverSetup(dir, planMergeDriverSetup(dir, { command: mergeDriverCommand(process.execPath, probe) }));
    git('merge', '--no-edit', 'topic');
    const argv: string[] = JSON.parse(fs.readFileSync(log, 'utf-8'));
    expect(argv[0].replace(/\\/g, '/')).toBe(probe.replace(/\\/g, '/'));
    expect(argv.slice(1, 2)).toEqual(['merge-driver']);
    expect(argv[5]).toBe('canopytag/agent_manifest.json');
  });

  it('plain --remove leaves the committed .gitattributes alone; --remove --shared mirrors setup --shared', () => {
    git('init', '-q', '-b', 'main');
    writeJson('canopytag/canopy.json', canopy([]));
    fs.writeFileSync(path.join(dir, '.gitattributes'), '* text=auto\r\n*.png binary\r\n');
    applyMergeDriverSetup(dir, planMergeDriverSetup(dir, { shared: true }));
    const shared = read('.gitattributes');
    expect(shared).toBe(`* text=auto\r\n*.png binary\r\n# CanopyTag metadata merge driver (canopytag setup merge-driver)\r\n`
      + 'canopytag/canopy.json merge=canopytag\r\ncanopytag/agent_manifest.json merge=canopytag\r\n');

    const plain = removeMergeDriverSetup(dir);
    expect(plain.changed).toEqual(['removed merge.canopytag from Git config']);
    expect(plain.notes[0]).toContain('still names the driver');
    expect(read('.gitattributes')).toBe(shared);

    applyMergeDriverSetup(dir, planMergeDriverSetup(dir, { shared: true }));
    expect(removeMergeDriverSetup(dir, { shared: true }).changed).toHaveLength(2);
    expect(read('.gitattributes')).toBe('* text=auto\r\n*.png binary\r\n');
  });

  it('anchors the attributes at the metadata folder, from a subdirectory or a nested root', () => {
    git('init', '-q', '-b', 'main');
    writeJson('canopytag/canopy.json', canopy([]));
    fs.mkdirSync(path.join(dir, 'src'));
    expect(planMergeDriverSetup(path.join(dir, 'src')).attributeLines).toContain('canopytag/canopy.json merge=canopytag');
    writeJson('pkg/canopytag/canopy.json', canopy([]));
    const nested = planMergeDriverSetup(path.join(dir, 'pkg'));
    expect(nested.attributeLines).toContain('pkg/canopytag/canopy.json merge=canopytag');
    applyMergeDriverSetup(path.join(dir, 'pkg'), nested);
    expect(git('check-attr', 'merge', '--', 'pkg/canopytag/canopy.json').stdout).toContain('merge: canopytag');
  });

  it('doctor flags a driver registered before the fallback wrapper', () => {
    git('init', '-q', '-b', 'main');
    git('config', '--local', 'merge.canopytag.driver', '"node" "bin/canopytag.mjs" merge-driver %O %A %B %P');
    expect(inspectMergeDriverSetup(dir)).toEqual([expect.objectContaining({ code: 'merge-driver-outdated' })]);
  });
});
