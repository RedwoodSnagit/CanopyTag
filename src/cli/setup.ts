#!/usr/bin/env node

/**
 * Opt-in repository setup. `canopytag setup merge-driver` registers the
 * CanopyTag metadata merge driver with Git: a `merge.canopytag` entry in the
 * repository's Git config, and `merge=canopytag` attributes for the metadata
 * files. Nothing else in CanopyTag writes Git config or attributes, so this
 * runs only when someone asks for it. `--dry-run` shows the plan first and
 * `--remove` undoes it.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { DoctorIssue } from './doctor.js';
import { CONFLICT_EXIT } from './merge-driver.js';
import { CORE_OPTIONS, resolveRepoRoot } from './shared.js';

/**
 * The metadata files the driver is registered for. canopy_archive.json is
 * left out on purpose: an archived linked TODO points at a comment in
 * canopy.json, which a one-document merge cannot see.
 */
export const MERGE_DRIVER_DOCUMENTS = ['canopy.json', 'agent_manifest.json'] as const;
const ATTRIBUTE_COMMENT = '# CanopyTag metadata merge driver (canopytag setup merge-driver)';
const OUR_ATTRIBUTE = /^\S*canopytag\/(?:canopy|agent_manifest)\.json merge=canopytag$/;

export interface MergeDriverPlan {
  /** Git config entries to set, as `git config --local` keys and values. */
  config: Array<[string, string]>;
  /** The attributes file to write: .git/info/attributes, or .gitattributes with --shared. */
  attributesFile: string;
  /** Lines the attributes file needs that it does not already have. */
  attributeLines: string[];
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/**
 * A path for the driver command. Git expands `%` placeholders in the whole
 * command before sh runs it, so `%` is doubled; sh would expand `$` and
 * backticks inside double quotes, so the path is single-quoted.
 */
function commandPath(value: string): string {
  return `'${value.replace(/\\/g, '/').replace(/%/g, '%%').replace(/'/g, `'\\''`)}'`;
}

/** Reverses commandPath for one quoted path. */
function readCommandPath(quoted: string): string {
  return quoted.replace(/'\\''/g, `'`).replace(/%%/g, '%');
}

/**
 * The command Git runs, through sh: this Node and this CanopyTag. The driver
 * exits 0 when it merged and CONFLICT_EXIT when records conflict; any other
 * code means it could not run (a moved checkout, a branch without the
 * command, a compile error), and the command then falls back to Git's own
 * line merge, so a broken driver behaves like no driver.
 */
export function mergeDriverCommand(node = process.execPath, bin = defaultBinPath()): string {
  return `${commandPath(node)} ${commandPath(bin)} merge-driver %O %A %B %P %L; s=$?; `
    + `[ $s -eq 0 ] && exit 0; [ $s -eq ${CONFLICT_EXIT} ] && exit 1; `
    + 'git merge-file --marker-size=%L -L ours -L base -L theirs %A %O %B; exit 1';
}

function defaultBinPath(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'canopytag.mjs');
}

/**
 * Where the metadata lives, relative to the Git top level, such as
 * `canopytag/` or `pkg/canopytag/`: the repo root's `canopytag/` folder when
 * it has one, otherwise the top level's. Attribute patterns are anchored at
 * the top level, so this keeps setup right when run from a subdirectory.
 */
export function metadataPrefix(repoRoot: string): string {
  const candidates = [path.join(repoRoot, 'canopytag'), path.join(git(repoRoot, ['rev-parse', '--show-toplevel']), 'canopytag')];
  const folder = candidates.find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isDirectory());
  if (!folder) throw new Error(`No canopytag/ folder in ${repoRoot} or at the Git top level. Run canopytag init first.`);
  return git(folder, ['rev-parse', '--show-prefix']);
}

function attributesPath(repoRoot: string, shared: boolean): string {
  if (shared) return path.join(git(repoRoot, ['rev-parse', '--show-toplevel']), '.gitattributes');
  return path.resolve(repoRoot, git(repoRoot, ['rev-parse', '--git-path', 'info/attributes']));
}

