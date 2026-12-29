// Inspect committed Git trees, including records removed by later commits.
// Keep private term lists out of this check and out of CI.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const maps = {
  'canopytag': 'a8b30de72358ba2fc5869b43ab7e9df845b188d8',
  'demo/canopytag': 'a0f08b92f133052d6f3d4b865a617f257413f301',
};
const paths = Object.keys(maps);
const base = process.argv[2];
const commits = new Set(['HEAD']);
if (base) {
  const start = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}');
  git('merge-base', '--is-ancestor', start, 'HEAD');
  for (const id of git('rev-list', start + '..HEAD').split('\n').filter(Boolean)) commits.add(id);
}

for (const commit of commits) {
  const actual = git('rev-parse', ...paths.map(path => commit + ':' + path)).split(/\r?\n/);
  for (const [i, path] of paths.entries()) {
    if (actual[i] !== maps[path]) {
      console.error('Unreviewed metadata in ' + path + ' at ' + commit + '. See docs/repo-local-data.md.');
      process.exit(1);
    }
  }
}
if (git('status', '--porcelain', '--untracked-files=all', '--', ...paths)) {
  console.error('Uncommitted metadata changes. Review the source map and demo before sharing.');
  process.exit(1);
}
console.log('Reviewed source and demo maps verified.');
