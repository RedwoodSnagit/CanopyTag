import { gitRevParse, resolveCoordinationDir } from './git-repo.js';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { camelToSnake, snakeToCamel } from '../../shared/case-transform.js';
import { isUnattributedAgent, type Author, type Comment, type CommentType, type Confidence } from '../../shared/types.js';
import { atomicWrite, parseJsonFile, readCanopy, readRepoArchive, withCanopyMetadataLock, writeCanopy } from './canopy.js';
import { withFileLock } from './file-lock.js';

const uuid = z.string().uuid();
const role = z.enum(['human', 'agent']);
const inputSchema = z.object({
  path: z.string().min(1),
  text: z.string().trim().min(1),
  author: z.union([role, z.object({ role, name: z.string().optional(), session: z.string().optional() })]),
  type: z.enum(['finding', 'bug', 'improvement', 'note']).optional(),
  confidence: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).optional(),
  operationId: z.string().trim().min(1).max(256).optional(),
  session: z.string().trim().min(1).optional(),
});
const artifactSchema = inputSchema.extend({
  version: z.literal(1),
  id: uuid,
  createdAt: z.string().datetime(),
  sourceCommit: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
});
export type LiveCommentArtifact = z.infer<typeof artifactSchema>;
export interface LiveCommentInput {
  path: string;
  text: string;
  author: Author;
  type?: CommentType;
  confidence?: Confidence;
  operationId?: string;
  session?: string;
}

function location(repoRoot: string) {
  const root = fs.realpathSync.native(repoRoot);
  const inbox = path.join(resolveCoordinationDir(root), 'canopytag-comment-inbox');
  rejectLink(inbox);
  return { root, inbox };
}

function rejectLink(target: string) {
  if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('Live comments cannot follow a symbolic link here.');
  }
}

function sourcePath(value: string): string {
  const clean = value.replace(/\\/g, '/');
  if (clean.includes(':') || clean.includes('\0') || clean.split('/').some(part =>
    !part || part === '.' || part === '..' || /^\.git[. ]*$/i.test(part) ||
    (process.platform === 'win32' && (/[. ]$/.test(part) || /^git~1$/i.test(part)))) ||
    ['__proto__', 'constructor', 'prototype'].includes(clean)) {
    throw new Error('Provide a file path relative to the checkout.');
  }
  return clean;
}

function fingerprint(root: string, file: string): string | undefined {
  let target = root;
  for (const segment of sourcePath(file).split('/')) {
    target = path.join(target, segment);
    const info = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!info || info.isSymbolicLink()) return undefined;
  }
  if (!fs.statSync(target).isFile()) return undefined;
  return createHash('sha256').update(fs.readFileSync(target)).digest('hex');
}

function readArtifact(inbox: string, id: string): LiveCommentArtifact {
  const file = path.join(inbox, uuid.parse(id) + '.json');
  rejectLink(file);
  const artifact = artifactSchema.parse(snakeToCamel(parseJsonFile(file)));
  if (artifact.id !== id || sourcePath(artifact.path) !== artifact.path) {
    throw new Error('Invalid live comment identity or source path.');
  }
  return artifact;
}

function artifacts(inbox: string): LiveCommentArtifact[] {
  if (!fs.existsSync(inbox)) return [];
  return fs.readdirSync(inbox).filter(name => name.endsWith('.json'))
    .map(name => readArtifact(inbox, name.slice(0, -5)));
}