function readLines(file: string): string[] {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf-8').split(/\r?\n/) : [];
}

export function planMergeDriverSetup(repoRoot: string, options: { shared?: boolean; command?: string } = {}): MergeDriverPlan {
  const attributesFile = attributesPath(repoRoot, Boolean(options.shared));
  const prefix = metadataPrefix(repoRoot);
  const present = new Set(readLines(attributesFile).map(line => line.trim()));
  const missing = MERGE_DRIVER_DOCUMENTS.map(name => `${prefix}${name} merge=canopytag`).filter(line => !present.has(line));
  return {
    config: [
      ['merge.canopytag.name', 'CanopyTag metadata merge'],
      ['merge.canopytag.driver', options.command ?? mergeDriverCommand()],
    ],
    attributesFile,
    attributeLines: missing.length && !present.has(ATTRIBUTE_COMMENT) ? [ATTRIBUTE_COMMENT, ...missing] : missing,
  };
}

export function applyMergeDriverSetup(repoRoot: string, plan: MergeDriverPlan): void {
  for (const [key, value] of plan.config) git(repoRoot, ['config', '--local', key, value]);
  if (!plan.attributeLines.length) return;
  fs.mkdirSync(path.dirname(plan.attributesFile), { recursive: true });
  const existing = fs.existsSync(plan.attributesFile) ? fs.readFileSync(plan.attributesFile, 'utf-8') : '';
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const separator = existing && !existing.endsWith('\n') ? eol : '';
  fs.writeFileSync(plan.attributesFile, `${existing}${separator}${plan.attributeLines.join(eol)}${eol}`, 'utf-8');
}

/** Drops this setup's lines from an attributes file, keeping its line endings. Returns whether it changed. */
function removeAttributeLines(file: string, deleteIfEmpty: boolean): boolean {
  if (!fs.existsSync(file)) return false;
  const text = fs.readFileSync(file, 'utf-8');
  const lines = text.split(/\r?\n/);
  const kept = lines.filter(line => line.trim() !== ATTRIBUTE_COMMENT && !OUR_ATTRIBUTE.test(line.trim()));
  if (kept.length === lines.length) return false;
  const result = kept.join(text.includes('\r\n') ? '\r\n' : '\n');
  if (deleteIfEmpty && !result.trim()) fs.rmSync(file);
  else fs.writeFileSync(file, result, 'utf-8');
  return true;
}

/**
 * Undoes setup: the Git config entry, plus the attribute lines in
 * .git/info/attributes, or in .gitattributes with `shared`. Plain removal
 * never edits the committed .gitattributes; it reports when that file still
 * names the driver.
 */
export function removeMergeDriverSetup(repoRoot: string, options: { shared?: boolean } = {}): { changed: string[]; notes: string[] } {
  const changed: string[] = [];
  const notes: string[] = [];
  try {
    git(repoRoot, ['config', '--local', '--remove-section', 'merge.canopytag']);
    changed.push('removed merge.canopytag from Git config');
  } catch { /* not configured */ }
  const file = attributesPath(repoRoot, Boolean(options.shared));
  if (removeAttributeLines(file, !options.shared)) changed.push(`removed the merge=canopytag lines from ${file}`);
  const shared = attributesPath(repoRoot, true);
  if (!options.shared && readLines(shared).some(line => OUR_ATTRIBUTE.test(line.trim()))) {
    notes.push(`${shared} still names the driver; without the Git config, Git uses its line merge for those files. `
      + 'To remove those lines too, run canopytag setup merge-driver --remove --shared and commit the change.');
  }
  return { changed, notes };
}

/**
 * Doctor findings about a registered driver: missing paths, or a command
 * from before the fallback wrapper. Nothing when the driver is not set up.
 */
