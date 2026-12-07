import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildComments, renderComments } from '../comments.js';
import type { Canopy, Comment } from '../../shared/types.js';

function comment(id: string | undefined, createdAt: string | undefined, overrides: Partial<Comment> = {}): Comment {
  return {
    ...(id === undefined ? {} : { id }),
    ...(createdAt === undefined ? {} : { createdAt }),
    text: 'Review this assumption.', author: { role: 'human', name: 'Ada' }, type: 'note',
    ...overrides,
  } as Comment;
}

function fixture(): Canopy {
  return {
    version: 1, repoRoot: '', lastModifiedAt: '', features: {},
    files: {
      'docs/old.md': { status: 'superseded', featureId: 'contracts', comments: [
        comment('RC-001', '2026-07-01T10:00:00Z'),
        comment('RC-004', '2026-07-03T01:00:00+02:00', {
          text: 'Question: check the token boundary.', type: 'finding', confidence: 4,
          author: { role: 'agent', name: 'Model One', session: 'review-a' },
        }),
        comment(undefined, undefined, { text: 'Undated legacy question.', author: 'human', type: undefined }),
        comment('RC-005', '2026-02-30T00:00:00Z', { text: 'Invalid legacy date.', author: 'agent' }),
      ] },
      'src/b.ts': { featureId: 'runtime', comments: [
        comment('RC-003', '2026-07-02T23:30:00Z', { text: 'A newer bug.', type: 'bug' }),
        comment('RC-002', '2026-07-01T10:00:00Z', { text: 'Improve the check.', type: 'improvement' }),
      ] },
    },
  };
}

