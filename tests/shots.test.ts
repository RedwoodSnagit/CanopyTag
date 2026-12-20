import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkout, openStore, revision } from '../tools/shots/store.mjs';

const day = 86_400_000;
const start = Date.parse('2026-04-02T12:00:00Z');
const png = fs.readFileSync('src/frontend/assets/logo.png');
let home: string, root: string, store: ReturnType<typeof openStore>;
const shot = (subject = 'nav', review = false) => store.capture({
  subject, label: 'After', note: '', review, source: 'import', revision: null, png,
});

beforeEach(() => {
  home = fs.mkdtempSync(join(tmpdir(), 'shots-test-'));
  root = join(home, 'project');
  fs.mkdirSync(root);
  store = openStore(checkout(root), home);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(start);
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(home, { recursive: true, force: true });
});

it('previews exactly the expired managed copies, even with other files in the store', () => {
  const first = shot();
  const second = shot('another');
  const unknown = join(store.dir, 'old.png');
  fs.writeFileSync(unknown, png);
  vi.setSystemTime(start + 2 * day - 1);
  expect(store.clean(false).candidates).toHaveLength(0);
  vi.setSystemTime(start + 2 * day);
  const plan = store.clean(false, 'nav');
  expect(plan.candidates.map(i => i.id)).toEqual([first.id]);
  expect(fs.existsSync(first.path)).toBe(true);
  expect(store.clean(true, 'nav').candidates).toEqual(plan.candidates);
  expect(fs.existsSync(first.path)).toBe(false);
  expect(fs.existsSync(unknown)).toBe(true);
  expect(fs.existsSync(second.path)).toBe(true);
  expect(store.list().map(i => i.id)).toEqual([second.id]);
});

it('protects open reviews and retained evidence independently of the 14-day clock', () => {
  const before = shot();
  const after = shot('nav', true);
  const report = store.gallery('nav');
  vi.setSystemTime(start + 60 * day);
  expect(store.clean(true).candidates).toEqual([]);
  expect(store.finish('nav')).toHaveLength(3);
  store.keep(after.id, 'Example of the chosen design');
  expect(() => store.finish('nav')).toThrow('No open review');
  vi.setSystemTime(start + 74 * day - 1);
  expect(store.clean(true).candidates).toHaveLength(0);
  vi.setSystemTime(start + 74 * day);
  expect(store.clean(true).candidates.map(i => i.id)).toEqual([before.id, report.id]);
  expect(fs.readFileSync(after.path)).toEqual(png);
  expect(store.list()[0]).toMatchObject({ state: 'kept', expires_at: null });
  store.gallery('nav');
  expect(store.finish('nav')).toHaveLength(1);
});

it('embeds PNGs and escapes notes and labels without exposing filesystem paths', () => {
  const input = store.capture({
    subject: 'nav', label: 'A "quoted" <label>', note: '</p><script>bad()</script>',
    source: 'import', revision: null, png,
  });
  const html = fs.readFileSync(store.gallery('nav').path, 'utf8');
  expect(html).toContain('data:image/png;base64,' + png.toString('base64'));
  expect(html).toContain('A &quot;quoted&quot; &lt;label&gt;');
  expect(html).toContain('&lt;script&gt;bad()');
  expect(html).not.toContain('<script>bad()');
  expect(html).not.toContain(home);
  expect(html).toContain('shots keep ' + input.id);
});

it('skips edited, missing and hard-linked files and leaves an incomplete gallery closed', () => {
  const edited = shot(), missing = shot(), linked = shot();
  fs.writeFileSync(edited.path, 'user edit');
  fs.unlinkSync(missing.path);
  fs.linkSync(linked.path, join(home, 'copy.png'));
  expect(() => store.gallery('nav')).toThrow('Content changed');
  vi.setSystemTime(start + 5 * day);
  expect(store.clean(true).skipped).toHaveLength(3);
  expect(fs.readFileSync(edited.path, 'utf8')).toBe('user edit');
  expect(fs.existsSync(linked.path)).toBe(true);
  expect(store.list()).toHaveLength(3);
});

it('refuses a redirected directory, a busy store and invalid or duplicated index records', () => {
  const capture = shot();
  const lock = join(store.dir, 'write.lock');
  fs.mkdirSync(lock);
  expect(() => store.keep(capture.id, 'hold')).toThrow('busy');
  fs.rmdirSync(lock);
  const index = join(store.dir, 'index.json');
  const source = fs.readFileSync(index, 'utf8');
  vi.setSystemTime(start + 3 * day);
  for (const altered of [
    source.replace(capture.id, '../../outside'),
    source.replace('"temporary"', '"unknown"'),
    source.replace('"temporary"', '"kept", "state": "temporary"'),
  ]) {
    fs.writeFileSync(index, altered);
    expect(() => store.clean(true)).toThrow();
    expect(fs.existsSync(capture.path)).toBe(true);
  }
  fs.writeFileSync(index, source);
  const target = join(home, 'other');
  fs.renameSync(store.dir, target);
  fs.symlinkSync(target, store.dir, 'junction');
  expect(() => store.clean(true)).toThrow();
  expect(fs.existsSync(capture.path)).toBe(true);
});

