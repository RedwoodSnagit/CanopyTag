import { exactProjects } from '../../shared/project-ids.js';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type {
  ActionReceipt, ArchivedTodo, Author, Canopy, CanopyArchive, Check, Project, ResourceRef, Task, TaskPacketField,
  TodoCommentRef, TodoRecord, TodoUpdateFields,
} from '../../shared/types.js';
import {
  isInactiveTodoStatus, RESOURCE_KINDS, RESOURCE_ROLES, TASK_DEPENDENCY_TYPES, TODO_STATUSES,
} from '../../shared/types.js';
import { findProjectTaskDependencyCycles } from '../../shared/project-tasks.js';
import { unsafeRepoPathReason } from '../../shared/repo-paths.js';
import { issueTicket } from './todo-tickets.js';
import { namesTodo, todoNames } from '../../shared/todo-ids.js';
import { reserveTodoId } from './canopy.js';
import { createRecordId, TRACKABLE_RECORD_ID } from './record-id.js';
import { BriefError, briefedInputSchema, briefValue, checkContent, checksValue, labelChecks } from './briefs.js';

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

// A lane says who should carry the work. Session IDs belong in claims and
// receipts, which record who actually did.
const laneSchema = z.union([
  z.enum(['human', 'agent']),
  z.object({ role: z.enum(['human', 'agent']), name: textSchema.optional() }).strict(),
]);
const textList = z.array(textSchema);
const PACKET_ONLY = 'Project TODO only. Replaces the list; send [] to clear.';

const verbatim = z.string().refine(value => value.trim().length > 0, 'Expected non-blank text');
export const decisionSchema = z.object({
  todo_created_at: verbatim.describe('Exact createdAt of the target TODO, to guard against a different record'),
  question: verbatim.describe('Exact task text tagged decision, or one of its open questions'),
  choice: verbatim,
  words: verbatim.describe('The original human answer, without paraphrasing'),
  answered_by: textSchema,
  answered_at: z.string().datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)), 'Invalid answer time'),
}).strict();

export const todoUpdateSchema = z.object({
  ...scopeSchema,
  id: textSchema.describe('Existing TODO ID'),
  status: statusSchema.optional(),
  expected_status: statusSchema.optional().describe('Require this current status before applying the update'),
  text: textSchema.optional(),
  priority: rating.optional(),
  difficulty: rating.nullable().optional().describe('Difficulty 1-5, or null to clear'),
  tags: tags.optional().describe('Replacement TODO tags. Send [] to clear.'),
  ...briefedInputSchema,
  receipt: textSchema.optional().describe('Append a short summary of completed work or evidence.'),
  decision: decisionSchema.optional().describe('Append a human answer alone, with exact file or project ID. Does not close the task.'),
  pr: textSchema.optional().describe(
    'Link a pull request ("#123", "owner/repo#123", or its URL) with a receipt. Combine with receipt to word the summary.'),
  validates: textSchema.optional().describe(
    'Name a check on this TODO, by label or 1-based number, that the receipt is evidence for. Records a validation receipt; combine with pr and receipt.'),
  why_now: textSchema.nullable().optional().describe('Project TODO only. Why this work matters now, or null to clear.'),
  milestone_id: textSchema.nullable().optional().describe('Project TODO only. A milestone ID in the same project, or null to clear.'),
  acceptance: textList.optional().describe(`Legacy criteria. Use checks for new work. ${PACKET_ONLY}`),
  dependencies: z.array(z.object({
    type: z.enum(TASK_DEPENDENCY_TYPES),
    task_id: textSchema.describe('Another TODO in the same project'),
    reason: textSchema.optional(),
  })).optional().describe(`Typed edges to other TODOs in the project. ${PACKET_ONLY}`),
  owners: z.array(laneSchema).optional().describe(`Lanes that should carry the work, such as {role:"agent",name:"codex"}. ${PACKET_ONLY}`),
  reviewers: z.array(laneSchema).optional().describe(`Lanes that should review the work. ${PACKET_ONLY}`),
  open_questions: textList.optional().describe(`Decisions the work still needs. ${PACKET_ONLY}`),
  owned_paths: textList.optional().describe(`Repo-relative paths this work may edit. ${PACKET_ONLY}`),
  excluded_paths: textList.optional().describe(`Repo-relative paths this work must leave alone. ${PACKET_ONLY}`),
  resources: z.array(z.object({
    kind: z.enum(RESOURCE_KINDS),
    role: z.enum(RESOURCE_ROLES),
    ref: textSchema,
    label: textSchema.optional(),
  })).optional().describe(`Files, tools, tests, outputs, or pull requests the work uses or produces. ${PACKET_ONLY}`),
  residual_risks: textList.optional().describe(`Known risks the work leaves behind. ${PACKET_ONLY}`),
});

