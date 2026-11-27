import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { ActionReceipt, ArchivedTodo, Author, Canopy, CanopyArchive, Project, Task, TodoCommentRef, TodoRecord, TodoUpdateFields } from '../../shared/types.js';
import { isInactiveTodoStatus, TODO_STATUSES } from '../../shared/types.js';
import { nextTodoId, reserveTodoId } from './canopy.js';

const scopeSchema = {
  file: z.string().min(1).optional().describe('Exact repo-relative file path. Mutually exclusive with project.'),
  project: z.string().trim().min(1).optional().describe('Project ID or exact name. Mutually exclusive with file.'),
};
const textSchema = z.string().trim().min(1);
const statusSchema = z.enum(TODO_STATUSES);
const rating = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]);
const tags = z.array(textSchema);

export const todoCreateSchema = z.object({
  ...scopeSchema,
  text: textSchema,
  priority: rating,
  difficulty: rating.optional(),
  tags: tags.optional(),
  source_comment: z.object({ file: z.string().min(1), id: textSchema, created_at: textSchema.optional() }).optional()
    .describe('Existing file comment that prompted this TODO'),
});

export const todoUpdateSchema = z.object({
  ...scopeSchema,
  id: textSchema.describe('Existing TODO ID'),
  status: statusSchema.optional(),
  expected_status: statusSchema.optional().describe('Require this current status before applying the update'),
  text: textSchema.optional(),
  priority: rating.optional(),
  difficulty: rating.nullable().optional().describe('Difficulty 1-5, or null to clear'),
  tags: tags.optional().describe('Replacement TODO tags. Send [] to clear.'),
  receipt: textSchema.optional().describe('Project TODO only. Append a short summary of completed work or evidence.'),
});

export const todoRestoreSchema = z.object({
  ...scopeSchema, id: textSchema,
  archived_at: textSchema.optional().describe('Select an exact archive timestamp if legacy entries share an ID and owner'),
});

export class TodoError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message);
  }
}

function todoOwner(canopy: Canopy, scope: z.output<typeof todoRestoreSchema> | { file?: string; project?: string }) {
  if ((scope.file === undefined) === (scope.project === undefined)) {
    throw new TodoError('Provide exactly one TODO scope: file or project.');
  }
  if (scope.file !== undefined) {
    if (scope.file === '__proto__') throw new TodoError('Provide a valid file path.');
    const file = Object.hasOwn(canopy.files, scope.file) ? canopy.files[scope.file] : undefined;
    if (file?.locked) throw new TodoError(`File is locked: ${scope.file}. Use add_comment to leave observations.`, 409);
    return { file: scope.file, record: file, label: scope.file };
  }
  const ref = scope.project!;
  const matches = Object.entries(canopy.projects ?? {}).filter(([key, project]) =>
    key === ref || project.id === ref || project.name.toLowerCase() === ref.toLowerCase()
  );
  if (matches.length !== 1) {
    throw new TodoError(matches.length ? `Project reference is ambiguous: ${ref}` : `Project not found: ${ref}`, matches.length ? 409 : 404);
  }
  const [projectId, record] = matches[0];
  return { projectId, record, label: `project ${projectId}` };
}

export function resolveCommentRef(canopy: Canopy, archive: CanopyArchive, ref: { file: string; id: string; created_at?: string }): TodoCommentRef {
  const live = Object.hasOwn(canopy.files, ref.file) ? canopy.files[ref.file].comments ?? [] : [];
  const archived = archive.items.flatMap(entry =>
    entry.kind === 'comment' && entry.filePath === ref.file ? [entry.item] : []);
  const matches = [...live, ...archived].filter(comment =>
    comment.id === ref.id && (!ref.created_at || comment.createdAt === ref.created_at));
  if (matches.length !== 1 || !matches[0].createdAt) {
    throw new TodoError(`Comment ${ref.id} is missing, ambiguous, or undated on ${ref.file}.`, matches.length ? 409 : 404);
  }
  return { file: ref.file, commentId: ref.id, createdAt: matches[0].createdAt };
}

