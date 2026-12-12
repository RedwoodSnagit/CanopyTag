import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listLiveComments, promoteLiveComment, submitLiveComment } from '../lib/comment-inbox';
import { readCanopy, writeArchive, writeCanopy } from '../lib/canopy';
import { resolveGitCommonDir } from '../lib/git-repo';

describe('shared live comment inbox', { timeout: 30_000 }, () => {
  let temp: string;
  let main: string;
  let linked: string;
  const draft = { path: 'src.txt', text: 'Record the observed behavior.', author: 'human' as const, operationId: 'retry-001' };
  const metadata = (root: string) => path.join(root, 'canopytag', 'canopy.json');

  beforeEach(() => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-inbox-'));
    main = path.join(temp, 'main');
    linked = path.join(temp, 'linked');
    fs.mkdirSync(main);
    const git = (...args: string[]) => execFileSync('git', ['-C', main, ...args], { stdio: 'pipe' });
    git('init');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(path.join(main, 'src.txt'), 'first version\n');
    fs.mkdirSync(path.join(main, 'canopytag'));
    fs.writeFileSync(metadata(main), '{"version":1,"files":{}}\n');
    git('add', '.');
    git('-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'base');
    git('worktree', 'add', '--detach', linked, 'HEAD');
  });
  afterEach(() => fs.rmSync(temp, { recursive: true, force: true }));

  it('stages across real worktrees, deduplicates retries, and promotes only in the selected checkout', () => {
    expect(resolveGitCommonDir(main)).toBe(resolveGitCommonDir(linked));
    const original = fs.readFileSync(metadata(main), 'utf8');
    const item = submitLiveComment(main, draft);
    expect(submitLiveComment(linked, { ...draft, session: undefined })).toEqual(item);
    expect(() => submitLiveComment(main, { ...draft, text: 'different' })).toThrow(/Operation ID/);
    expect(listLiveComments(linked)).toEqual([{ ...item, applicability: 'matching', promotionStatus: 'pending' }]);
    expect(fs.readFileSync(metadata(linked), 'utf8')).toBe(original);
    const { comment, alreadyPromoted } = promoteLiveComment(linked, item.id);
    expect(alreadyPromoted).toBe(false);
    expect(listLiveComments(linked)[0].promotionStatus).toBe('promoted');
    expect(listLiveComments(main)[0].promotionStatus).toBe('pending');
    expect(comment.liveSource?.contentSha256).toBe(item.sourceFingerprint);
    expect(readCanopy(metadata(linked)).files['src.txt'].comments).toEqual([comment]);
    expect(fs.readFileSync(metadata(main), 'utf8')).toBe(original);
    expect(promoteLiveComment(linked, item.id)).toEqual({ comment, alreadyPromoted: true });

    writeArchive(path.join(linked, 'canopytag', 'canopy_archive.json'), {
      version: 1, items: [{ kind: 'comment', filePath: 'src.txt', item: comment, archivedAt: new Date().toISOString() }],
    });
    const canopy = readCanopy(metadata(linked));
    canopy.files['src.txt'].comments = [];
    writeCanopy(metadata(linked), canopy);
    expect(listLiveComments(linked)[0].promotionStatus).toBe('archived');
    expect(promoteLiveComment(linked, item.id)).toEqual({ comment, alreadyPromoted: true });
    expect(readCanopy(metadata(linked)).files['src.txt'].comments).toHaveLength(0);
  });

  it('binds the exact working bytes, independent of the HEAD commit, and rejects traversal', () => {
    fs.writeFileSync(path.join(main, 'src.txt'), 'dirty bytes');
    const item = submitLiveComment(main, draft);
    expect(listLiveComments(linked)[0].applicability).toBe('changed');
    expect(() => promoteLiveComment(linked, item.id)).toThrow(/Source changed/);
    fs.unlinkSync(path.join(linked, 'src.txt'));
    expect(listLiveComments(linked)[0].applicability).toBe('missing');
    expect(() => submitLiveComment(main, { ...draft, path: '../outside' })).toThrow(/relative/);
    expect(() => submitLiveComment(main, { ...draft, path: '.git. /config' })).toThrow(/relative/);
    expect(() => promoteLiveComment(main, '../outside')).toThrow();
    expect(readCanopy(metadata(linked)).files).toEqual({});
  });
});
