import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { snakeToCamel, camelToSnake } from '../../shared/case-transform';
import { nextCommentId, parseJsonFile, readCanopy, readRepoArchive, reserveCommentId, reserveTodoId, withCanopyMetadataLock, writeCanopyAndSidecar } from './canopy.js';
import type {
  AgentManifest,
  AgentManifestEntry,
  AgentReviewAction,
  Author,
  Canopy,
  Comment,
  FileCanopy,
  Project,
  TodoUpdateFields,
  StagedSuggestionPreview,
} from '../../shared/types';
import { resolveCanopyPath } from '../../cli/shared.js';
import { commentFollowUps, createTodo, todoCreateSchema } from './todos.js';

const EMPTY_AGENT_MANIFEST: AgentManifest = {
  version: 1,
  entries: [],
};

function atomicWrite(filePath: string, content: string): void {
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, content, 'utf-8');
  fs.renameSync(tmp, filePath);
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function validateManifestShape(obj: unknown): AgentManifest {
  if (!isPlainObject(obj)) {
    throw new Error('Invalid agent_manifest.json: expected a JSON object');
  }
  if (obj.version !== undefined && typeof obj.version !== 'number') {
    throw new Error(
      `Invalid agent_manifest.json: 'version' must be a number (got ${typeof obj.version})`
    );
  }
  if (obj.entries !== undefined && !Array.isArray(obj.entries)) {
    const got = obj.entries === null ? 'null' : typeof obj.entries;
    throw new Error(`Invalid agent_manifest.json: 'entries' must be an array (got ${got})`);
  }
  return {
    version: typeof obj.version === 'number' ? obj.version : 1,
    entries: Array.isArray(obj.entries) ? (obj.entries as AgentManifest['entries']) : [],
  };
}

export function emptyAgentManifest(): AgentManifest {
  return {
    version: EMPTY_AGENT_MANIFEST.version,
    entries: [],
  };
}

export function resolveAgentManifestPath(repoRoot?: string): string {
  const canopyPath = resolveCanopyPath(repoRoot);
  return resolveAgentManifestPathFromCanopyPath(canopyPath);
}

export function resolveAgentManifestPathFromCanopyPath(canopyPath: string): string {
  return path.join(path.dirname(canopyPath), 'agent_manifest.json');
}

export function readAgentManifest(filePath: string): AgentManifest {
  if (!fs.existsSync(filePath)) {
    return emptyAgentManifest();
  }
  const raw = parseJsonFile(filePath);
  const manifest = validateManifestShape(snakeToCamel(raw));
  manifest.entries = manifest.entries.map(normalizeManifestEntry);
  return manifest;
}

export function writeAgentManifest(filePath: string, manifest: AgentManifest): void {
  const snake = camelToSnake(manifest);
  atomicWrite(filePath, JSON.stringify(snake, null, 2) + '\n');
}

export function writeCanopyWithActivity(canopyPath: string, canopy: Canopy, manifestPath: string, manifest: AgentManifest): void {
  writeCanopyAndSidecar(canopyPath, canopy, () => writeAgentManifest(manifestPath, manifest));
}

export function nextManifestEntryId(manifest: AgentManifest): string {
  let max = 0;
  for (const entry of manifest.entries) {
    const match = entry.id.match(/^AM-(\d+)$/);
    if (match) {
      max = Math.max(max, parseInt(match[1], 10));
    }
  }
  return `AM-${String(max + 1).padStart(3, '0')}`;
}

function normalizeManifestEntry(entry: AgentManifestEntry): AgentManifestEntry {
  const legacyStatus = entry.status as string;
  const status = legacyStatus === 'accepted'
    ? 'agreed'
    : legacyStatus === 'dismissed'
      ? 'rejected'
      : entry.status;
  return { ...entry, status };
}

export function appendAgentManifestEntry(
  manifestPath: string,
  buildEntry: (manifest: AgentManifest) => AgentManifestEntry,
): AgentManifestEntry {
  const manifest = readAgentManifest(manifestPath);
  const entry = normalizeManifestEntry(buildEntry(manifest));
  manifest.entries.push(entry);
  writeAgentManifest(manifestPath, manifest);
  return entry;
}

function ensureFileEntry(canopy: ReturnType<typeof readCanopy>, filePath: string): FileCanopy {
  if (!canopy.files[filePath]) {
    canopy.files[filePath] = {};
  }
  return canopy.files[filePath];
}

function pruneEmptyFileCanopy(canopy: ReturnType<typeof readCanopy>, filePath: string): void {
  const entry = canopy.files[filePath];
  if (!entry) return;
  if (Object.keys(entry).length === 0) {
    delete canopy.files[filePath];
  }
}

