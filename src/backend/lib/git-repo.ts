import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function gitRevParse(root: string, ...args: string[]): string {
  return execFileSync('git', ['-C', root, 'rev-parse', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

export function resolveGitCommonDir(repoRoot: string): string {
  const root = fs.realpathSync.native(repoRoot);
  if (path.relative(root, fs.realpathSync.native(gitRevParse(root, '--show-toplevel')))) {
    throw new Error('Shared coordination requires a Git worktree root.');
  }
  return fs.realpathSync.native(gitRevParse(root, '--path-format=absolute', '--git-common-dir'));
}

export function resolveCoordinationDir(repoRoot: string): string {
  const common = resolveGitCommonDir(repoRoot);
  const base = process.env.CANOPYTAG_COORDINATION_DIR;
  if (base === undefined) return common;
  if (!path.isAbsolute(base) || (process.platform === 'win32' && /^[\\/](?![\\/])/.test(base))) {
    throw new Error('CANOPYTAG_COORDINATION_DIR must name an absolute directory.');
  }
  const identity = process.platform === 'win32' ? common.toLowerCase() : common;
  return path.join(base, createHash('sha256').update(identity).digest('hex'));
}