type TodoUpdateParams = z.output<typeof todoUpdateSchema>;

/** The snake_case input field that sets each packet field. */
const PACKET_INPUTS: Record<TaskPacketField, keyof TodoUpdateParams> = {
  whyNow: 'why_now', acceptance: 'acceptance', dependencies: 'dependencies', milestoneId: 'milestone_id',
  owners: 'owners', reviewers: 'reviewers', openQuestions: 'open_questions', ownedPaths: 'owned_paths',
  excludedPaths: 'excluded_paths', resources: 'resources', residualRisks: 'residual_risks',
};

/**
 * Canonical form for a pull request reference, so receipts written by
 * different agents join on the same string: "#123" for this repository,
 * "owner/repo#123" for another. Other forges' references pass through.
 */
export function normalizePullRequestRef(value: string): string {
  const ref = value.trim();
  if (/^#?\d+$/.test(ref)) return `#${ref.replace(/^#/, '')}`;
  const url = /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i.exec(ref);
  if (url) return `${url[1]}/${url[2]}#${url[3]}`;
  if (/\s/.test(ref)) throw new TodoError(`Pull request reference "${value}" must not contain spaces.`);
  return ref;
}

/** True when a reference names a pull request: "#123", "owner/repo#123", or a pull or merge request URL on any host. */
export function isPullRequestRef(value: string): boolean {
  const ref = value.trim();
  return /^#?\d+$/.test(ref) || /^[\w.-]+\/[\w.-]+#\d+$/.test(ref)
    || /^https?:\/\/\S+\/(pull|pulls|merge_requests|pull-requests)\/\d+/i.test(ref);
}

/** Pull requests a TODO links, from its resources and receipts, in first-seen order. */
export function linkedPullRequests(todo: Pick<Task, 'resources' | 'receipts'>): string[] {
  const refs = [
    ...(todo.resources ?? []),
    ...(todo.receipts ?? []).flatMap(receipt => receipt.resources ?? []),
  ].filter(resource => resource.kind === 'pull_request').map(resource => resource.ref);
  return [...new Set(refs)];
}

/** How a receipt names a check: its label, or its 1-based number when it has none. */
export function checkRef(checks: readonly Check[] | undefined, value: string, todoId: string): string {
  const list = checks ?? [];
  if (!list.length) throw new TodoError(`TODO ${todoId} has no checks to validate; add one with --check first.`);
  const wanted = value.trim().replace(/^check\s+/i, '');
  const index = /^\d+$/.test(wanted) ? Number(wanted) - 1 : list.findIndex(item => item.label?.toLowerCase() === wanted.toLowerCase());
  const found = list[index];
  if (!found) {
    const names = list.map((item, position) => item.label ?? String(position + 1)).join(', ');
    throw new TodoError(`TODO ${todoId} has no check "${value}". Its checks: ${names}.`);
  }
  return found.label ?? String(index + 1);
}

/**
 * Receipts that name a check by number, written before checks had labels,
 * are rewritten to name the label of the check at that number, matched to
 * the new list by content. Numbers would otherwise drift when the list moves.
 */
export function pinNumberedReceipts(receipts: readonly ActionReceipt[], before: readonly Check[], after: readonly Check[]): ActionReceipt[] {
  const content = checkContent;
  return receipts.map(receipt => {
    if (receipt.check === undefined || !/^\d+$/.test(receipt.check)) return receipt;
    const old = before[Number(receipt.check) - 1];
    const now = old && after.find(item => content(item) === content(old));
    return now?.label ? { ...receipt, check: now.label } : receipt;
  });
}

/** A receipt's check reference as prose: a label as written, a number as "check 2". */
export function checkLabel(ref: string): string {
  return /^\d+$/.test(ref) ? `check ${ref}` : ref;
}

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
  const matches = exactProjects(canopy, ref);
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

export function createTodo(canopy: Canopy, archive: CanopyArchive, params: z.output<typeof todoCreateSchema>, author: Author, canopyPath?: string) {
  const owner = todoOwner(canopy, params);
  const sourceComment = params.source_comment && resolveCommentRef(canopy, archive, params.source_comment);
  const todo: Task = {
    id: issueTicket(canopyPath, canopy, archive), text: params.text, priority: params.priority,
    difficulty: params.difficulty, tags: params.tags, status: 'open',
    createdAt: new Date().toISOString(), createdBy: author, sourceComment,
  };
  const record = owner.record ?? (canopy.files[owner.file!] = {});
  (record.todos ??= []).push(todo);
  return { owner, todo };
}

function safePaths(values: string[], field: string): string[] {
  return values.map(value => {
    const problem = unsafeRepoPathReason(value);
    if (problem) throw new TodoError(`${field} "${value}" is an unsafe ${problem}; use a repo-relative path.`);
    return value.replace(/\\/g, '/');
  });
}

/**
 * The execution packet part of a project TODO update. An empty list or null
 * clears a field (its patch value is undefined), and every reference is
 * checked here so a write cannot leave work that doctor would reject.
 */
function packetPatch(projectId: string, project: Project, todo: Task, params: TodoUpdateParams): TodoUpdateFields {
  const patch: TodoUpdateFields = {};
  const list = <T>(values: T[]) => values.length ? values : undefined;
  if (params.why_now !== undefined) patch.whyNow = params.why_now ?? undefined;
  if (params.milestone_id !== undefined) {
    if (params.milestone_id !== null && !project.milestones?.some(milestone => milestone.id === params.milestone_id)) {
      throw new TodoError(`Milestone ${params.milestone_id} is not defined in project ${projectId}.`, 404);
    }
    patch.milestoneId = params.milestone_id ?? undefined;
  }
  if (params.acceptance !== undefined) patch.acceptance = list(params.acceptance);
  if (params.owners !== undefined) patch.owners = list(params.owners);
  if (params.reviewers !== undefined) patch.reviewers = list(params.reviewers);
  if (params.open_questions !== undefined) patch.openQuestions = list(params.open_questions);
  if (params.residual_risks !== undefined) patch.residualRisks = list(params.residual_risks);
  if (params.owned_paths !== undefined) patch.ownedPaths = list(safePaths(params.owned_paths, 'Owned path'));
  if (params.excluded_paths !== undefined) patch.excludedPaths = list(safePaths(params.excluded_paths, 'Excluded path'));
  if (params.resources !== undefined) {
    patch.resources = list(params.resources.map(({ kind, role, ref, label }): ResourceRef => {
      const stored = kind === 'pull_request' ? normalizePullRequestRef(ref)
        : ['file', 'component', 'documentation'].includes(kind) ? safePaths([ref], `${kind} resource`)[0] : ref;
      return label ? { kind, role, ref: stored, label } : { kind, role, ref: stored };
    }));
  }
  if (params.dependencies !== undefined) {
    const seen = new Set<string>();
    const dependencies = params.dependencies.map(({ type, task_id: ref, reason }) => {
      const matches = project.todos?.filter(task => namesTodo(task, ref)) ?? [];
      if (matches.length > 1) throw new TodoError('Ambiguous dependency ' + ref, 409);
      const task_id = matches[0]?.id ?? ref;
      if (task_id === todo.id) throw new TodoError(`TODO ${todo.id} cannot depend on itself.`);
      if (!project.todos?.some(task => task.id === task_id)) {
        throw new TodoError(`Task ${task_id} is not a TODO in project ${projectId}.`, 404);
      }
      const key = `${type}\u0000${task_id}`;
      if (seen.has(key)) throw new TodoError(`Dependency ${type} ${task_id} is listed twice.`);
      seen.add(key);
      return reason ? { type, taskId: task_id, reason } : { type, taskId: task_id };
    });
    const proposed = (project.todos ?? []).map(task => task === todo ? { ...task, dependencies } : task);
    const cycle = findProjectTaskDependencyCycles(proposed).find(ids => ids.includes(todo.id));
    if (cycle) {
      throw new TodoError(`These dependencies would make a blocking cycle: ${[...cycle, cycle[0]].join(' -> ')}.`, 409);
    }
    patch.dependencies = list(dependencies);
  }
  return patch;
}

/** Every live file or project holding a TODO with this ID. IDs are durable, so one place is the usual answer. */
export function locateTodo(canopy: Canopy, id: string): Array<{ file?: string; projectId?: string }> {
  const inFiles = Object.entries(canopy.files).flatMap(([file, card]) =>
    (card.todos ?? []).some(todo => namesTodo(todo, id)) ? [{ file }] : []);
  const inProjects = Object.entries(canopy.projects ?? {}).flatMap(([projectId, project]) =>
    (project.todos ?? []).some(todo => namesTodo(todo, id)) ? [{ projectId }] : []);
  return [...inFiles, ...inProjects];
}

const X_PREFIX = /^[A-Z][A-Z0-9]*-X[0-9A-F]{1,9}$/;

/**
 * The TODO IDs a typed reference names, exact first: the ID as typed, then
 * in capitals, then, for a short X form such as RT-XB01, every ID it starts.
 * IDs are not all one shape (hand-named IDs exist), so an exact match always
 * wins over a prefix. Shared by every command that reads a TODO by ID.
 */
export function todoIdCandidates(ids: Iterable<string>, ref: string): string[] {
  const known = new Set(ids);
  const typed = ref.trim();
  if (known.has(typed)) return [typed];
  const upper = typed.toUpperCase();
  if (known.has(upper)) return [upper];
  if (TRACKABLE_RECORD_ID.test(upper) || !X_PREFIX.test(upper)) return [];
  return [...known].filter(id => id.startsWith(upper)).sort();
}

/** "RT-XAB starts 2 TODO IDs (...); type more of the ID." */
export function ambiguousPrefixMessage(ref: string, candidates: string[]): string {
  const shown = candidates.slice(0, 5).join(', ');
  return `${ref} starts ${candidates.length} TODO IDs (${shown}${candidates.length > 5 ? ', ...' : ''}); type more of the ID.`;
}

/**
 * Expand a unique prefix of a TODO's X-form ID, such as RT-XB01, for
 * commands a person types (todo done, todos update, todos --id). A full ID
 * or any other text passes through unchanged. Nothing saves a prefix: callers
 * pass the expanded ID on, and records, receipts and merge output hold full IDs.
 */
export function expandTodoId(canopy: Canopy, ref: string): string {
  const ids = [
    ...Object.values(canopy.files).flatMap(card => card.todos ?? []),
    ...Object.values(canopy.projects ?? {}).flatMap(project => project.todos ?? []),
  ].flatMap(todoNames);
  const candidates = todoIdCandidates(ids, ref);
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) throw new TodoError(ambiguousPrefixMessage(ref, candidates), 409);
  if (X_PREFIX.test(ref.trim().toUpperCase())) throw new TodoError(`No TODO ID starts with ${ref}.`, 404);
  return ref;
}

