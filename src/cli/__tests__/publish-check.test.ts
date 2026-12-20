import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PublishCheckError, parseAddedLines, parseTermList, runPublishCheck, scanText,
} from '../publish-check';

const tsxCli = path.join(import.meta.dirname, '..', '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');
const script = path.join(import.meta.dirname, '..', 'publish-check.ts');
const TERMS = path.join('canopytag', 'private-terms.local.txt');
let repo: string;

function git(...args: string[]): string {
  return execFileSync('git', [
    '-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args,
  ], { encoding: 'utf-8' }).trim();
}

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
}

function commit(message: string) {
  // Leave the term list out, so each test sees it as an untracked local file.
  // Once publish-check has ignored it, naming it in a pathspec is an error.
  const ignored = spawnSync('git', ['-C', repo, 'check-ignore', '-q', 'canopytag/private-terms.local.txt']).status === 0;
  if (ignored) git('add', '-A');
  else git('add', '-A', '--', '.', ':(exclude)canopytag/private-terms.local.txt');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD');
}

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-publish-check-'));
  git('init', '-q');
  write('README.md', 'Public readme\n');
});

afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

describe('term list', () => {
  it('reads literals case-insensitively, /regex/ lines, and skips comments', () => {
    const terms = parseTermList('# private names\n\nAcme.Corp\n/project-\\d+/\n');
    expect(terms.map(term => term.line)).toEqual([3, 4]);
    expect(terms[0].pattern.test('acme.corp')).toBe(true);
    expect(terms[0].pattern.test('acmeXcorp')).toBe(false);
    expect(terms[1].pattern.test('PROJECT-42')).toBe(true);
  });

  it('reports an invalid regular expression with its line', () => {
    expect(() => parseTermList('ok\n/[unclosed/')).toThrow(/line 2/);
  });
});

describe('scanning', () => {
  it('finds every term per line with line numbers', () => {
    const hits = scanText('clean\nmentions Acme here\nacme again', parseTermList('acme'), { source: 'x', path: 'a.md' });
    expect(hits.map(hit => hit.line)).toEqual([2, 3]);
    expect(hits[0].excerpt).toContain('Acme');
  });

  it('numbers added diff lines in the new file and keeps "++" content as content', () => {
    const diff = [
      'diff --git a/a.md b/a.md', '--- a/a.md', '+++ b/a.md',
      '@@ -3,0 +4,2 @@', '+first', '+++ looks like a header',
      'diff --git a/b.md b/b.md', '--- a/b.md', '+++ b/b.md', '@@ -1 +1 @@', '--- old', '+++ new',
    ].join('\n');
    expect(parseAddedLines(diff)).toEqual([
      { path: 'a.md', line: 4, text: 'first' },
      { path: 'a.md', line: 5, text: '++ looks like a header' },
      { path: 'b.md', line: 1, text: '++ new' },
    ]);
  });
});

