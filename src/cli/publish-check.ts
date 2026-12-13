#!/usr/bin/env node
/**
 * canopytag publish-check — scan what is about to be published for private terms
 *
 * A public repository that dogfoods CanopyTag often sits next to private ones,
 * and authored metadata (comments, findings, TODO text) is where their names
 * and paths slip in. The term list lives in a local, Git-ignored file, so the
 * terms themselves never reach the public repository.
 *
 * Usage:
 *   canopytag publish-check                     # commits ahead of upstream + working tree
 *   canopytag publish-check --base origin/main  # explicit base
 *   canopytag publish-check --tree              # every tracked file, for an audit
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ensureLocalFileIgnored } from '../backend/lib/profile.js';
import { CORE_OPTIONS, resolveRepoRoot } from './shared.js';

export const DEFAULT_TERMS_FILE = path.join('canopytag', 'private-terms.local.txt');
const MAX_FILE_BYTES = 2 * 1024 * 1024;

export interface PrivateTerm {
  /** 1-based line in the term list; the summary names this, not the term. */
  line: number;
  pattern: RegExp;
}

export interface PublishHit {
  source: string;          // "commit abc1234", "commit abc1234 message", "staged", "working tree", "tracked file"
  path?: string;
  line?: number;
  termLine: number;
  excerpt: string;
}

export interface PublishCheckResult {
  termsFile: string;
  termCount: number;
  base?: string;
  commits: number;
  files: number;
  hits: PublishHit[];
}

export class PublishCheckError extends Error {}

/**
 * One term per line. Blank lines and lines starting with # are skipped.
 * `/pattern/` is a case-insensitive regular expression; anything else is a
 * case-insensitive literal substring.
 */
export function parseTermList(text: string): PrivateTerm[] {
  const terms: PrivateTerm[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const value = raw.trim();
    if (!value || value.startsWith('#')) return;
    const regex = /^\/(.+)\/$/.exec(value);
    try {
      terms.push({
        line: index + 1,
        pattern: new RegExp(regex ? regex[1] : value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
      });
    } catch (error) {
      throw new PublishCheckError(`Term list line ${index + 1} is not a valid regular expression: ${(error as Error).message}`);
    }
  });
  return terms;
}

function excerptAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 40);
  const end = Math.min(text.length, index + length + 40);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

/** Every term match in `text`, line by line. */
export function scanText(
  text: string,
  terms: PrivateTerm[],
  where: { source: string; path?: string; lineNumbers?: number[] },
): PublishHit[] {
  const hits: PublishHit[] = [];
  text.split(/\r?\n/).forEach((lineText, index) => {
    for (const term of terms) {
      const match = term.pattern.exec(lineText);
      if (!match) continue;
      hits.push({
        source: where.source,
        path: where.path,
        line: where.lineNumbers ? where.lineNumbers[index] : index + 1,
        termLine: term.line,
        excerpt: excerptAround(lineText, match.index, match[0].length),
      });
    }
  });
  return hits;
}

export interface AddedLine {
  path: string;
  line: number;
  text: string;
}