export function submitLiveComment(repoRoot: string, input: LiveCommentInput): LiveCommentArtifact {
  const { root, inbox } = location(repoRoot);
  const draft = inputSchema.parse({ ...input, path: sourcePath(input.path) });
  if (isUnattributedAgent(draft.author)) throw new Error('A live agent comment requires an attributed agent name.');
  fs.mkdirSync(inbox, { recursive: true, mode: 0o700 });
  return withFileLock(path.join(inbox, 'submit.lock'), 'Comment inbox is busy. Retry shortly.', () => {
    if (draft.operationId) {
      const previous = artifacts(inbox).find(item => item.operationId === draft.operationId);
      if (previous) {
        // The schema gives both drafts stable field order and JSON omits absent optional values.
        if (JSON.stringify(inputSchema.parse(previous)) !== JSON.stringify(draft)) {
          throw new Error('Operation ID already used for a different live comment.');
        }
        return previous;
      }
    }
    const sourceFingerprint = fingerprint(root, draft.path);
    if (!sourceFingerprint) throw new Error('Live comment source must be a regular checkout file.');
    const artifact = artifactSchema.parse({
      ...draft, version: 1, id: randomUUID(), createdAt: new Date().toISOString(),
      sourceCommit: gitRevParse(root, '--verify', 'HEAD'), sourceFingerprint,
    });
    atomicWrite(path.join(inbox, artifact.id + '.json'), JSON.stringify(camelToSnake(artifact), null, 2) + '\n');
    return artifact;
  });
}

function readCheckoutComments(canopyPath: string) {
  const dir = path.dirname(canopyPath);
  rejectLink(dir);
  rejectLink(canopyPath);
  rejectLink(path.join(dir, 'canopy_archive.json'));
  const canopy = readCanopy(canopyPath);
  const promoted = new Map<string, { comment: Comment; status: 'promoted' | 'archived' }>();
  for (const entry of readRepoArchive(canopyPath).items) {
    if (entry.kind === 'comment' && entry.item.liveEventId) {
      promoted.set(entry.item.liveEventId, { comment: entry.item, status: 'archived' });
    }
  }
  for (const card of Object.values(canopy.files)) {
    for (const comment of card.comments ?? []) {
      if (comment.liveEventId) promoted.set(comment.liveEventId, { comment, status: 'promoted' });
    }
  }
  return { canopy, promoted };
}

export function listLiveComments(repoRoot: string, options: { path?: string; limit?: number } = {}) {
  const { root, inbox } = location(repoRoot);
  const limit = z.number().int().min(1).max(100).parse(options.limit ?? 50);
  const selected = options.path === undefined ? undefined : sourcePath(options.path);
  const rows = artifacts(inbox).filter(item => !selected || item.path === selected)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    .slice(0, limit);
  if (!rows.length) return [];
  const canopyPath = path.join(root, 'canopytag', 'canopy.json');
  const { promoted } = withCanopyMetadataLock(canopyPath, () => readCheckoutComments(canopyPath));
  return rows.map(item => {
    const current = fingerprint(root, item.path);
    const applicability = !current ? 'missing' as const :
      current === item.sourceFingerprint ? 'matching' as const : 'changed' as const;
    const promotionStatus = promoted.get(item.id)?.status ?? 'pending' as const;
    return { ...item, applicability, promotionStatus };
  });
}

export function promoteLiveComment(repoRoot: string, id: string): { comment: Comment; alreadyPromoted: boolean } {
  const { root, inbox } = location(repoRoot);
  const item = readArtifact(inbox, id);
  const dir = path.join(root, 'canopytag');
  const canopyPath = path.join(dir, 'canopy.json');
  rejectLink(dir);
  return withCanopyMetadataLock(canopyPath, () => {
    rejectLink(canopyPath + '.tmp');
    const { canopy, promoted } = readCheckoutComments(canopyPath);
    const existing = promoted.get(id)?.comment;
    if (existing) return { comment: existing, alreadyPromoted: true };
    if (fingerprint(root, item.path) !== item.sourceFingerprint) {
      throw new Error('Source changed or is missing in this checkout. Review before submitting a new live comment.');
    }
    const comment: Comment = {
      id: 'RC-' + item.id, liveEventId: item.id,
      liveSource: { commit: item.sourceCommit, contentSha256: item.sourceFingerprint },
      text: item.text, author: item.author, createdAt: item.createdAt,
      ...(item.type && { type: item.type }), ...(item.confidence && { confidence: item.confidence }),
    };
    if (!Object.hasOwn(canopy.files, item.path)) canopy.files[item.path] = {};
    (canopy.files[item.path].comments ??= []).push(comment);
    fs.mkdirSync(dir, { recursive: true });
    writeCanopy(canopyPath, canopy);
    return { comment, alreadyPromoted: false };
  });
}