function applyBeforeSnapshot(target: FileCanopy, snapshot: Partial<FileCanopy>, field: keyof FileCanopy): void {
  const value = snapshot[field];
  if (value === undefined) {
    delete target[field];
  } else {
    (target as any)[field] = value;
  }
}

function applyProjectBeforeSnapshot(target: Project, snapshot: Partial<Project>, field: keyof Project): void {
  const value = snapshot[field];
  if (value === undefined) {
    delete (target as any)[field];
  } else {
    (target as any)[field] = value;
  }
}

function sameSnapshotValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function proposedCard(entry: AgentManifestEntry): Partial<FileCanopy> {
  if (!entry.proposal) return {};
  const { fileStatus, ...rest } = entry.proposal;
  return fileStatus === undefined ? rest : { ...rest, status: fileStatus };
}

export function snapshotSuggestedFields(canopy: Canopy, entry: AgentManifestEntry): Partial<FileCanopy> {
  const file = entry.file && Object.hasOwn(canopy.files, entry.file) ? canopy.files[entry.file] : undefined;
  return Object.fromEntries(Object.keys(proposedCard(entry)).map(field => [field, file?.[field as keyof FileCanopy]]));
}

function readStage(manifest: AgentManifest, id: string): AgentManifestEntry {
  const entry = manifest.entries.find(candidate => candidate.id === id);
  if (!entry || entry.kind !== 'suggestion' || entry.applied !== false
    || (entry.status !== 'pending' && entry.status !== 'agreed') || !entry.file) {
    throw new Error(`Activity entry ${id} has no available staged suggestion.`);
  }
  return entry;
}

function previewSuggestion(canopy: Canopy, entry: AgentManifestEntry): StagedSuggestionPreview {
  const proposed = proposedCard(entry);
  const current = snapshotSuggestedFields(canopy, entry);
  const fields = Object.keys(proposed) as Array<keyof FileCanopy>;
  const changes: StagedSuggestionPreview['changes'] = fields.map(field => ({
    field, before: current[field], after: proposed[field],
  }));
  if (entry.comment?.trim()) changes.push({ field: 'New comment', before: undefined, after: entry.comment });
  if (entry.todo) changes.push({ field: 'New TODO', before: undefined, after: entry.todo });

  const file = canopy.files[entry.file!];
  const stale = entry.stagedBase && fields.some(field => !isDeepStrictEqual(entry.stagedBase![field], current[field]));
  let reason: string | undefined;
  if (stale) reason = 'A proposed field changed since staging. Dismiss this suggestion and stage a fresh one.';
  else if (file?.locked && (fields.length || entry.todo)) reason = 'This file is locked.';
  else if (!changes.length) reason = 'This suggestion contains review notes only.';
  const token = createHash('sha256').update(JSON.stringify([entry.id, entry.file, changes])).digest('hex');
  return { token, changes, canApply: reason === undefined, reason };
}

export function getStagedSuggestionPreview(canopyPath: string, manifestPath: string, id: string): StagedSuggestionPreview {
  return withCanopyMetadataLock(canopyPath, () => {
    const entry = readStage(readAgentManifest(manifestPath), id);
    return previewSuggestion(readCanopy(canopyPath), entry);
  });
}

function applyStagedSuggestion(canopyPath: string, entry: AgentManifestEntry, token?: string): Canopy {
  const canopy = readCanopy(canopyPath);
  const preview = previewSuggestion(canopy, entry);
  if (!preview.canApply) throw new Error(preview.reason);
  if ((!entry.stagedBase || token !== undefined) && token !== preview.token) {
    throw new Error('The suggestion or live values changed. Refresh the preview before applying.');
  }
  const filePath = entry.file!;
  const file = ensureFileEntry(canopy, filePath);
  const proposed = proposedCard(entry);
  Object.assign(file, proposed);
  if (preview.changes.some(({ field, before, after }) =>
    ['validity', 'clarity', 'completeness', 'stability'].includes(field) && before !== after)) {
    file.scoresReviewed = false;
  }
  const archive = readRepoArchive(canopyPath);
  if (entry.comment?.trim()) {
    (file.comments ??= []).push({
      id: nextCommentId(canopy, archive), text: entry.comment.trim(), author: entry.author,
      createdAt: new Date().toISOString(), type: 'note',
    });
  }
  if (entry.todo) {
    createTodo(canopy, archive, todoCreateSchema.parse({ ...entry.todo, file: filePath, priority: entry.todo.priority ?? 3 }), entry.author);
  }
  return canopy;
}