describe('file comments review', () => {
  it('orders actual instants newest-first, deterministically breaks ties and keeps old-doc comments', () => {
    const result = buildComments(fixture());
    expect(result.comments.map(row => row.id)).toEqual(['RC-003', 'RC-004', 'RC-001', 'RC-002', undefined, 'RC-005']);
    expect(result.total).toBe(6);
    expect(result.omitted).toBe(0);
    expect(result.comments[1]).toMatchObject({ file: 'docs/old.md', createdAt: '2026-07-03T01:00:00+02:00', chronology: 'known' });
  });

  it('preserves undated/invalid legacy values and IDs without fabricating chronology', () => {
    const canopy = fixture();
    const before = JSON.stringify(canopy);
    const result = buildComments(canopy);
    const unknown = result.comments.filter(row => row.chronology === 'unknown');
    expect(unknown).toHaveLength(2);
    expect(unknown[0]).not.toHaveProperty('id');
    expect(unknown[0]).not.toHaveProperty('createdAt');
    expect(unknown[1].createdAt).toBe('2026-02-30T00:00:00Z');
    expect(renderComments(result)).toContain('docs/old.md#(ID missing) [type unset; human; chronology unknown]');
    expect(renderComments(result)).toContain('chronology unknown (recorded: 2026-02-30T00:00:00Z)');
    expect(JSON.stringify(canopy)).toBe(before);
  });

  it('uses inclusive UTC-day or zoned-timestamp since filters and excludes unknown dates', () => {
    expect(buildComments(fixture(), { since: '2026-07-02' }).comments.map(row => row.id)).toEqual(['RC-003', 'RC-004']);
    expect(buildComments(fixture(), { since: '2026-07-02T23:00:00Z' }).comments.map(row => row.id)).toEqual(['RC-003', 'RC-004']);
    expect(buildComments(fixture(), { since: '2026-07-03T01:30:00+02:00' }).comments.map(row => row.id)).toEqual(['RC-003']);
  });

  it('preserves sub-millisecond ordering and inclusive boundaries without rounding', () => {
    const canopy = fixture();
    canopy.files = { 'docs/a.md': { comments: [
      comment('RC-001', '2026-07-01T00:00:00.123456788Z'),
      comment('RC-002', '2026-07-01T00:00:00.123456789Z'),
      comment('RC-003', '2026-07-01T02:00:00.123456790+02:00'),
    ] } };
    const result = buildComments(canopy, { since: '2026-07-01T00:00:00.123456789Z' });
    expect(result.comments.map(row => row.id)).toEqual(['RC-003', 'RC-002']);
    expect(() => JSON.stringify(result)).not.toThrow();
  });

  it.each(['2026-02-29', '2026-02-30T00:00:00Z', 'July 2 2026', '2026-07-02T12:00:00', '2026-07-02T24:00:00Z', '2026-07-02T12:00:00+99:00', ''])('rejects invalid or ambiguous since %j', since => {
    expect(() => buildComments(fixture(), { since })).toThrow(/valid YYYY-MM-DD/);
  });

  it('composes exact file, feature, name, role, type and comment-only text filters', () => {
    const result = buildComments(fixture(), {
      file: 'docs/old.md', feature: 'CONTRACTS', author: 'model one', role: 'agent', type: 'finding', search: 'TOKEN',
    });
    expect(result.comments.map(row => row.id)).toEqual(['RC-004']);
    expect(result.comments[0]).toMatchObject({ author: { role: 'agent', name: 'Model One', session: 'review-a' }, confidence: 4, featureId: 'contracts' });
    expect(buildComments(fixture(), { role: 'human' }).total).toBe(4);
    expect(buildComments(fixture(), { role: 'agent' }).total).toBe(2);
    expect(buildComments(fixture(), { author: 'human' }).total).toBe(0);
    expect(buildComments(fixture(), { search: 'contracts' }).total).toBe(0);
    expect(buildComments(fixture(), { file: 'docs' }).total).toBe(0);
    expect(buildComments(fixture(), { feature: 'contract' }).total).toBe(0);
  });

  it('bounds output by default and at the maximum, with explicit omission counts and full JSON text', () => {
    const canopy = fixture();
    canopy.files = { 'docs/a.md': { comments: Array.from({ length: 102 }, (_, i) => comment(`RC-${i}`, '2026-07-01T00:00:00Z', { text: 'x'.repeat(700) })) } };
    expect(buildComments(canopy).comments).toHaveLength(15);
    const result = buildComments(canopy, { limit: 100 });
    expect(result.comments).toHaveLength(100);
    expect(result.omitted).toBe(2);
    expect(result.comments[0].text).toHaveLength(700);
    expect(renderComments(result)).toContain('100 of 102 matching file comments; 2 omitted.');
    expect(renderComments(result)).toContain('[text truncated; use JSON]');
    expect(renderComments(result)).not.toContain('x'.repeat(601));
  });

  it.each([0, -1, 101, 1.5, NaN, Infinity])('rejects invalid limit %s', limit => {
    expect(() => buildComments(fixture(), { limit })).toThrow(/integer between 1 and 100/);
  });

  it('rejects invalid enum/empty filters and renders an empty result honestly', () => {
    expect(() => buildComments(fixture(), { role: 'robot' as any })).toThrow(/role/);
    expect(() => buildComments(fixture(), { type: 'assessment' as any })).toThrow(/type/);
    expect(() => buildComments(fixture(), { search: '  ' })).toThrow(/empty/);
    expect(renderComments(buildComments(fixture(), { search: 'absent phrase' }))).toBe('No file comments match.');
  });

  it('does not treat a legacy date-only value as a precise timestamp', () => {
    const canopy = fixture();
    canopy.files['docs/old.md'].comments = [comment('RC-010', '2026-07-01')];
    expect(buildComments(canopy, { file: 'docs/old.md' }).comments[0].chronology).toBe('unknown');
    expect(buildComments(canopy, { file: 'docs/old.md', since: '2026-01-01' }).total).toBe(0);
  });

  it('reads directory-key cards and preserves legacy warning types without extending filter enums', () => {
    const canopy = fixture();
    canopy.files['src'] = { comments: [comment('RC-020', '2026-07-04T00:00:00Z', {
      text: 'Legacy warning on this directory card.', type: 'warning' as any,
    })] };
    const result = buildComments(canopy, { file: 'src' });
    expect(result.comments[0]).toMatchObject({ id: 'RC-020', file: 'src', type: 'warning' });
    expect(renderComments(result)).toContain('src#RC-020 [warning;');
    expect(() => buildComments(canopy, { type: 'warning' as any })).toThrow(/Comment type must be/);
  });

  it('includes ordinary UI notes with omitted type in the note facet without inventing a type', () => {
    const canopy = fixture();
    delete canopy.files['docs/old.md'].comments![2].type;
    const result = buildComments(canopy, { type: 'note' });
    const untyped = result.comments.find(row => row.text === 'Undated legacy question.');
    expect(untyped).toBeDefined();
    expect(untyped).not.toHaveProperty('type');
    expect(JSON.parse(JSON.stringify(result)).comments.find((row: any) => row.text === 'Undated legacy question.')).not.toHaveProperty('type');
    expect(result.comments.every(row => row.type === undefined || row.type === 'note')).toBe(true);
  });
});