it('distinguishes Git changes from expiration and shares a checkout across subfolders', () => {
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Test',
    '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args]);
  git('init', '-q');
  git('commit', '--allow-empty', '-m', 'Initial');
  const child = join(root, 'child');
  fs.mkdirSync(child);
  expect(checkout(child)).toBe(checkout(root));
  expect(openStore(checkout(child), home).dir).toBe(store.dir);
  expect(openStore(home, home).dir).not.toBe(store.dir);
  store.capture({ subject: 'nav', label: 'Before', source: 'browser', revision: revision(root), png });
  expect(store.list()[0].freshness).toBe('Same revision');
  fs.writeFileSync(join(child, 'change'), 'new');
  expect(store.list()[0].freshness).toBe('Uncommitted changes');
  git('commit', '--allow-empty', '-m', 'Next');
  expect(store.list()[0].freshness).toBe('Revision changed');
  expect(store.clean(true).candidates).toHaveLength(0);
}, 30_000); // Multiple real Git processes, like the CLI integration test below.

it('runs the CLI in a separate home, copies PNGs and rejects ambiguous deletion flags', () => {
  const run = (...args: string[]) => spawnSync(process.execPath,
    [resolve('tools/shots/cli.mjs'), ...args, '--repo', root, '--json'],
    { env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8' });
  const file = join(home, 'input.png');
  fs.writeFileSync(file, png);
  const args = ['capture', '--subject', 'nav', '--label', 'Initial', '--file', file];
  const result = run(...args);
  expect(result.status, result.stderr).toBe(0);
  const entry = JSON.parse(result.stdout);
  expect(entry.path).toBe(join(home, 'Projects', 'Screenshots', 'Reviews', 'project', 'nav',
    'Initial--shot-' + entry.id + '.png'));
  expect(fs.existsSync(join(home, '.canopytag'))).toBe(false);
  expect(entry.revision).toBeNull();
  expect(fs.readFileSync(file)).toEqual(fs.readFileSync(entry.path));
  expect(JSON.parse(run('clean').stdout).applied).toBe(false);
  expect(run('clean', '--apply', '--dry-run').status).toBe(1);
  expect(run('clean', '--subject', '', '--apply').status).toBe(1);
  expect(run('gallery', 'x&&echo').status).toBe(1);
  expect(run(...args, '--url', 'https://example.invalid').status).toBe(1);
  fs.writeFileSync(file, 'not a screenshot');
  expect(run(...args).status).toBe(1);
}, 30_000);

it('does not create directories on reads or resurrect an old library', () => {
  expect(store.list()).toEqual([]);
  expect(store.clean(false).candidates).toEqual([]);
  expect(store.clean(true).candidates).toEqual([]);
  expect(fs.existsSync(join(home, '.canopytag'))).toBe(false);
  expect(fs.existsSync(join(home, 'Projects'))).toBe(false);
  const old = join(home, '.canopytag', 'shots', store.dir.split(/[\\/]/).pop()!);
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(join(old, 'index.json'), '{}');
  expect(() => shot()).toThrow('Old Shots collection');
  expect(fs.existsSync(join(home, 'Projects'))).toBe(false);
});

it('preserves ordinary files, protects edited paths and rejects linked review folders', () => {
  const managed = shot();
  const folder = join(store.base, 'Reviews', store.project, 'nav');
  const manual = join(folder, 'manual.png');
  fs.writeFileSync(manual, png);
  const index = join(store.dir, 'index.json');
  const source = fs.readFileSync(index, 'utf8');
  vi.setSystemTime(start + 4 * day);
  fs.writeFileSync(index, source.replace('nav/After--shot-' + managed.id + '.png', 'nav/manual.png'));
  expect(() => store.clean(true)).toThrow('Invalid shots index');
  fs.writeFileSync(index, source);
  const real = join(home, 'moved');
  fs.renameSync(folder, real);
  fs.symlinkSync(real, folder, 'junction');
  expect(store.clean(true).skipped).toHaveLength(1);
  expect(() => shot()).toThrow('linked');
  fs.unlinkSync(folder);
  fs.renameSync(real, folder);
  expect(store.clean(true).candidates).toHaveLength(1);
  expect(fs.existsSync(managed.path)).toBe(false);
  expect(fs.readFileSync(manual)).toEqual(png);
});

it('keeps worktrees with the same folder name separate and escapes Windows device names', () => {
  const other = join(home, 'other', 'project');
  fs.mkdirSync(other, {recursive:true});
  const peer = openStore(checkout(other), home);
  const first = shot('CON');
  const second = peer.capture({subject:'CON', label:'../outside', source:'import', png});
  expect(first.path).not.toContain(join('project', 'CON'));
  expect(second.path).not.toContain('..');
  expect(peer.dir).not.toBe(store.dir);
  expect(peer.list().map(i => i.id)).toEqual([second.id]);
  vi.setSystemTime(start + 3 * day);
  store.clean(true);
  expect(fs.existsSync(second.path)).toBe(true);
});