function revertManifestEntry(canopyPath: string, entry: AgentManifestEntry): Canopy | undefined {
  const undo = entry.undo;
  if (!undo || !entry.canReject) return;

  const canopy = readCanopy(canopyPath);

  switch (undo.type) {
    case 'annotate': {
      if (!entry.file) throw new Error(`Activity entry ${entry.id} has no file subject.`);
      const file = ensureFileEntry(canopy, entry.file);
      const fields = new Set<keyof FileCanopy>([
        ...(Object.keys(undo.before) as Array<keyof FileCanopy>),
        ...(Object.keys(undo.after) as Array<keyof FileCanopy>),
      ]);
      // Validate the entire snapshot before restoring any field. An older
      // review action must not erase annotations added by a later edit.
      for (const field of fields) {
        if (!sameSnapshotValue(file[field], undo.after[field])) {
          throw new Error(`Cannot reject ${entry.id}: file ${entry.file}.${String(field)} changed afterward.`);
        }
      }
      for (const field of fields) {
        applyBeforeSnapshot(file, undo.before, field);
      }
      pruneEmptyFileCanopy(canopy, entry.file);
      break;
    }
    case 'comment': {
      if (!entry.file) throw new Error(`Activity entry ${entry.id} has no file subject.`);
      if (commentFollowUps(canopy, readRepoArchive(canopyPath), entry.file)
        .some(row => row.item.sourceComment?.commentId === undo.commentId)) {
        throw new Error(`Cannot reject ${entry.id}: comment ${undo.commentId} has linked TODOs.`);
      }
      const file = ensureFileEntry(canopy, entry.file);
      const comments = file.comments ?? [];
      reserveCommentId(canopy, undo.commentId);
      file.comments = comments.filter((comment) => comment.id !== undo.commentId);
      if (file.comments.length === 0) delete file.comments;
      pruneEmptyFileCanopy(canopy, entry.file);
      break;
    }
    case 'todo': {
      const todos = entry.projectId
        ? canopy.projects?.[entry.projectId]?.todos
        : entry.file ? canopy.files[entry.file]?.todos : undefined;
      const matches = todos?.filter(todo => todo.id === undo.todoId) ?? [];
      if (matches.length > 1 || (matches.length === 1 && undo.todo && !isDeepStrictEqual(matches[0], undo.todo))) {
        throw new Error(`Cannot reject ${entry.id}: TODO ${undo.todoId} changed after creation.`);
      }
      reserveTodoId(canopy, undo.todoId);
      if (entry.projectId) {
        const project = canopy.projects?.[entry.projectId];
        if (!project) throw new Error(`Project not found while reverting ${entry.id}: ${entry.projectId}`);
        project.todos = (project.todos ?? []).filter((todo) => todo.id !== undo.todoId);
        if (project.todos.length === 0) delete project.todos;
      } else {
        if (!entry.file) throw new Error(`Activity entry ${entry.id} has no TODO subject.`);
        const file = ensureFileEntry(canopy, entry.file);
        file.todos = (file.todos ?? []).filter((todo) => todo.id !== undo.todoId);
        if (file.todos.length === 0) delete file.todos;
        pruneEmptyFileCanopy(canopy, entry.file);
      }
      break;
    }
    case 'todo-update': {
      const todos = entry.projectId
        ? canopy.projects?.[entry.projectId]?.todos
        : entry.file ? canopy.files[entry.file]?.todos : undefined;
      const matches = todos?.filter(todo => todo.id === undo.todoId) ?? [];
      if (matches.length !== 1 || matches[0].createdAt !== undo.todoCreatedAt) {
        throw new Error(`Cannot reject ${entry.id}: TODO ${undo.todoId} is missing or its identity changed.`);
      }
      const todo: TodoUpdateFields = matches[0];
      const fields = new Set<keyof TodoUpdateFields>([
        ...(Object.keys(undo.before) as Array<keyof TodoUpdateFields>),
        ...(Object.keys(undo.after) as Array<keyof TodoUpdateFields>),
      ]);
      for (const field of fields) {
        if (!sameSnapshotValue(todo[field], undo.after[field])) {
          throw new Error(`Cannot reject ${entry.id}: TODO ${undo.todoId}.${field} changed afterward.`);
        }
      }
      Object.assign(todo, undo.before);
      for (const field of fields) {
        if (undo.before[field] === undefined) delete todo[field];
      }
      break;
    }
    case 'rename-tag': {
      // A tag rename spans multiple cards, so preflight every card before
      // restoring any of them.
      for (const fileChange of undo.files) {
        const target = canopy.files[fileChange.path];
        if (!sameSnapshotValue(target?.tags, fileChange.after)) {
          throw new Error(`Cannot reject ${entry.id}: file ${fileChange.path}.tags changed afterward.`);
        }
      }
      for (const fileChange of undo.files) {
        const target = ensureFileEntry(canopy, fileChange.path);
        if (fileChange.before === undefined) {
          delete target.tags;
        } else {
          target.tags = [...fileChange.before];
        }
        pruneEmptyFileCanopy(canopy, fileChange.path);
      }
      break;
    }
    case 'suggestion':
      break;
    case 'project-create': {
      const current = canopy.projects?.[undo.projectId];
      if (!current) break;
      if (!sameSnapshotValue(current, undo.project)) {
        throw new Error(`Cannot reject ${entry.id}: project ${undo.projectId} changed after creation.`);
      }
      delete canopy.projects![undo.projectId];
      break;
    }
    case 'project-update': {
      const project = canopy.projects?.[undo.projectId];
      if (!project) throw new Error(`Project not found while reverting ${entry.id}: ${undo.projectId}`);
      const fields = new Set<keyof Project>([
        ...(Object.keys(undo.before) as Array<keyof Project>),
        ...(Object.keys(undo.after) as Array<keyof Project>),
      ]);
      for (const field of fields) {
        if (!sameSnapshotValue(project[field], undo.after[field])) {
          throw new Error(`Cannot reject ${entry.id}: project ${undo.projectId}.${String(field)} changed afterward.`);
        }
      }
      for (const field of fields) applyProjectBeforeSnapshot(project, undo.before, field);
      break;
    }
  }

  return canopy;
}