export function createTodo(canopy: Canopy, archive: CanopyArchive, params: z.output<typeof todoCreateSchema>, author: Author) {
  const owner = todoOwner(canopy, params);
  const sourceComment = params.source_comment && resolveCommentRef(canopy, archive, params.source_comment);
  const todo: Task = {
    id: nextTodoId(canopy, archive), text: params.text, priority: params.priority,
    difficulty: params.difficulty, tags: params.tags, status: 'open',
    createdAt: new Date().toISOString(), createdBy: author, sourceComment,
  };
  const record = owner.record ?? (canopy.files[owner.file!] = {});
  (record.todos ??= []).push(todo);
  return { owner, todo };
}

export function updateTodo(canopy: Canopy, params: z.output<typeof todoUpdateSchema>, author: Author) {
  const owner = todoOwner(canopy, params);
  const matches = (owner.record?.todos ?? []).filter(todo => todo.id === params.id);
  if (matches.length !== 1) {
    const problem = matches.length === 0 ? 'not found' : 'ambiguous';
    throw new TodoError(`TODO ${params.id} is ${problem} in ${owner.label}.`, matches.length ? 409 : 404);
  }
  const [todo]: Task[] = matches;
  if (params.expected_status !== undefined && todo.status !== params.expected_status) {
    throw new TodoError(`TODO ${todo.id} in ${owner.label} has status ${todo.status}; expected ${params.expected_status}.`, 409);
  }

  const now = new Date().toISOString();
  const patch: TodoUpdateFields = {};
  if (params.text !== undefined) patch.text = params.text;
  if (params.priority !== undefined) patch.priority = params.priority;
  if (params.difficulty !== undefined) patch.difficulty = params.difficulty ?? undefined;
  if (params.tags !== undefined) patch.tags = params.tags;
  if (params.status !== undefined && params.status !== todo.status) {
    patch.status = params.status;
    patch.completedAt = params.status === 'done' ? now : undefined;
  }
  if (params.receipt !== undefined) {
    if (!owner.projectId) throw new TodoError('Receipts are available for project TODOs.');
    if (!(todo.receipts ?? []).some(receipt => receipt.summary === params.receipt && isDeepStrictEqual(receipt.actor, author))) {
      const used = new Set((todo.receipts ?? []).map(receipt => receipt.id));
      const receiptId = (number: number) => `AR-${todo.id.replaceAll('-', '')}-${String(number).padStart(3, '0')}`;
      let number = 1;
      while (used.has(receiptId(number))) number += 1;
      const receipt: ActionReceipt = {
        id: receiptId(number), kind: 'change', outcome: 'recorded', summary: params.receipt, actor: author, recordedAt: now,
      };
      patch.receipts = [...(todo.receipts ?? []), receipt];
    }
  }
  if ([params.text, params.priority, params.difficulty, params.tags, params.status, params.receipt].every(value => value === undefined)) {
    throw new TodoError('Provide at least one TODO field to update.');
  }

  const fields = (Object.keys(patch) as Array<keyof TodoUpdateFields>)
    .filter(field => !isDeepStrictEqual(patch[field], todo[field]));
  const before: TodoUpdateFields = {};
  const after: TodoUpdateFields = {};
  const editable: TodoUpdateFields = todo;
  function record<K extends keyof TodoUpdateFields>(field: K): void {
    before[field] = todo[field];
    after[field] = patch[field];
    if (patch[field] === undefined) delete editable[field];
    else editable[field] = patch[field];
  }
  fields.forEach(record);
  return { owner, todo, fields, before, after, now };
}

export function listArchivedTodos(archive: CanopyArchive, scope: { id?: string; file?: string; project?: string } = {}): ArchivedTodo[] {
  return archive.items.filter((entry): entry is ArchivedTodo =>
    entry.kind === 'todo' && (!scope.id || entry.item.id === scope.id)
    && (!scope.file || entry.filePath === scope.file) && (!scope.project || entry.projectId === scope.project)
  ).sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
}