function scopeFromId(canopy: Canopy, id: string): { file?: string; project?: string } {
  const places = locateTodo(canopy, id);
  if (places.length === 0) throw new TodoError(`TODO ${id} was not found.`, 404);
  if (places.length > 1) {
    const labels = places.map(place => place.file ?? `project ${place.projectId}`).join(', ');
    throw new TodoError(`TODO ${id} is in more than one place (${labels}); pass its file or project.`, 409);
  }
  return places[0].file !== undefined ? { file: places[0].file } : { project: places[0].projectId };
}

export function updateTodo(canopy: Canopy, params: TodoUpdateParams, author: Author) {
  const unscoped = params.file === undefined && params.project === undefined;
  const owner = todoOwner(canopy, unscoped ? scopeFromId(canopy, params.id) : params);
  const matches = (owner.record?.todos ?? []).filter(todo => namesTodo(todo, params.id));
  if (matches.length !== 1) {
    const problem = matches.length === 0 ? 'not found' : 'ambiguous';
    throw new TodoError(`TODO ${params.id} is ${problem} in ${owner.label}.`, matches.length ? 409 : 404);
  }
  const [todo]: Task[] = matches;
  if (params.expected_status !== undefined && todo.status !== params.expected_status) {
    throw new TodoError(`TODO ${todo.id} in ${owner.label} has status ${todo.status}; expected ${params.expected_status}.`, 409);
  }

  const packetInputs = Object.values(PACKET_INPUTS).filter(input => params[input] !== undefined);
  if (!owner.projectId && packetInputs.length) {
    throw new TodoError(`${packetInputs.join(', ')}: available for project TODOs only. File TODOs keep the lightweight fields.`);
  }
  const evidence = (['receipt', 'pr', 'validates'] as const).filter(input => params[input] !== undefined);

  const now = new Date().toISOString();
  const patch: TodoUpdateFields = {};
  if (params.decision) {
    const input = params.decision;
    const extra = Object.entries(params).some(([key, value]) => value !== undefined &&
      !['id', 'project', 'file', 'decision', 'expected_status'].includes(key));
    const exactOwner = params.project === owner.projectId ||
      (params.project !== undefined && (owner.record as Project).aliases?.includes(params.project));
    if (extra || unscoped || !exactOwner) {
      throw new TodoError('Import a decision alone with the exact file or project ID.');
    }
    if (input.todo_created_at !== todo.createdAt) throw new TodoError('Decision targets a different TODO version.', 409);
    const answer = {
      question: input.question, choice: input.choice, words: input.words,
      answeredBy: input.answered_by, answeredAt: input.answered_at,
    };
    const previous = todo.receipts ?? [];
    const sameEvent = previous.find(r => r.kind === 'decision' && r.decision?.question === answer.question &&
      r.decision.answeredBy === answer.answeredBy && Date.parse(r.decision.answeredAt) === Date.parse(answer.answeredAt));
    if (sameEvent) {
      if (sameEvent.decision?.choice !== answer.choice || sameEvent.decision.words !== answer.words) {
        throw new TodoError('Conflicting answer for this person, question and time. Review the original receipt.', 409);
      }
    } else {
      if (!todo.openQuestions?.includes(answer.question) &&
        !(todo.tags?.includes('decision') && todo.text === answer.question)) {
        throw new TodoError('Question must match a current open question or the text of a TODO tagged decision.', 409);
      }
      patch.receipts = [...previous, {
        id: createRecordId('AR'), kind: 'decision', outcome: 'recorded',
        summary: answer.choice, actor: author, recordedAt: now, decision: answer,
      }];
    }
  }
  if (params.text !== undefined) patch.text = params.text;
  if (params.priority !== undefined) patch.priority = params.priority;
  if (params.difficulty !== undefined) patch.difficulty = params.difficulty ?? undefined;
  if (params.tags !== undefined) patch.tags = params.tags;
  try {
    if (params.brief !== undefined) patch.brief = briefValue(params.brief);
    if (params.checks !== undefined) patch.checks = checksValue(params.checks, todo.checks);
  } catch (error) {
    if (error instanceof BriefError) throw new TodoError(error.message);
    throw error;
  }
  if (params.status !== undefined && params.status !== todo.status) {
    patch.status = params.status;
    patch.completedAt = params.status === 'done' ? now : undefined;
  }
  if (owner.projectId) Object.assign(patch, packetPatch(owner.projectId, owner.record as Project, todo, params));

  const prRef = params.pr === undefined ? undefined : normalizePullRequestRef(params.pr);
  // A check named by number gets its stored label now, so the receipt keeps
  // naming the same check if the list is reordered later.
  if (params.validates !== undefined && (patch.checks ?? todo.checks)?.some(item => !item.label)) {
    patch.checks = labelChecks(patch.checks ?? todo.checks!);
  }
  if (patch.checks && todo.receipts?.some(receipt => receipt.check !== undefined && /^\d+$/.test(receipt.check))) {
    const pinned = pinNumberedReceipts(todo.receipts, todo.checks ?? [], patch.checks);
    if (!isDeepStrictEqual(pinned, todo.receipts)) patch.receipts = pinned;
  }
  const check = params.validates === undefined ? undefined : checkRef(patch.checks ?? todo.checks, params.validates, todo.id);
  const summary = params.receipt
    ?? (check !== undefined ? `${prRef ?? 'Evidence'} validates ${checkLabel(check)}` : prRef && `Linked pull request ${prRef}`);
  if (summary !== undefined) {
    const receipts = patch.receipts ?? todo.receipts ?? [];
    const linksPr = (receipt: ActionReceipt) =>
      !prRef || (receipt.resources ?? []).some(resource => resource.kind === 'pull_request' && resource.ref === prRef);
    // Repeating a write records nothing new: the same summary from the same
    // actor, a bare --pr for a PR the TODO already links, or the same PR
    // again as evidence for the same check.
    const duplicate = params.receipt === undefined
      ? check === undefined
        ? linkedPullRequests(todo).includes(prRef!)
        : receipts.some(receipt => receipt.check === check && linksPr(receipt))
      : receipts.some(receipt => receipt.summary === params.receipt && isDeepStrictEqual(receipt.actor, author)
        && linksPr(receipt) && receipt.check === check);
    if (!duplicate) {
      const receipt: ActionReceipt = {
        id: createRecordId('AR'),
        kind: check === undefined ? 'change' : 'validation',
        outcome: check === undefined ? 'recorded' : 'passed',
        summary, actor: author, recordedAt: now,
      };
      if (prRef) receipt.resources = [{ kind: 'pull_request', role: check === undefined ? 'implements' : 'validates', ref: prRef }];
      if (check !== undefined) receipt.check = check;
      patch.receipts = [...receipts, receipt];
    }
  }
  if (!params.decision && !packetInputs.length && !evidence.length
    && [params.text, params.priority, params.difficulty, params.tags, params.status, params.brief, params.checks]
      .every(value => value === undefined)) {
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
    entry.kind === 'todo' && (!scope.id || namesTodo(entry.item, scope.id))
    && (!scope.file || entry.filePath === scope.file) && (!scope.project || entry.projectId === scope.project)
  ).sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
}

export function archiveTodo(canopy: Canopy, archive: CanopyArchive, params: z.output<typeof todoRestoreSchema>): ArchivedTodo {
  const owner = todoOwner(canopy, params);
  const todos = owner.record?.todos ?? [];
  const matches = todos.filter(todo => namesTodo(todo, params.id));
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
  if (records.some(record => record.todos?.some(todo => todoNames(archived.item).some(id => namesTodo(todo, id))))) {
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