describe('comments CLI dispatcher', () => {
  it('runs JSON review through the public command without writing repo state', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-comments-'));
    try {
      const canopyDir = path.join(root, 'canopytag');
      fs.mkdirSync(canopyDir);
      const file = path.join(canopyDir, 'canopy.json');
      fs.writeFileSync(file, JSON.stringify({ version: 1, files: { 'docs/a.md': { comments: [
        { text: 'Legacy question.', author: 'human' },
        { id: 'RC-001', text: 'Recent finding.', author: { role: 'agent', name: 'Model One' }, created_at: '2026-07-01T10:00:00Z', type: 'finding' },
      ] } } }));
      const before = fs.readFileSync(file);
      const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
      const result = spawnSync(process.execPath, [path.join(checkout, 'bin/canopytag.mjs'), 'comments', '--repo', root, '--format', 'json', '--limit', '1'], { cwd: checkout, encoding: 'utf8', timeout: 15_000 });
      expect(result.status).toBe(0);
      expect(result.stderr).toBe('');
      expect(JSON.parse(result.stdout)).toMatchObject({ total: 2, omitted: 1, comments: [{ id: 'RC-001', file: 'docs/a.md' }] });
      expect(fs.readFileSync(file)).toEqual(before);
      expect(fs.readdirSync(canopyDir)).toEqual(['canopy.json']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 20_000);

  it('submits a live comment across worktrees and writes a file card only on promotion', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-live-cli-'));
    try {
      const repo = path.join(root, 'repo');
      const sibling = path.join(root, 'sibling');
      const canopyDir = path.join(repo, 'canopytag');
      fs.mkdirSync(canopyDir, { recursive: true });
      fs.writeFileSync(path.join(repo, 'contract.md'), 'First version.\n');
      const canopyFile = path.join(canopyDir, 'canopy.json');
      fs.writeFileSync(canopyFile, JSON.stringify({ version: 1, files: { 'contract.md': {} } }));
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
      git('init', '--quiet');
      git('config', '--local', 'core.autocrlf', 'false');
      git('add', '.');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Seed');
      git('worktree', 'add', '--quiet', '--detach', sibling, 'HEAD');
      const before = fs.readFileSync(canopyFile);
      const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
      const cli = (target: string, ...args: string[]) => spawnSync(process.execPath, [
        path.join(checkout, 'bin/canopytag.mjs'), 'comments', ...args, '--repo', target, '--format', 'json',
      ], { cwd: checkout, encoding: 'utf8', timeout: 15_000 });
      const add = cli(repo, 'add', '--live', '--file', 'contract.md', '--type', 'finding', '--confidence', '4',
        '--text', 'Verify contract ownership.', '--agent-name', 'Model One', '--agent-session', 'review-a', '--operation-id', 'cli-finding');
      expect(add.stderr).toBe('');
      expect(add.status).toBe(0);
      const artifact = JSON.parse(add.stdout);
      expect(artifact).toMatchObject({ path: 'contract.md', source_commit: git('rev-parse', 'HEAD').trim(), confidence: 4,
        author: { role: 'agent', name: 'Model One', session: 'review-a' } });
      expect(fs.readFileSync(canopyFile)).toEqual(before);
      expect(git('status', '--porcelain')).toBe('');

      const inbox = cli(sibling, 'inbox', '--file', 'contract.md', '--limit', '1');
      expect(inbox.stderr).toBe('');
      expect(inbox.status).toBe(0);
      expect(JSON.parse(inbox.stdout).comments).toMatchObject([{ id: artifact.id, applicability: 'matching' }]);

      const promote = cli(sibling, 'promote', artifact.id);
      expect(promote.stderr).toBe('');
      expect(promote.status).toBe(0);
      expect(JSON.parse(promote.stdout)).toMatchObject({ already_promoted: false, comment: { author: artifact.author, text: artifact.text } });
      expect(fs.readFileSync(canopyFile)).toEqual(before);
      const review = cli(sibling, '--type', 'finding');
      expect(review.stderr).toBe('');
      expect(review.status).toBe(0);
      expect(JSON.parse(review.stdout)).toMatchObject({ total: 1, comments: [{ file: artifact.path, text: artifact.text }] });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
});
