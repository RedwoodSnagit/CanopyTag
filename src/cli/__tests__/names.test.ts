import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditNames, formatNames, nameWords } from '../names';

describe('tracked name audit', () => {
  it('keeps meaningful suffixes, digits and directory dots while splitting camel case and acronyms', () => {
    expect(nameWords('HTTPServerV2.test.ts', 'file')).toEqual(['http', 'server', 'v2', 'test']);
    expect(nameWords('old.API_client', 'directory')).toEqual(['old', 'api', 'client']);
    expect(nameWords('.env', 'file')).toEqual(['env']);
    expect(nameWords('MétéoLocal.ts', 'file')).toEqual(['météo', 'local']);
    const report = auditNames(['api/HTTPServer.ts'], { explain: 'api/HTTPServer.ts' });
    expect(report.target?.missingTokens).toEqual(['http', 'server']);
    expect(report.groups[0].reason).toBe('joined words');
    expect(auditNames(['server/HTTPServer.ts']).groups[0].examples[0].missingTokens).toEqual(['http']);
  });

  it('finds exact suffixes and separates companion styles from similarly spelled components', () => {
    const paths = [
      'app/header/Menu.tsx',
      'old/header/Menu.tsx',
      'old/header/Menu.css',
      'app/NavBar.tsx',
      'app/nav_bar.tsx',
      'Menu.tsx',
    ];
    const r = auditNames(paths, { explain: 'app/header/Menu.tsx' });
    expect(r.target?.hint).toBe('app/header/Menu.tsx');
    expect(r.groups[0].total).toBe(3);
    expect(r.groups[0].examples.find((x) => x.path === 'Menu.tsx')?.hint).toBe('./Menu.tsx');
    const all = auditNames(paths);
    expect(all.totals['spelling variants']).toBe(1);
    expect(all.totals['same name']).toBe(2);
    expect(auditNames(paths, { kind: 'directory' }).groups[0].words).toEqual(['header']);
    expect(auditNames(paths, { scope: 'old/header' }).total).toBe(0);
  });

  it('keeps case and Unicode path collisions ahead of recurring vocabulary', () => {
    const r = auditNames(['a/Foo.ts', 'a/foo.ts', 'résumé.txt', 're\u0301sume\u0301.txt', 'b/bar', 'c/bar']);
    expect(r.totals['path collision']).toBe(2);
    expect(r.groups[0].reason).toBe('path collision');
    expect(auditNames(['a/item.ts', 'b/item.ts', 'XMLReader.ts'], { limit: 1 }).groups[0].reason).toBe(
      'joined words',
    );
    expect(r.totals['same name']).toBe(1);
  });

  it('orders groups stably, bounds large families and rejects invalid scopes', () => {
    const files = Array.from({ length: 11 }, (_, i) => 'pkg' + i + '/common/index.ts');
    const sorted = auditNames(files);
    expect(auditNames([...files].reverse())).toEqual(sorted);
    expect(sorted.groups.every((g) => g.total === 11 && g.examples.length === 4)).toBe(true);
    const first = auditNames(files, { limit: 1 });
    expect(first.nextOffset).toBe(1);
    expect(auditNames(files, { offset: first.nextOffset! }).groups).toEqual(sorted.groups.slice(1));
    expect(auditNames(files, { explain: files[8] }).groups[0].examples[0].path).toBe(files[8]);
    expect(() => auditNames(files, { scope: 'pk' })).toThrow('scope');
    expect(() => auditNames(files, { scope: '../pkg1' })).toThrow('relative');
    expect(() => auditNames(files, { explain: 'missing.ts' })).toThrow('not found');
    expect(() => auditNames(files, { kind: 'symbol' })).toThrow('kind');
    expect(() => auditNames(files, { limit: 101 })).toThrow('limit');
    expect(() => auditNames(files, { offset: -1 })).toThrow('offset');
    expect(formatNames(auditNames(['a/line\nbreak.ts', 'b/line\nbreak.ts']))).toContain('line\\nbreak.ts');
    expect(formatNames(auditNames(['a/x\u202ey.ts', 'b/x\u202ey.ts']))).toContain('x\\u{202e}y.ts');
  });

  it(
    'works without cards, includes only tracked names and leaves the checkout unchanged',
    { timeout: 30_000 },
    () => {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-names-'));
      try {
        const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });
        git('init', '-q');
        for (const folder of ['one', 'two', 'ignored']) {
          fs.mkdirSync(path.join(cwd, folder));
          fs.writeFileSync(path.join(cwd, folder, 'Map Tool.ts'), 'private content');
        }
        git('add', 'one', 'two');
        const status = git('status', '--porcelain');
        const result = spawnSync(
          process.execPath,
          [path.resolve('bin/canopytag.mjs'), 'names', '--repo', cwd, '--json'],
          { cwd, encoding: 'utf8' },
        );
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).counts.file).toBe(2);
        expect(result.stdout).not.toContain('private content');
        expect(git('status', '--porcelain')).toBe(status);
        expect(fs.existsSync(path.join(cwd, 'canopytag'))).toBe(false);
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    },
  );
});