/** Added lines from `git diff`/`git show` output, with their line numbers in the new file. */
export function parseAddedLines(diff: string): AddedLine[] {
  const added: AddedLine[] = [];
  let file: string | undefined;
  let next = 0;
  let previous = '';
  for (const line of diff.split('\n')) {
    // A deletion beginning "-- " followed by an addition beginning "++ "
    // looks like a header pair inside a hunk. Only accept headers before it.
    if (line.startsWith('diff --git ')) {
      file = undefined;
      next = 0;
    }
    const isHeader = !next && line.startsWith('+++ ') && previous.startsWith('--- ');
    previous = line;
    if (isHeader) {
      const target = line.slice(4).replace(/\r$/, '').replace(/^"(.*)"$/, '$1');
      file = target === '/dev/null' ? undefined : target.replace(/^b\//, '');
      continue;
    }
    if (line.startsWith('@@')) {
      const hunk = /\+(\d+)(?:,\d+)?/.exec(line.split('@@')[1] ?? '');
      next = hunk ? Number(hunk[1]) : 0;
      continue;
    }
    if (!file) continue;
    if (line.startsWith('+')) {
      added.push({ path: file, line: next, text: line.slice(1).replace(/\r$/, '') });
      next += 1;
    } else if (line.startsWith(' ')) {
      next += 1;
    }
  }
  return added;
}

function git(repoRoot: string, args: string[]): string {
  return execFileSync('git', ['-C', repoRoot, ...args], {
    encoding: 'utf-8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function tryGit(repoRoot: string, args: string[]): string | undefined {
  try {
    return git(repoRoot, args).trim() || undefined;
  } catch {
    return undefined;
  }
}

function scanAdded(added: AddedLine[], terms: PrivateTerm[], source: string): PublishHit[] {
  const byFile = new Map<string, AddedLine[]>();
  for (const line of added) {
    const lines = byFile.get(line.path);
    if (lines) lines.push(line);
    else byFile.set(line.path, [line]);
  }
  return [...byFile].flatMap(([file, lines]) => scanText(
    lines.map(line => line.text).join('\n'),
    terms,
    { source, path: file, lineNumbers: lines.map(line => line.line) },
  ));
}

function readTextFile(filePath: string): string | undefined {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return undefined;
    const buffer = fs.readFileSync(filePath);
    if (buffer.includes(0)) return undefined;
    return buffer.toString('utf-8');
  } catch {
    return undefined;
  }
}

/** Finds the term list and makes sure a list inside the repository can never be committed. */
export function resolveTermsFile(repoRoot: string, explicit?: string): string {
  const candidate = explicit || process.env.CANOPYTAG_PRIVATE_TERMS || path.join(repoRoot, DEFAULT_TERMS_FILE);
  const termsFile = path.resolve(repoRoot, candidate);
  if (!fs.existsSync(termsFile) || !fs.statSync(termsFile).isFile()) {
    throw new PublishCheckError(
      `No private-term list at ${termsFile}.\n`
      + `Create ${DEFAULT_TERMS_FILE} (one term per line, /regex/ allowed, # comments), `
      + 'point CANOPYTAG_PRIVATE_TERMS at a list outside the repository, or pass --terms <file>.',
    );
  }
  const relative = path.relative(repoRoot, termsFile);
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
    try {
      ensureLocalFileIgnored(repoRoot, termsFile, '# CanopyTag private-term list (never publish)');
    } catch (error) {
      throw new PublishCheckError(`${(error as Error).message} The term list would publish the terms it protects.`);
    }
  }
  return termsFile;
}

export function runPublishCheck(repoRoot: string, opts: { base?: string; terms?: string; tree?: boolean } = {}): PublishCheckResult {
  if (tryGit(repoRoot, ['rev-parse', '--is-inside-work-tree']) !== 'true') {
    throw new PublishCheckError(`Not a Git working tree: ${repoRoot}`);
  }
  const termsFile = resolveTermsFile(repoRoot, opts.terms);
  const terms = parseTermList(fs.readFileSync(termsFile, 'utf-8'));
  if (!terms.length) throw new PublishCheckError(`The term list ${termsFile} has no terms.`);

  const hits: PublishHit[] = [];
  let commits = 0;
  let files = 0;
  let base: string | undefined;

  // Git's text patch omits empty files and binary contents and may quote
  // unusual paths. Scan the raw names separately, including rename targets.
  function scanPath(file: string, source: string): void {
    for (const term of terms) {
      const match = term.pattern.exec(file);
      if (match) hits.push({ source, path: file, termLine: term.line, excerpt: 'Matched filename' });
    }
  }

  if (opts.tree) {
    for (const file of git(repoRoot, ['ls-files', '-z']).split('\0').filter(Boolean)) {
      scanPath(file, 'tracked file');
      const text = readTextFile(path.join(repoRoot, file));
      if (text === undefined) continue;
      files += 1;
      hits.push(...scanText(text, terms, { source: 'tracked file', path: file }));
    }
    return { termsFile, termCount: terms.length, commits, files, hits };
  }

  base = opts.base ?? tryGit(repoRoot, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
  if (!base) {
    throw new PublishCheckError('This branch has no upstream. Pass --base <ref> (for example origin/main), or --tree to scan every tracked file.');
  }
  const baseId = tryGit(repoRoot, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${base}^{commit}`]);
  if (!baseId) {
    throw new PublishCheckError(`Unknown base: ${base}`);
  }

  // Each commit separately: a term added and later removed is still in published history.
  const names = ['--name-only', '-z', '--diff-filter=A', '--no-renames'];
  const patch = ['-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames'];
  const shas = git(repoRoot, ['rev-list', '--reverse', `${baseId}..HEAD`]).split('\n').filter(Boolean);
  for (const sha of shas) {
    commits += 1;
    const short = sha.slice(0, 7);
    hits.push(...scanText(git(repoRoot, ['log', '-1', '--format=%B', sha]), terms, { source: `commit ${short} message` }));
    // Combined merge patches prefix each line once per parent, which
    // corrupts anchored matches. All incoming side commits get their own scan.
    const show = ['show', '--format=', '--diff-merges=first-parent'];
    for (const file of git(repoRoot, [...show, ...names, sha]).split('\0').filter(Boolean)) {
      scanPath(file, `commit ${short}`);
    }
    const diff = git(repoRoot, [...show, ...patch, sha]);
    hits.push(...scanAdded(parseAddedLines(diff), terms, `commit ${short}`));
  }

  // A later edit can hide a staged addition from a direct HEAD-to-disk diff.
  const changed = new Set<string>();
  for (const source of ['staged', 'working tree']) {
    const args = source === 'staged' ? ['--cached', 'HEAD'] : [];
    for (const file of git(repoRoot, ['diff', ...args, ...names]).split('\0').filter(Boolean)) {
      changed.add(file);
      scanPath(file, source);
    }
    const diff = git(repoRoot, ['diff', ...args, ...patch]);
    const added = parseAddedLines(diff);
    for (const line of added) changed.add(line.path);
    hits.push(...scanAdded(added, terms, source));
  }
  for (const file of git(repoRoot, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)) {
    changed.add(file);
    scanPath(file, 'working tree');
    const text = readTextFile(path.join(repoRoot, file));
    if (text === undefined) continue;
    hits.push(...scanText(text, terms, { source: 'working tree', path: file }));
  }

  return { termsFile, termCount: terms.length, base, commits, files: changed.size, hits };
}

export function renderPublishCheck(result: PublishCheckResult, repoRoot: string): string {
  const where = path.relative(repoRoot, result.termsFile) || result.termsFile;
  const scope = result.base
    ? `${result.commits} commit${result.commits === 1 ? '' : 's'} ahead of ${result.base} and ${result.files} uncommitted file${result.files === 1 ? '' : 's'}`
    : `${result.files} tracked file${result.files === 1 ? '' : 's'}`;
  const lines = [`publish-check: ${result.termCount} terms from ${where}; scanned ${scope}.`];
  if (!result.hits.length) {
    lines.push('No private terms found.');
    return lines.join('\n');
  }
  lines.push(`${result.hits.length} hit${result.hits.length === 1 ? '' : 's'}:`);
  for (const hit of result.hits) {
    const location = hit.path ? `${hit.path}${hit.line ? `:${hit.line}` : ''}` : '';
    lines.push(`  ${[hit.source, location, `term line ${hit.termLine}`].filter(Boolean).join('  ')}`);
    lines.push(`    ${hit.excerpt}`);
  }
  lines.push('', 'Rewrite the text before publishing. A hit inside an unpushed commit needs that commit rewritten, not a follow-up fix.');
  return lines.join('\n');
}

function run(): void {
  const { values } = parseArgs({
    options: {
      ...CORE_OPTIONS,
      base: { type: 'string' },
      terms: { type: 'string' },
      tree: { type: 'boolean' },
      format: { type: 'string' },
    },
  });
  if (values.help) {
    console.log(`canopytag publish-check — scan what is about to be published for private terms

Default scope: each commit ahead of the upstream branch (added lines and the
message), staged and unstaged additions separately, and new unignored files.
New paths are checked even for empty or binary files.

Options:
  --base <ref>       Compare with this ref instead of the upstream branch
  --tree             Audit tracked paths and text on disk (up to 2 MiB per file)
  --terms <file>     Term list to use (or CANOPYTAG_PRIVATE_TERMS)
  --format <format>  text or json
  -r, --repo <path>  Repo root (default: cwd)
  -h, --help         Show this help

Term list: ${DEFAULT_TERMS_FILE.replace(/\\/g, '/')} by default. One term per line,
case-insensitive; /pattern/ for a regular expression; # for comments. A list
inside the repository is kept out of Git automatically, and a tracked list is
refused.

Exit status: 0 clean, 1 private terms found, 2 the check could not run.
Pre-push hook: put \`canopytag publish-check\` in .git/hooks/pre-push.`);
    return;
  }
  const format = (values.format as string | undefined) ?? 'text';
  if (!['text', 'json'].includes(format)) {
    console.error('Format must be text or json.');
    process.exitCode = 2;
    return;
  }
  const repoRoot = path.resolve(resolveRepoRoot(values.repo as string | undefined));
  try {
    const result = runPublishCheck(repoRoot, {
      base: values.base as string | undefined,
      terms: values.terms as string | undefined,
      tree: values.tree as boolean | undefined,
    });
    console.log(format === 'json' ? JSON.stringify(result, null, 2) : renderPublishCheck(result, repoRoot));
    process.exitCode = result.hits.length ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}

const isDirectRun = process.argv[1]?.endsWith('publish-check.ts') || process.argv[1]?.endsWith('publish-check.js');
if (isDirectRun) run();
