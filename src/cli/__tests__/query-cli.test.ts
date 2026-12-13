import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '../../..');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const QUERY_CLI = path.join(REPO_ROOT, 'src', 'cli', 'query.ts');

describe('query CLI option parsing', { timeout: 30_000 }, () => {
  it('fails clearly for unknown options', () => {
    const result = spawnSync(process.execPath, [TSX_CLI, QUERY_CLI, '--definitely-unknown'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid query options:');
    expect(result.stderr).toContain('Unknown option');
    expect(result.stdout).toBe('');
  });

  it('accepts --browse and reads full summaries from the selected repository', () => {
    const repo = mkdtempSync(path.join(tmpdir(), 'canopytag-query-cli-'));
    const metadata = path.join(repo, 'canopytag');
    try {
      mkdirSync(metadata);
      const summary = 'Record annotation review independently from classification edits so readers can distinguish verified annotations from changed tags.';
      writeFileSync(path.join(metadata, 'canopy.json'), JSON.stringify({
        version: 1,
        repo_root: '',
        files: { 'src/review.ts': { feature_id: 'review', summary } },
        features: { review: { name: 'Annotation review' } },
      }));

      const result = spawnSync(process.execPath, [TSX_CLI, QUERY_CLI, '--repo', repo, '--browse'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });

      expect(result.status).toBe(0);
      expect(result.stdout).toContain('Annotation review');
      expect(result.stdout).toContain('src/review.ts');
      expect(result.stdout).toContain(summary);
    } finally {
      rmSync(repo, { recursive: true });
    }
  });
});