// Each case runs a dozen Git processes; allow for a loaded machine.
describe('publish-check on a repository', { timeout: 30_000 }, () => {
  let base: string;

  beforeEach(() => {
    // Release checks can use an external private list. Fixtures own their terms.
    vi.stubEnv('CANOPYTAG_PRIVATE_TERMS', undefined);
    base = commit('initial');
    write(TERMS, '# local only\nAcmeCorp\n/project-\\d+/\n');
  });

  afterEach(() => { vi.unstubAllEnvs(); });

  it('uses an explicitly configured list instead of the default terms', () => {
    write('review.local.txt', 'sample-marker\n');
    vi.stubEnv('CANOPYTAG_PRIVATE_TERMS', path.join(repo, 'review.local.txt'));
    write('README.md', 'AcmeCorp\nsample-marker\n');
    expect(runPublishCheck(repo, { tree: true }).hits).toMatchObject([
      { path: 'README.md', line: 2 },
    ]);
  });

  it('scans each outgoing commit, its message, changes and new files, but never the list itself', () => {
    write('docs/a.md', 'Built for acmecorp\n');
    commit('docs: add a for project-7');
    write('docs/a.md', 'Built for a client\n');
    commit('docs: generic wording');
    write('README.md', 'Public readme\nproject-9 notes\n');
    write('notes.txt', 'AcmeCorp draft\n');

    const result = runPublishCheck(repo, { base });
    const seen = result.hits.map(hit => `${hit.source.replace(/[0-9a-f]{7}/, 'SHA')}|${hit.path ?? ''}|${hit.line ?? ''}`);
    expect(seen).toEqual(expect.arrayContaining([
      'commit SHA message||1',
      'commit SHA|docs/a.md|1',
      'working tree|README.md|2',
      'working tree|notes.txt|1',
    ]));
    // The term removed in the second commit is still in history, so it still counts.
    expect(result.commits).toBe(2);
    expect(result.hits.some(hit => hit.path?.includes('private-terms'))).toBe(false);
    expect(fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf-8')).toContain('canopytag/private-terms.local.txt');
  });

  it('checks the staged snapshot even when later edits remove a term from disk', () => {
    write('README.md', 'AcmeCorp in the index\n');
    git('add', 'README.md');
    write('README.md', 'Public readme\n');
    const result = runPublishCheck(repo, { base });
    expect(result.hits).toMatchObject([{ source: 'staged', path: 'README.md', line: 1 }]);
    expect(result.files).toBe(1);
  });

  it('reports staged and unstaged additions once each and counts distinct files', () => {
    write('README.md', 'AcmeCorp\n');
    git('add', 'README.md');
    write('README.md', 'AcmeCorp\nproject-22\n');
    const result = runPublishCheck(repo, { base });
    expect(result.hits).toMatchObject([
      { source: 'staged', line: 1 },
      { source: 'working tree', line: 2 },
    ]);
    expect(result.files).toBe(1);
  });

  it('checks a merge resolution even when a follow-up commit removes it', () => {
    write(TERMS, '/^AcmeCorp/\n');
    git('checkout', '-qb', 'topic');
    write('topic.md', 'A new topic\n');
    commit('topic');
    git('checkout', '-qb', 'integration', base);
    write('other.md', 'Independent change\n');
    commit('other');
    git('merge', '-q', '--no-ff', '--no-commit', 'topic');
    write('README.md', 'AcmeCorp added during the merge\n');
    const merge = commit('merge topic');
    write('README.md', 'Public readme\n');
    commit('clean up');

    expect(runPublishCheck(repo, { base }).hits).toMatchObject([
      { source: 'commit ' + merge.slice(0, 7), path: 'README.md', line: 1 },
    ]);
  });

  it('checks new paths including empty, binary and renamed files, even after removal', () => {
    write('AcmeCorp logo.png', '\0binary');
    commit('asset');
    git('mv', 'AcmeCorp logo.png', 'public.png');
    commit('rename asset');
    git('mv', 'public.png', 'project-27.png');
    write('drafts/acmecorp notes.md', '');

    const hits = runPublishCheck(repo, { base }).hits;
    expect(hits.map(hit => hit.path)).toEqual(['AcmeCorp logo.png', 'project-27.png', 'drafts/acmecorp notes.md']);
    expect(hits.every(hit => hit.line === undefined)).toBe(true);
    expect(runPublishCheck(repo, { tree: true }).hits.map(hit => hit.path)).toEqual(['project-27.png']);
  });

  it('passes clean work', () => {
    write('docs/b.md', 'Nothing private\n');
    commit('docs: add b');
    const result = runPublishCheck(repo, { base });
    expect(result.hits).toEqual([]);
    expect(result.commits).toBe(1);
  });

  it('audits every tracked file with --tree', () => {
    write('docs/c.md', 'old acmecorp mention\n');
    commit('docs: add c');
    const result = runPublishCheck(repo, { tree: true });
    expect(result.hits.map(hit => hit.path)).toEqual(['docs/c.md']);
  });

  it('refuses a tracked term list', () => {
    git('add', '-f', TERMS.replace(/\\/g, '/'));
    git('commit', '-q', '-m', 'oops');
    expect(() => runPublishCheck(repo, { base })).toThrow(PublishCheckError);
    expect(() => runPublishCheck(repo, { base })).toThrow(/tracked/);
  });

  it('needs a base when the branch has no upstream', () => {
    expect(() => runPublishCheck(repo)).toThrow(/no upstream/);
  });

  it('exits 1 on hits, 0 when clean, and 2 when it cannot run', () => {
    const cli = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [tsxCli, script, '--repo', repo, ...args], {
      encoding: 'utf-8', env: { ...process.env, CANOPYTAG_PRIVATE_TERMS: '', ...env },
    });
    expect(cli(['--base', base]).status).toBe(0);
    write('docs/d.md', 'acmecorp\n');
    commit('docs: add d');
    const dirty = cli(['--base', base]);
    expect(dirty.status).toBe(1);
    expect(dirty.stdout).toContain('docs/d.md:1');
    expect(dirty.stdout).toContain('term line 2');
    expect(cli(['--base', base, '--terms', 'missing.txt']).status).toBe(2);
  });
});
