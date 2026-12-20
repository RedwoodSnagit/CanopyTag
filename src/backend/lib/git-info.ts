import { execFileSync } from 'child_process';

/**
 * Get the last git commit date for a file.
 * Returns ISO date string or undefined if not tracked / git unavailable.
 */
export function getLastModified(repoRoot: string, relativePath: string): string | undefined {
  try {
    const result = execFileSync(
      'git',
      ['log', '-1', '--format=%aI', '--', relativePath],
      // A copied catalogue may have no Git history. Keep the optional
      // probe's diagnostics out of the caller's CLI or MCP output.
      { cwd: repoRoot, encoding: 'utf-8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    return result || undefined;
  } catch {
    return undefined;
  }
}

// Walk recent history once for ordinary catalogue paths. A change introduced
// by a merge might have been authored on another branch. In that case ask
// Git for the individual history instead of reporting the merge date.
function recentDates(repoRoot: string, paths: string[]): Map<string, string> {
  const dates = new Map<string, string>();
  if (paths.length < 2 || paths.join(' ').length > 16000 ||
      paths.some(p => !p || p.startsWith(':') || /[*?\[\\]/.test(p))) return dates;
  try {
    const log = execFileSync('git', [
      'log', '--first-parent', '--diff-merges=first-parent', '--no-renames', '--relative',
      '-n', '128', '--name-only', '-z', '--format=%x00%aI%x20%P', '--', ...paths,
    ], { cwd: repoRoot, encoding: 'utf-8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    const remaining = new Set(paths);
    // Git terminates paths with NUL. The extra NUL before each header
    // separates commits even when a path contains whitespace or a newline.
    for (const record of log.slice(1).split('\0\0')) {
      const boundary = record.indexOf('\0\n');
      if (boundary < 0) continue;
      const [date, ...parents] = record.slice(0, boundary).split(' ');
      for (const file of record.slice(boundary + 2).split('\0')) {
        if (remaining.delete(file) && parents.length < 2) dates.set(file, date);
      }
      if (!remaining.size) break;
    }
  } catch {
    // Older Git versions, large diffs and repositories without history
    // retain the per-path behavior.
  }
  return dates;
}

export function getLastModifiedBatch(
  repoRoot: string,
  relativePaths: string[]
): Map<string, string> {
  const result = new Map<string, string>();
  const paths = [...new Set(relativePaths)];
  const recent = recentDates(repoRoot, paths);
  for (const p of paths) {
    const date = recent.get(p) ?? getLastModified(repoRoot, p);
    if (date) result.set(p, date);
  }
  return result;
}
