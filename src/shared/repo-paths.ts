import path from 'node:path';

/** Why a stored repo-relative path is unsafe, or undefined when it is safe. */
export function unsafeRepoPathReason(value: string): string | undefined {
  const normalized = value.replace(/\\/g, '/');
  if (path.posix.isAbsolute(normalized) || path.win32.isAbsolute(value)) {
    return 'absolute path';
  }
  if (normalized.split('/').includes('..')) {
    return 'parent-directory traversal';
  }
  if (normalized.length === 0 || normalized === '.') {
    return 'empty or repository-root path';
  }
  return undefined;
}
