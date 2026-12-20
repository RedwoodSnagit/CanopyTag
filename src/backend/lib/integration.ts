import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ACTIVE_WORK_FILENAME, listWorkClaims, readActiveWork, resolveActiveWorkPath } from './active-work.js';
import type { ActiveWorkState } from '../../shared/types.js';
import { resolveGitCommonDir } from './git-repo.js';
import { previewGitMetadataMerge } from './metadata-merge.js';

function run(root: string, args: string[], allowConflict = false) {
  const result = spawnSync('git', ['--no-optional-locks', '-C', root, ...args], {
    encoding: 'utf8', timeout: 30_000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !(allowConflict && result.status === 1)) {
    throw new Error(result.stderr.trim() || 'Git could not run ' + args[0]);
  }
  return result;
}

function git(root: string, ...args: string[]) {
  return run(root, args).stdout;
}

function resolveCommit(root: string, ref: string) {
  if (!ref.trim()) throw new Error('Expected a non-empty revision.');
  return git(root, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
}

interface Entry {
  branch?: string;
  head?: string;
  worktree?: string;
  locked?: boolean;
  prunable?: boolean;
  dirty?: string[];
  behind?: number;
  ahead?: number;
  sameTree?: boolean;
  unavailable?: string;
}

function inventory(root: string, common: string): Entry[] {
  const entries: Entry[] = [];
  const occupied = new Set<string>();
  for (const block of git(root, 'worktree', 'list', '--porcelain', '-z').split('\0\0').filter(Boolean)) {
    const fields = block.split('\0');
    if (fields.includes('bare')) continue;
    const field = (prefix: string) => fields.find(f => f.startsWith(prefix))?.slice(prefix.length);
    const worktree = field('worktree ');
    if (!worktree || !path.isAbsolute(worktree)) throw new Error('Invalid Git worktree registration.');
    const branch = field('branch refs/heads/');
    if (branch) occupied.add(branch);
    const entry: Entry = {
      branch, worktree, head: field('HEAD '),
      locked: fields.some(f => /^locked( |$)/.test(f)),
      prunable: fields.some(f => /^prunable( |$)/.test(f)),
    };
    try {
      if (entry.prunable || path.relative(common, resolveGitCommonDir(worktree))) {
        throw new Error('Missing or mismatched checkout');
      }
      // With rename detection disabled, both endpoints are independent path records.
      const status = git(worktree, 'status', '--porcelain=v1', '-z', '--no-renames', '-uall');
      if (resolveCommit(worktree, 'HEAD') !== entry.head) throw new Error('HEAD changed during inspection');
      entry.dirty = status.split('\0').filter(Boolean).map(line => line.slice(3));
    } catch (error) {
      entry.unavailable = (error as Error).message;
    }
    entries.push(entry);
  }
  const refs = git(root, 'for-each-ref', '--format=%(objectname) %(refname:strip=2)', 'refs/heads/');
  for (const line of refs.trim().split('\n').filter(Boolean)) {
    const [head, branch] = line.split(' ');
    if (!occupied.has(branch)) entries.push({ head, branch });
  }
  return entries;
}

function preview(root: string, base: string, ref: string, entries: Entry[], active: ActiveWorkState) {
  const head = resolveCommit(root, ref);
  const { preview } = previewGitMetadataMerge(root, { ours: base, theirs: head });
  const paths = (tip: string) => git(root, 'diff', '--no-ext-diff', '--no-renames', '--name-only', '-z',
    preview.base, tip, '--').split('\0').filter(Boolean);
  const incoming = new Set(paths(head));
  const claims = incoming.size ? listWorkClaims(active, { paths: [...incoming] }).map(c => c.id) : [];
  const changed = paths(base).filter(file => incoming.has(file));
  const dirty = entries.flatMap(entry => {
    const files = entry.dirty?.filter(file => incoming.has(file));
    return files?.length ? [{ worktree: entry.worktree, files }] : [];
  });
  const merge = run(root, ['merge-tree', '--write-tree', '--no-messages', '--name-only', '-z', base, head], true);
  const [tree, ...pathsWithConflicts] = merge.stdout.split('\0');
  if (!/^[a-f0-9]{40,64}$/.test(tree)) throw new Error('Invalid Git merge-tree output.');
  return {
    ref, head, ancestor: preview.base,
    overlap: { committed: changed, dirty, claims },
    git: { conflicted: merge.status === 1, files: pathsWithConflicts.filter(Boolean) },
    metadata: { compatible: preview.changes.length, conflicts: preview.conflicts },
  };
}

// A commit can be included while a newer edit exists only in its checkout.
// Compare against the named ref only. Trees may match after a squash.
export function integrationProgress(entry: Entry) {
  if (entry.unavailable || !entry.head || entry.ahead === undefined) return 'Unavailable';
  if (entry.dirty?.length) return 'Local edits';
  if (entry.ahead === 0) return 'In target history';
  return entry.sameTree ? 'Same files, different history' : 'Outside target history';
}

export function inspectIntegration(root: string, baseRef: string, theirs?: string) {
  const common = resolveGitCommonDir(root);
  const base = resolveCommit(root, baseRef);
  const baseTree = git(root, 'rev-parse', base + '^{tree}').trim();
  const entries = inventory(root, common).map(entry => {
    if (!entry.head || entry.unavailable) return entry;
    try {
      const [behind, ahead] = git(root, 'rev-list', '--left-right', '--count', base + '...' + entry.head)
        .trim().split(/\s+/).map(Number);
      const sameTree = git(root, 'rev-parse', entry.head + '^{tree}').trim() === baseTree;
      return { ...entry, behind, ahead, sameTree };
    } catch (error) {
      return { ...entry, unavailable: (error as Error).message };
    }
  });
  const store = resolveActiveWorkPath(root);
  const shared = !!path.relative(path.join(root, 'canopytag', ACTIVE_WORK_FILENAME), store);
  const active = readActiveWork(store);
  const claims = listWorkClaims(active).map(({ id, owner, session, branch, todo, paths, expiresAt }) =>
    ({ id, owner, session, branch, todo, paths, expiresAt }));
  const byFile = new Map<string, string[]>();
  for (const entry of entries) {
    if (!entry.worktree) continue;
    for (const file of entry.dirty ?? []) {
      const checkouts = byFile.get(file) ?? [];
      checkouts.push(entry.worktree);
      byFile.set(file, checkouts);
    }
  }
  const concurrent = [...byFile].filter(([, checkouts]) => checkouts.length > 1)
    .map(([file, worktrees]) => ({ file, worktrees }));
  return {
    baseRef, base, entries: entries.map(entry => ({ ...entry, progress: integrationProgress(entry) })),
    concurrent, claimScope: shared ? 'shared' : 'checkout', claims,
    preview: theirs === undefined ? undefined : preview(root, base, theirs, entries, active),
  };
}