export function inspectMergeDriverSetup(repoRoot: string): DoctorIssue[] {
  let command: string;
  try {
    command = git(repoRoot, ['config', '--local', '--get', 'merge.canopytag.driver']);
  } catch {
    return [];
  }
  const rerun = 'Rerun canopytag setup merge-driver from a stable CanopyTag install, or remove it with --remove.';
  const match = /^'((?:[^']|'\\'')*)' '((?:[^']|'\\'')*)' merge-driver .*; s=\$\?;/.exec(command);
  if (!match) {
    return [{
      severity: 'warning', code: 'merge-driver-outdated',
      message: 'The metadata merge driver was registered by an earlier CanopyTag. If it fails to start, Git reports a conflict and leaves ours with no markers.',
      suggestion: rerun,
    }];
  }
  const missing = [readCommandPath(match[1]), readCommandPath(match[2])].filter(file => !fs.existsSync(file));
  return missing.length ? [{
    severity: 'warning', code: 'merge-driver-missing',
    message: `The metadata merge driver points at ${missing.join(' and ')}, which no longer exist${missing.length === 1 ? 's' : ''}. Merges of the metadata fall back to Git's line merge.`,
    suggestion: rerun,
  }] : [];
}

const HELP = `Usage: canopytag setup merge-driver [--shared] [--dry-run] [--remove] [--repo <path>]

Registers CanopyTag's three-way metadata merge as a Git merge driver, so two
branches that each changed canopytag/canopy.json or agent_manifest.json merge
record by record instead of conflicting on the same lines. It writes:

  Git config (local)    merge.canopytag.name and merge.canopytag.driver, which
                        runs this Node and this CanopyTag, and falls back to
                        Git's line merge if they cannot run
  attributes            canopytag/canopy.json merge=canopytag
                        canopytag/agent_manifest.json merge=canopytag
                        into .git/info/attributes (this clone only), or into
                        .gitattributes with --shared, to commit for everyone

The driver runs the CanopyTag checkout that ran setup, at whatever branch it
has out, so run setup from a stable install, not a worktree you will delete
or switch. Linked worktrees share the clone's Git config and info/attributes,
so run it once per clone. A clone without the config falls back to Git's line
merge, so committing .gitattributes is safe. Records that truly conflict
still stop the merge, with a list of what conflicted.

Git does not pass -X ours or -X theirs to a merge driver, so those options no
longer settle metadata conflicts. Merges on a Git host's server, such as a
pull request's merge button, never run local drivers.

  --shared      Write .gitattributes in the repository instead of .git/info/attributes
  --dry-run     Print what would be written, and write nothing
  --remove      Undo setup: the Git config entry and the .git/info/attributes lines.
                With --shared, the config entry and the .gitattributes lines.`;

function run(): void {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { ...CORE_OPTIONS, shared: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, remove: { type: 'boolean' } },
  });
  if (values.help || positionals[0] !== 'merge-driver' || positionals.length !== 1) {
    console.log(HELP);
    process.exitCode = values.help ? 0 : 2;
    return;
  }
  const repoRoot = path.resolve(resolveRepoRoot(values.repo));
  try {
    if (values.remove) {
      if (values['dry-run']) throw new Error('--remove does not take --dry-run.');
      const { changed, notes } = removeMergeDriverSetup(repoRoot, { shared: values.shared });
      console.log([...(changed.length ? changed : ['The merge driver was not set up; nothing to remove.']), ...notes].join('\n'));
      return;
    }
    const plan = planMergeDriverSetup(repoRoot, { shared: values.shared });
    const lines = [
      ...plan.config.map(([key, value]) => `git config --local ${key} '${value.replace(/'/g, `'\\''`)}'`),
      plan.attributeLines.length ? `append to ${plan.attributesFile}:` : `${plan.attributesFile} already has the attribute lines`,
      ...plan.attributeLines.map(line => `  ${line}`),
    ];
    if (values['dry-run']) {
      console.log(['Would run:', ...lines.map(line => `  ${line}`)].join('\n'));
      return;
    }
    applyMergeDriverSetup(repoRoot, plan);
    console.log([...lines, '', 'Merge driver ready. Undo with: canopytag setup merge-driver --remove',
      ...(values.shared ? ['Commit .gitattributes so other clones use it once they run this command too.'] : [])].join('\n'));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

const isDirectRun = process.argv[1]?.endsWith('setup.ts') || process.argv[1]?.endsWith('setup.js');
if (isDirectRun) run();