function addHumanFixComment(canopyPath: string, filePath: string, note: string, reviewer: Author): Canopy {
  const canopy = readCanopy(canopyPath);
  const file = ensureFileEntry(canopy, filePath);
  if (!file.comments) file.comments = [];

  const comment: Comment = {
    id: nextCommentId(canopy, readRepoArchive(canopyPath)),
    text: note.trim(),
    author: reviewer,
    createdAt: new Date().toISOString(),
    type: 'improvement',
  };

  file.comments.push(comment);
  return canopy;
}

export function reviewAgentManifestEntry(
  canopyPath: string,
  manifestPath: string,
  params: { id: string; action: AgentReviewAction; note?: string; reviewer?: Author; token?: string },
): AgentManifestEntry {
  return withCanopyMetadataLock(canopyPath, () => reviewEntry(canopyPath, manifestPath, params));
}

function reviewEntry(
  canopyPath: string,
  manifestPath: string,
  params: { id: string; action: AgentReviewAction; note?: string; reviewer?: Author; token?: string },
): AgentManifestEntry {
  const manifest = readAgentManifest(manifestPath);
  const entry = manifest.entries.find((candidate) => candidate.id === params.id);

  if (!entry) {
    throw new Error(`Activity entry not found: ${params.id}`);
  }

  const staged = entry.kind === 'suggestion' && entry.applied === false;
  const stageAction = params.action === 'apply' || params.action === 'dismiss';
  if (stageAction) readStage(manifest, entry.id);
  else if (staged) throw new Error('Use Apply or Dismiss to review a staged suggestion.');
  else if (entry.status !== 'pending') {
    throw new Error(`Activity entry ${params.id} is already ${entry.status}.`);
  }

  const reviewer = params.reviewer ?? { role: 'human' as const };
  const now = new Date().toISOString();
  let canopy: Canopy | undefined;

  if (params.action === 'apply') {
    canopy = applyStagedSuggestion(canopyPath, entry, params.token);
    entry.status = 'agreed';
    entry.applied = true;
    entry.reviewNote = params.note?.trim() || undefined;
  } else if (params.action === 'dismiss') {
    entry.status = 'rejected';
    entry.reviewNote = params.note?.trim() || undefined;
  } else if (params.action === 'fix') {
    const note = params.note?.trim();
    if (!note) {
      throw new Error('Fix requires a note.');
    }
    // File fixes retain the established visible improvement comment. Project
    // activities have no comment collection, so the review note is the audit
    // record and no unrelated file path is fabricated.
    if (entry.file) canopy = addHumanFixComment(canopyPath, entry.file, note, reviewer);
    entry.status = 'fixed';
    entry.reviewNote = note;
  } else if (params.action === 'reject') {
    canopy = revertManifestEntry(canopyPath, entry);
    entry.status = 'rejected';
    entry.reviewNote = params.note?.trim() || undefined;
  } else if (params.action === 'agree') {
    entry.status = 'agreed';
    entry.reviewNote = params.note?.trim() || undefined;
  } else {
    throw new Error('Unknown Activity review action.');
  }

  entry.reviewedAt = now;
  entry.reviewer = reviewer;
  if (canopy) writeCanopyWithActivity(canopyPath, canopy, manifestPath, manifest);
  else writeAgentManifest(manifestPath, manifest);
  return entry;
}