export function archiveTodo(canopy: Canopy, archive: CanopyArchive, params: z.output<typeof todoRestoreSchema>): ArchivedTodo {
  const owner = todoOwner(canopy, params);
  const todos = owner.record?.todos ?? [];
  const matches = todos.filter(todo => todo.id === params.id);
  if (matches.length !== 1) throw new TodoError(`TODO ${params.id} is missing or ambiguous in ${owner.label}.`, matches.length ? 409 : 404);
  const [todo] = matches;
  if (!isInactiveTodoStatus(todo.status)) throw new TodoError('Finish, defer, or dismiss this TODO before archiving.');
  if (owner.projectId && todos.some(task => task !== todo && (task as Task).dependencies?.some(edge => edge.taskId === todo.id))) {
    throw new TodoError('This TODO is referenced by another project task. Keep it in the project to preserve dependencies.', 409);
  }
  reserveTodoId(canopy, todo.id);
  todos.splice(todos.indexOf(todo), 1);
  const archived: ArchivedTodo = {
    kind: 'todo', item: todo, archivedAt: new Date().toISOString(),
    ...(owner.projectId ? { projectId: owner.projectId } : { filePath: owner.file! }),
  };
  archive.items.push(archived);
  return archived;
}

export function restoreTodo(canopy: Canopy, archive: CanopyArchive, params: z.output<typeof todoRestoreSchema>) {
  const owner = todoOwner(canopy, params);
  const matches = listArchivedTodos(archive, { id: params.id, file: owner.file, project: owner.projectId })
    .filter(entry => !params.archived_at || entry.archivedAt === params.archived_at);
  if (matches.length !== 1) throw new TodoError(`Archived TODO ${params.id} is missing or ambiguous in ${owner.label}.`, matches.length ? 409 : 404);
  const [archived] = matches;
  const records = [...Object.values(canopy.files), ...Object.values<Project>(canopy.projects ?? {})];
  if (records.some(record => record.todos?.some(todo => todo.id === archived.item.id))) {
    throw new TodoError(`Cannot reopen ${params.id}: its ID is already in use on a live TODO.`, 409);
  }
  if (owner.projectId) {
    const missing = archived.item.dependencies?.find(edge =>
      edge.taskId !== archived.item.id && !owner.record?.todos?.some(todo => todo.id === edge.taskId));
    if (missing) throw new TodoError(`Reopen or repair referenced task ${missing.taskId} first.`, 409);
  }
  const todo: Task = { ...archived.item, status: 'open' };
  delete todo.completedAt;
  const record = owner.record ?? (canopy.files[owner.file!] = {});
  (record.todos ??= []).push(todo);
  reserveTodoId(canopy, todo.id);
  archive.items.splice(archive.items.indexOf(archived), 1);
  return { owner, todo };
}

export function todoRecords(canopy: Canopy, archive: CanopyArchive, archiveOnly = false): TodoRecord[] {
  const archived = listArchivedTodos(archive).map(({ item, filePath, projectId, archivedAt }) =>
    ({ item, filePath, projectId, archivedAt }));
  if (archiveOnly) return archived;
  return [
    ...Object.entries(canopy.files).flatMap(([filePath, file]) =>
      (file.todos ?? []).map(item => ({ item, filePath, projectId: undefined, archivedAt: undefined }))),
    ...Object.entries(canopy.projects ?? {}).flatMap(([projectId, project]) =>
      (project.todos ?? []).map(item => ({ item, filePath: undefined, projectId, archivedAt: undefined }))),
    ...archived,
  ];
}

export function commentFollowUps(canopy: Canopy, archive: CanopyArchive, sourceFile: string) {
  return todoRecords(canopy, archive).filter(row => row.item.sourceComment?.file === sourceFile);
}
