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
import { CORE_OPTIONS, resolveRepoRoot } from './shared.js';

export const MERGE_DRIVER_FILES = ['canopytag/canopy.json', 'canopytag/agent_manifest.json'] as const;
const ATTRIBUTE_COMMENT = '# CanopyTag metadata merge driver (canopytag setup merge-driver)';
const attributeLine = (file: string) => `${file} merge=canopytag`;

export interface MergeDriverPlan {
  /** Git config entries to set, as `git config --local` keys and values. */
  config: Array<[string, string]>;
  /** The attributes file to write: .git/info/attributes, or .gitattributes with --shared. */
  attributesFile: string;
  /** Lines the attributes file needs that it does not already have. */
  attributeLines: string[];
}

function git(repoRoot: string, args: string[]): string {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** The command Git runs: this Node and this CanopyTag, as forward-slash paths so Git's shell reads them as written. */
export function mergeDriverCommand(node = process.execPath, bin = defaultBinPath()): string {
  const quote = (value: string) => `"${value.replace(/\\/g, '/').replace(/"/g, '\\"')}"`;
  return `${quote(node)} ${quote(bin)} merge-driver %O %A %B %P`;
}

function defaultBinPath(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'canopytag.mjs');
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
  const present = new Set(readLines(attributesFile).map(line => line.trim()));
  const missing = MERGE_DRIVER_FILES.map(attributeLine).filter(line => !present.has(line));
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
  const separator = existing && !existing.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(plan.attributesFile, `${existing}${separator}${plan.attributeLines.join('\n')}\n`, 'utf-8');
}

/** Removes the Git config entry and the attribute lines from both attributes files. Returns what it changed. */
export function removeMergeDriverSetup(repoRoot: string): string[] {
  const changed: string[] = [];
  try {
    git(repoRoot, ['config', '--local', '--remove-section', 'merge.canopytag']);
    changed.push('removed merge.canopytag from Git config');
  } catch { /* not configured */ }
  const ours = new Set([ATTRIBUTE_COMMENT, ...MERGE_DRIVER_FILES.map(attributeLine)]);
  for (const file of [attributesPath(repoRoot, false), attributesPath(repoRoot, true)]) {
    const lines = readLines(file);
    const kept = lines.filter(line => !ours.has(line.trim()));
    if (kept.length === lines.length) continue;
    fs.writeFileSync(file, kept.join('\n'), 'utf-8');
    changed.push(`removed the merge=canopytag lines from ${file}`);
  }
  return changed;
}

const HELP = `Usage: canopytag setup merge-driver [--shared] [--dry-run] [--remove] [--repo <path>]

Registers CanopyTag's three-way metadata merge as a Git merge driver, so two
branches that each changed canopytag/canopy.json or agent_manifest.json merge
record by record instead of conflicting on the same lines. It writes:

  Git config (local)    merge.canopytag.name and merge.canopytag.driver, which
                        runs this Node and this CanopyTag
  attributes            canopytag/canopy.json merge=canopytag
                        canopytag/agent_manifest.json merge=canopytag
                        into .git/info/attributes (this clone only), or into
                        .gitattributes with --shared, to commit for everyone

Linked worktrees share the clone's Git config and info/attributes, so run it
once per clone. A clone without the config falls back to Git's line merge,
so committing .gitattributes is safe. Records that truly conflict still
stop the merge, with conflict markers and a list of what conflicted.

  --shared      Write .gitattributes in the repository instead of .git/info/attributes
  --dry-run     Print what would be written, and write nothing
  --remove      Remove the Git config entry and the attribute lines`;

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
      const changed = removeMergeDriverSetup(repoRoot);
      console.log(changed.length ? changed.join('\n') : 'The merge driver was not set up; nothing to remove.');
      return;
    }
    const plan = planMergeDriverSetup(repoRoot, { shared: values.shared });
    const lines = [
      ...plan.config.map(([key, value]) => `git config --local ${key} '${value}'`),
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
