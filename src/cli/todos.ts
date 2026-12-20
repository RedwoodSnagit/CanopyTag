#!/usr/bin/env node
/**
 * canopytag todos — flat view of all TODOs across the repo
 *
 * Usage:
 *   canopytag todos                           # all open TODOs, sorted by priority
 *   canopytag todos --tag release-blocker     # scoped to tag
 *   canopytag todos --feature core            # scoped to feature
 *   canopytag todos --priority 2              # P1 and P2 only
 *   canopytag todos --all                     # include inactive TODOs
 *   canopytag todos --repo /path/to/repo      # specify repo root
 *   canopytag todos add --help                # create one TODO on a file or project
 *   canopytag todos update <id> --help       # update one existing TODO
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { namesTodo, todoNames } from '../shared/todo-ids.js';
import { parseMetadataJson } from '../backend/lib/metadata-json.js';
import { readCanopy, readRepoArchive, withCanopyMetadataLock } from '../backend/lib/canopy.js';
import {
  ambiguousPrefixMessage, expandTodoId, isPullRequestRef, todoIdCandidates, linkedPullRequests, locateTodo, normalizePullRequestRef, todoCreateSchema, todoRecords, todoUpdateSchema,
} from '../backend/lib/todos.js';
import { planPullRequestActions, PR_EXPORT_HELP, type PullRequestAction, type PullRequestText } from '../backend/lib/pr-links.js';
import type { Briefed, Canopy, CanopyArchive, Check, FileCanopy, Priority } from '../shared/types.js';
import { checksFromFlags } from '../backend/lib/briefs.js';
import { briefedLines, briefedMarker } from '../shared/briefs.js';
import {
  BRIEF_MAX_WORDS, isInactiveTodoStatus, RESOURCE_KINDS, RESOURCE_ROLES, TASK_DEPENDENCY_TYPES, TODO_STATUSES,
} from '../shared/types.js';
import {
  resolveCanopyPath, resolveRepoRoot, truncate,
  CORE_OPTIONS, FILTER_OPTIONS, LIST_OPTIONS,
  parseBaseFilters, filterFiles, needsGitDates, fetchGitDates,
  type FileFilters,
} from './shared.js';
import { findProject, parseOwner } from './projects.js';

export interface TodoRow {
  id: string;
  priority: Priority;
  difficulty: string;    // "D2" or "-"
  text: string;
  status: string;
  tags: string;          // comma-joined
  file: string;          // backward-compatible subject label
  scope: string;         // file path or project ID
  scopeKind: 'file' | 'project';
  feature: string;       // feature ID or "-"
  createdBy: string;     // "human" or "agent:claude"
  brief?: string;
  checks?: Check[];
}

const briefedFields = (todo: Briefed): Briefed => ({
  ...(todo.brief ? { brief: todo.brief } : {}),
  ...(todo.checks?.length ? { checks: todo.checks } : {}),
});

export interface TodoFilters {
  tag?: string;           // kept here — todos has unique OR logic (todo-tag OR file-tag)
  maxPriority?: number;
  all?: boolean;
  project?: string;
  feature?: string;
  includeProjects?: boolean;
}

export function collectTodos(canopy: Canopy, filters: TodoFilters = {}, fileEntries?: [string, FileCanopy][]): TodoRow[] {
  const rows: TodoRow[] = [];
  const entries = fileEntries ?? Object.entries(canopy.files);

  for (const [filePath, fc] of entries) {
    if (!fc.todos?.length) continue;

    // No feature filter here — handled by filterFiles upstream

    for (const todo of fc.todos) {
      if (!filters.all && isInactiveTodoStatus(todo.status)) continue;
      if (filters.maxPriority && todo.priority > filters.maxPriority) continue;

      // Tag filter: match TODO tags OR file tags (unique OR logic for todos command)
      if (filters.tag) {
        const tagLower = filters.tag.toLowerCase();
        const todoTags = (todo.tags ?? []).map(t => t.toLowerCase());
        const fileTags = (fc.tags ?? []).map(t => t.toLowerCase());
        if (!todoTags.includes(tagLower) && !fileTags.includes(tagLower)) continue;
      }

      // Format createdBy
      let createdBy = 'human';
      if (typeof todo.createdBy === 'string') {
        createdBy = todo.createdBy;
      } else if (todo.createdBy?.name) {
        createdBy = `${todo.createdBy.role}:${todo.createdBy.name}`;
      } else {
        createdBy = todo.createdBy?.role ?? 'unknown';
      }

      rows.push({
        id: todo.id,
        priority: todo.priority,
        difficulty: todo.difficulty ? `D${todo.difficulty}` : '-',
        text: todo.text,
        status: todo.status,
        tags: (todo.tags ?? []).join(', ') || '-',
        file: filePath,
        scope: filePath,
        scopeKind: 'file',
        feature: fc.featureId ?? '-',
        createdBy,
        ...briefedFields(todo),
      });
    }
  }

  if (filters.includeProjects !== false) {
    for (const [projectKey, project] of Object.entries(canopy.projects ?? {})) {
      if (filters.project && projectKey !== filters.project && project.id !== filters.project) continue;
      if (filters.feature && !(project.featureIds ?? []).includes(filters.feature)) continue;
      for (const todo of project.todos ?? []) {
        if (!filters.all && isInactiveTodoStatus(todo.status)) continue;
        if (filters.maxPriority && todo.priority > filters.maxPriority) continue;
        if (filters.tag && !(todo.tags ?? []).some(tag => tag.toLowerCase() === filters.tag!.toLowerCase())) continue;

        let createdBy = 'human';
        if (typeof todo.createdBy === 'string') createdBy = todo.createdBy;
        else if (todo.createdBy?.name) createdBy = `${todo.createdBy.role}:${todo.createdBy.name}`;
        else createdBy = todo.createdBy?.role ?? 'unknown';

        rows.push({
          id: todo.id,
          priority: todo.priority,
          difficulty: todo.difficulty ? `D${todo.difficulty}` : '-',
          text: todo.text,
          status: todo.status,
          tags: (todo.tags ?? []).join(', ') || '-',
          file: project.id,
          scope: project.id,
          scopeKind: 'project',
          feature: project.featureIds?.length
            ? `${project.featureIds.slice(0, 2).join(', ')}${project.featureIds.length > 2 ? ` +${project.featureIds.length - 2}` : ''}`
            : '-',
          createdBy,
          ...briefedFields(todo),
        });
      }
    }
  }

  // Sort: priority ascending (P1 first), then by ID for stability
  rows.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.id.localeCompare(b.id, undefined, { numeric: true });
  });

  return rows;
}

export function buildTodos(
  canopy: Canopy,
  filters: FileFilters,
  opts: { priority?: number; limit?: number; all?: boolean; repoRoot?: string; project?: string; file?: string; format?: string } = {},
): string {
  const lines: string[] = [];
  const projectId = opts.project ? findProject(canopy, opts.project)[1].id : undefined;

  // Tag has special OR logic in todos: match todo-tag OR file-tag
  const tag = filters.tag;
  const fileFilters = { ...filters };
  delete fileFilters.tag;

  const allEntries = Object.entries(canopy.files);
  const gitDates = needsGitDates(fileFilters)
    ? fetchGitDates(opts.repoRoot ?? process.cwd(), allEntries.map(([p]) => p))
    : undefined;
  const fileEntries = filterFiles(allEntries, fileFilters, gitDates);

  const rows = collectTodos(canopy, {
    tag,
    maxPriority: opts.priority,
    all: opts.all,
    feature: filters.feature,
    includeProjects: !(
      filters.kind || filters.unreviewed || filters.surprising || filters.taggedAfter ||
      filters.taggedBefore || filters.gitAfter || filters.gitBefore
    ),
    project: projectId,
  }, fileEntries);

  const scopedRows = rows.filter(row =>
    (!projectId || row.scopeKind === 'project') && (!opts.file || (row.scopeKind === 'file' && row.scope === opts.file)));
  if (opts.format === 'json') {
    const entries = scopedRows.slice(0, opts.limit ?? 20);
    return JSON.stringify({ entries, total: scopedRows.length, omitted: scopedRows.length - entries.length }, null, 2);
  }

  if (scopedRows.length === 0) {
    return 'No TODOs match.';
  }

  const limit = opts.limit ?? 20;
  const shown = scopedRows.slice(0, limit);
  const remaining = scopedRows.length - shown.length;

  // Render table
  const fileCol = Math.max(5, ...shown.map(r => r.scope.length));
  const maxFileCol = 40;
  const fileWidth = Math.min(fileCol, maxFileCol);
  const featureWidth = Math.min(24, Math.max(10, ...shown.map(row => row.feature.length)));
  const idWidth = Math.max(7, ...shown.map(row => row.id.length));

  lines.push(
    `${'ID'.padEnd(idWidth)}  ${'P'.padEnd(2)}  ${'D'.padEnd(2)}  ${'STATUS'.padEnd(11)}  ${'SCOPE'.padEnd(fileWidth)}  ${'KIND'.padEnd(7)}  ${'FEATURE'.padEnd(featureWidth)}  TEXT`
  );
  lines.push('-'.repeat(idWidth + 2 + 2 + 2 + 2 + 2 + 11 + 2 + fileWidth + 2 + 7 + 2 + featureWidth + 2 + 4));

  for (const r of shown) {
    const fileTrunc = truncate(r.scope, fileWidth);
    lines.push(
      `${r.id.padEnd(idWidth)}  P${r.priority}  ${r.difficulty.padEnd(2)}  ${r.status.padEnd(11)}  ${fileTrunc.padEnd(fileWidth)}  ${r.scopeKind.padEnd(7)}  ${truncate(r.feature, featureWidth).padEnd(featureWidth)}  ${truncate(r.text, 60)}${briefedMarker(r)}`
    );
  }

  if (remaining > 0) {
    lines.push(`\n... ${remaining} more. Use --limit ${scopedRows.length} to see all.`);
  }

  // Summary
  const p1Count = scopedRows.filter(r => r.priority === 1).length;
  const p2Count = scopedRows.filter(r => r.priority === 2).length;
  const parts: string[] = [`${scopedRows.length} Canopy TODOs`];
  if (p1Count > 0) parts.push(`${p1Count} P1`);
  if (p2Count > 0) parts.push(`${p2Count} P2`);
  lines.push(`\n${parts.join(', ')}`);

  return lines.join('\n');
}

/** A unique prefix of an X-form ID names that ID; anything else is looked up as typed. */

export function buildTodoHistory(
  canopy: Canopy,
  archive: CanopyArchive,
  opts: { id?: string; archive?: boolean; file?: string; project?: string; sourceFile?: string; sourceComment?: string; limit?: number; format?: string },
): string {
  const project = opts.project
    ? Object.keys(canopy.projects ?? {}).find(key => key === opts.project || canopy.projects![key].id === opts.project) ?? opts.project
    : undefined;
  const records = todoRecords(canopy, archive, opts.archive);
  const candidates = opts.id === undefined ? [] : todoIdCandidates(records.flatMap(row => todoNames(row.item)), opts.id);
  const wanted = opts.id === undefined ? undefined : candidates.length ? candidates : [opts.id];
  const rows = records.filter(row =>
    (!wanted || wanted.some(id => namesTodo(row.item, id))) && (!opts.file || row.filePath === opts.file)
    && (!project || row.projectId === project)
    && (!opts.sourceFile || row.item.sourceComment?.file === opts.sourceFile)
    && (!opts.sourceComment || row.item.sourceComment?.commentId === opts.sourceComment));
  // Exact lookup must disclose all candidates before callers select a scope.
  const entries = opts.id ? rows : rows.slice(0, opts.limit ?? 20);
  const omitted = rows.length - entries.length;
  if (opts.format === 'json') return JSON.stringify({ entries, total: rows.length, omitted }, null, 2);
  if (!rows.length) return 'No TODOs match.';
  const lines = entries.map(({ item, filePath, projectId, archivedAt }) => {
    const source = item.sourceComment ? `\n  Source comment ${item.sourceComment.file}#${item.sourceComment.commentId}` : '';
    const prs = linkedPullRequests(item);
    const linked = prs.length ? `\n  Pull requests: ${prs.join(', ')}` : '';
    const features = filePath ? [canopy.files[filePath]?.featureId].filter(Boolean)
      : canopy.projects?.[projectId!]?.featureIds ?? [];
    const label = features.length ? ' · ' + features.join(', ') : '';
    const history = archivedAt ? ` [archived ${archivedAt}]` : '';
    const briefed = briefedLines(item, '  ').map(line => `\n${line}`).join('');
    const decisions = (item.receipts ?? []).flatMap(r => r.decision ? [
      `\n  Decision ${r.id} · ${r.decision.answeredBy} · ${r.decision.answeredAt}\n  ${r.decision.question}\n  Choice: ${r.decision.choice}\n  Original: ${r.decision.words}`,
    ] : []).join('');
    return `${item.id}${label}  P${item.priority}  ${item.status}  ${filePath ? `file ${filePath}` : `project ${projectId}`}${history}\n  ${item.text}${briefed}${source}${linked}${decisions}`;
  });
  if (candidates.length > 1) lines.push(`\n${ambiguousPrefixMessage(opts.id!, candidates)}`);
  else if (opts.id && rows.length > 1) lines.push(`\n${rows.length} matches for ${opts.id}. Use the owning scope to disambiguate.`);
  if (omitted) lines.push(`\n${omitted} more TODOs. Use --limit ${rows.length} to see all.`);
  return lines.join('\n');
}

function run() {
  const { values } = parseArgs({
    options: {
      ...CORE_OPTIONS, ...FILTER_OPTIONS, ...LIST_OPTIONS,
      priority: { type: 'string', short: 'p' },
      project: { type: 'string' },
      file: { type: 'string' },
      id: { type: 'string' },
      archive: { type: 'boolean' },
      format: { type: 'string' },
      'source-file': { type: 'string' },
      'source-comment': { type: 'string' },
    },
    strict: false,
  });

  if (values.help) {
    console.log(`canopytag todos — flat view of Canopy-native file and project TODOs

Create one TODO: canopytag todos add --help
Preview or apply ticket numbers: canopytag todos number --help
Update one TODO: canopytag todos update <id> --help
Import human answers: canopytag todos decide --help
Reopen one TODO: canopytag todos restore <id> --help
Close one TODO:  canopytag todo done <id> --receipt <pr|summary>
Apply PR text:   canopytag todos from-pr --pr-json pr.json   (Closes: closes, Tracks: links)

Options:
  -r, --repo <path>       Repo root (default: cwd)
  -f, --feature <name>    Filter by feature ID
      --project <id>      Only TODOs owned by one project
      --file <path>       Only TODOs owned by this exact file
      --id <id>           Look up an exact ID across live work and history
      --archive           List archived TODOs
      --source-file <path>   Find live and archived TODOs linked to comments on this file
      --source-comment <id>  Narrow linked TODOs to one comment ID
      --format <format>   text or json
  -t, --tag <name>        Filter by TODO or file tag
  -k, --kind <type>       Filter by file kind: doc, code, test, config, asset, data
      --unreviewed        Only files with unreviewed scores
      --surprising        Only files tagged 'surprising' or with finding comments
      --tagged-after <date>     Annotation reviewed on or after ISO date
      --tagged-before <date>    Annotation reviewed on or before ISO date
      --git-after <date>        Source file git-modified on or after ISO date
      --git-before <date>       Source file git-modified on or before ISO date
  -p, --priority <1-5>    Show up to this priority (e.g. 2 = P1+P2)
  -n, --limit <count>     Max results (default: 20)
  -a, --all               Include done, deferred, and dismissed TODOs
  -h, --help              Show this help`);
    return;
  }

  const repoRoot = resolveRepoRoot(values.repo as string | undefined);
  const canopyPath = resolveCanopyPath(values.repo as string | undefined);
  const opts = {
    id: values.id as string | undefined,
    archive: values.archive as boolean | undefined,
    file: values.file as string | undefined,
    project: values.project as string | undefined,
    sourceFile: values['source-file'] as string | undefined,
    sourceComment: values['source-comment'] as string | undefined,
    limit: parseInt(values.limit as string, 10) || undefined,
    format: values.format as string | undefined,
  };
  if (opts.format && !['text', 'json'].includes(opts.format)) throw new Error('Format must be text or json.');
  if (opts.limit !== undefined && opts.limit < 1) throw new Error('Limit must be a positive integer.');
  if (opts.id || opts.archive || opts.sourceFile || opts.sourceComment) {
    const history = () => buildTodoHistory(readCanopy(canopyPath), readRepoArchive(canopyPath), opts);
    console.log(withCanopyMetadataLock(canopyPath, history));
    return;
  }
  const canopy = readCanopy(canopyPath);

  const maxPriority = parseInt(values.priority as string, 10) || undefined;
  if (maxPriority !== undefined && (maxPriority < 1 || maxPriority > 5)) {
    console.error('Invalid priority: must be 1-5');
    process.exit(1);
  }

  let filters: FileFilters;
  try {
    filters = parseBaseFilters(values);
  } catch (e: any) {
    console.error(e.message);
    process.exit(1);
  }

  try {
    console.log(buildTodos(canopy, filters, {
      ...opts,
      priority: maxPriority,
      limit: parseInt(values.limit as string, 10) || undefined,
      all: values.all as boolean | undefined,
      repoRoot,
      project: values.project as string | undefined,
    }));
  } catch (error: any) {
    console.error(error.message);
    process.exit(1);
  }
}

/** `--clear` names, mapped to the update_todo field each one empties. */
const CLEAR_FIELDS = {
  'why-now': 'why_now', milestone: 'milestone_id', owners: 'owners', reviewers: 'reviewers',
  acceptance: 'acceptance', dependencies: 'dependencies', questions: 'open_questions',
  'owned-paths': 'owned_paths', 'excluded-paths': 'excluded_paths', resources: 'resources',
  risks: 'residual_risks', tags: 'tags', brief: 'brief', checks: 'checks',
} as const;

/** Sets each named field to its cleared value: null for text fields, [] for lists. */
export function applyClears<T extends Record<string, unknown>>(input: T, names: string[]): T {
  const result: Record<string, unknown> = { ...input };
  for (const name of names) {
    if (!Object.hasOwn(CLEAR_FIELDS, name)) {
      throw new Error(`Cannot clear "${name}". Clear one of: ${Object.keys(CLEAR_FIELDS).join(', ')}.`);
    }
    const field = CLEAR_FIELDS[name as keyof typeof CLEAR_FIELDS];
    if (input[field] !== undefined) throw new Error(`--clear ${name} conflicts with the flag that sets it.`);
    result[field] = field === 'why_now' || field === 'milestone_id' || field === 'brief' ? null : [];
  }
  return result as T;
}

/** Parses `type:task-id[:reason]` into a dependency edge. */
export function parseDependency(value: string) {
  const [type, taskId, ...reason] = value.split(':');
  if (!(TASK_DEPENDENCY_TYPES as readonly string[]).includes(type) || !taskId?.trim()) {
    throw new Error(`Dependency must be type:task-id[:reason] with type ${TASK_DEPENDENCY_TYPES.join(', ')}, not "${value}".`);
  }
  const why = reason.join(':').trim();
  return { type, task_id: taskId.trim(), ...(why ? { reason: why } : {}) };
}

/** Parses `kind:role:ref`; the ref keeps any further colons, as in a URL. */
export function parseResource(value: string) {
  const [kind, role, ...rest] = value.split(':');
  const ref = rest.join(':').trim();
  if (!(RESOURCE_KINDS as readonly string[]).includes(kind) || !(RESOURCE_ROLES as readonly string[]).includes(role) || !ref) {
    throw new Error(`Resource must be kind:role:ref, with kind ${RESOURCE_KINDS.join(', ')} and role ${RESOURCE_ROLES.join(', ')}, not "${value}".`);
  }
  return { kind, role, ref };
}

async function runUpdate(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...CORE_OPTIONS,
      file: { type: 'string' },
      project: { type: 'string' },
      status: { type: 'string' },
      'expected-status': { type: 'string' },
      receipt: { type: 'string' },
      pr: { type: 'string' },
      text: { type: 'string' },
      priority: { type: 'string' },
      difficulty: { type: 'string' },
      tag: { type: 'string', multiple: true },
      'clear-tags': { type: 'boolean' },
      brief: { type: 'string' },
      check: { type: 'string', multiple: true },
      'checks-json': { type: 'string' },
      validates: { type: 'string' },
      'why-now': { type: 'string' },
      milestone: { type: 'string' },
      owner: { type: 'string', multiple: true },
      reviewer: { type: 'string', multiple: true },
      acceptance: { type: 'string', multiple: true },
      dependency: { type: 'string', multiple: true },
      question: { type: 'string', multiple: true },
      'owned-path': { type: 'string', multiple: true },
      'excluded-path': { type: 'string', multiple: true },
      resource: { type: 'string', multiple: true },
      risk: { type: 'string', multiple: true },
      clear: { type: 'string', multiple: true },
      'agent-name': { type: 'string' },
      'agent-session': { type: 'string' },
    },
  });
  if (values.help) {
    console.log(`Usage: canopytag todos update <id> [--file <path> | --project <id-or-name>] [options]

The TODO's file or project is found from its ID; pass one when the ID is in more than one place.

  --status <status>           ${TODO_STATUSES.join(', ')}
  --expected-status <status>  Require this current status
  --text <text>               Replace the description
  --priority <1-5>            Set priority
  --difficulty <1-5|none>     Set or clear difficulty
  --tag <tag>                 Replace TODO tags (repeat for each tag)
  --clear-tags                Clear TODO tags
  --brief <text>              Routing brief, mostly links (about ${BRIEF_MAX_WORDS} words; longer warns)
  --check <spec>              How the work is verified (repeat): [label:]objective|run|pass[|scope]
                              or subjective|principles|audit|judge (judge is a role)
  --checks-json <json>        Replace checks with a JSON array (when a command contains "|")
  --receipt <summary>         Append an evidence receipt
  --pr <ref>                  Link a pull request (#123, owner/repo#123, or its URL) with a receipt;
                              add --receipt to word its summary
  --validates <check>         Record the receipt as evidence that one check held: the check's
                              label or number. Combine with --pr and --receipt

Project TODOs only:
  --why-now <text>            Why this work matters now
  --milestone <id>            A milestone in the same project
  --owner <lane>              Who should carry it: human, agent, or role:name (repeat)
  --reviewer <lane>           Who should review it (repeat)
  --acceptance <text>         Legacy criterion (repeat). Use --check for new work.
  --dependency <edge>         type:task-id[:reason]; type is ${TASK_DEPENDENCY_TYPES.join(', ')} (repeat)
  --question <text>           A decision the work still needs (repeat)
  --owned-path <path>         A path this work may edit (repeat)
  --excluded-path <path>      A path this work must leave alone (repeat)
  --resource <ref>            kind:role:ref, such as test:validates:src/a.test.ts (repeat)
  --risk <text>               A risk the work leaves behind (repeat)
  --clear <field>             Clear a field: ${Object.keys(CLEAR_FIELDS).join(', ')} (repeat)

Each list flag replaces the whole list, so pass every item to keep.

  --agent-name <name>         Model identity (or CANOPYTAG_AGENT_NAME)
  --agent-session <id>        Optional session identifier
  --repo, -r <path>           Target repo (or REPO_ROOT)`);
    return;
  }

  if (positionals.length !== 1) throw new Error('Provide one TODO ID. See canopytag todos update --help.');
  if (values.tag && values['clear-tags']) throw new Error('Use --tag or --clear-tags.');
  const agentName = values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME;
  if (!agentName?.trim()) throw new Error('Provide --agent-name or set CANOPYTAG_AGENT_NAME.');

  const { handleUpdateTodo } = await import('../mcp/tools/writes.js');
  const input = {
    id: expandTodoId(readCanopy(resolveCanopyPath(values.repo)), positionals[0]),
    file: values.file,
    project: values.project,
    status: values.status,
    expected_status: values['expected-status'],
    text: values.text,
    priority: values.priority === undefined ? undefined : Number(values.priority),
    difficulty: values.difficulty === 'none' ? null
      : values.difficulty === undefined ? undefined : Number(values.difficulty),
    tags: values.tag,
    brief: values.brief,
    checks: checksFromFlags(values.check, values['checks-json']),
    receipt: values.receipt,
    pr: values.pr,
    validates: values.validates,
    why_now: values['why-now'],
    milestone_id: values.milestone,
    owners: values.owner?.map(parseOwner),
    reviewers: values.reviewer?.map(parseOwner),
    acceptance: values.acceptance,
    dependencies: values.dependency?.map(parseDependency),
    open_questions: values.question,
    owned_paths: values['owned-path'],
    excluded_paths: values['excluded-path'],
    resources: values.resource?.map(parseResource),
    residual_risks: values.risk,
  };
  const clears = [...(values.clear ?? []), ...(values['clear-tags'] ? ['tags'] : [])];
  const params = todoUpdateSchema.parse(applyClears(input, clears));
  console.log(handleUpdateTodo(resolveCanopyPath(values.repo), {
    ...params,
    agent_name: agentName,
    agent_session: values['agent-session'],
  }));
}

async function runAdd(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...CORE_OPTIONS,
      file: { type: 'string' },
      project: { type: 'string' },
      text: { type: 'string' },
      priority: { type: 'string' },
      difficulty: { type: 'string' },
      tag: { type: 'string', multiple: true },
      'source-file': { type: 'string' },
      'source-comment': { type: 'string' },
      'agent-name': { type: 'string' },
      'agent-session': { type: 'string' },
    },
  });
  if (values.help) {
    console.log(`Usage: canopytag todos add (--file <path> | --project <id-or-name>) --text <text> [options]

  --text <text>               What needs doing, and why (required)
  --priority <1-5>            1 is highest (default 3)
  --difficulty <1-5>          Optional difficulty
  --tag <tag>                 TODO tag (repeat for each tag)
  --source-file <path>        File holding the comment that prompted this TODO
  --source-comment <id>       That comment's ID (use with --source-file)
  --agent-name <name>         Model identity (or CANOPYTAG_AGENT_NAME)
  --agent-session <id>        Optional session identifier
  --repo, -r <path>           Target repo (or REPO_ROOT)

Log work for later or for someone else. Prints the new TODO ID.`);
    return;
  }

  if (positionals.length) throw new Error('todos add takes no positional arguments. Pass the description with --text.');
  if (Boolean(values['source-file']) !== Boolean(values['source-comment'])) {
    throw new Error('Use --source-file and --source-comment together.');
  }
  const agentName = values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME;
  if (!agentName?.trim()) throw new Error('Provide --agent-name or set CANOPYTAG_AGENT_NAME.');

  const params = todoCreateSchema.parse({
    file: values.file,
    project: values.project,
    text: values.text,
    priority: values.priority === undefined ? 3 : Number(values.priority),
    difficulty: values.difficulty === undefined ? undefined : Number(values.difficulty),
    tags: values.tag,
    source_comment: values['source-file']
      ? { file: values['source-file'], id: values['source-comment'] }
      : undefined,
  });
  const { handleAddTodo } = await import('../mcp/tools/writes.js');
  const canopyPath = resolveCanopyPath(values.repo);
  // Same lock and attribution as the MCP tool, so CLI and MCP writes interleave safely.
  console.log(withCanopyMetadataLock(canopyPath, () => handleAddTodo(canopyPath, {
    ...params,
    agent_name: agentName,
    agent_session: values['agent-session'],
  })));
}

/**
 * The update that closes a TODO with one piece of evidence: a pull request
 * ("#12", "owner/repo#12", or a pull or merge request URL) becomes a linked
 * receipt; anything else is the receipt's summary. There is no commit
 * receipt: CanopyTag does not track the Git tree, and a pull request is the
 * reference that survives a squash or rebase.
 */
export function doneUpdate(ref: string, summary?: string): { status: 'done'; pr?: string; receipt?: string } {
  const value = ref.trim();
  if (!value) throw new Error('--receipt needs a pull request or a short summary.');
  if (isPullRequestRef(value)) return { status: 'done', pr: value, ...(summary ? { receipt: summary } : {}) };
  if (summary) throw new Error('--summary words a pull request receipt; pass free text as --receipt alone.');
  return { status: 'done', receipt: value };
}

async function runDone(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...CORE_OPTIONS,
      file: { type: 'string' },
      project: { type: 'string' },
      receipt: { type: 'string' },
      summary: { type: 'string' },
      'agent-name': { type: 'string' },
      'agent-session': { type: 'string' },
    },
  });
  if (values.help) {
    console.log(`Usage: canopytag todo done <id> --receipt <ref> [--summary <text>] [options]

Marks a TODO done and records what finished it.

  --receipt <ref>             A pull request (#12, owner/repo#12, or its URL) or a short
                              summary of the evidence. Required for project TODOs;
                              optional for file TODOs.
  --summary <text>            Word the receipt for a pull request
  --file <path> | --project <id>   The TODO's owner, when its ID is in more than one place
  --agent-name <name>         Model identity (or CANOPYTAG_AGENT_NAME)
  --agent-session <id>        Optional session identifier
  --repo, -r <path>           Target repo (or REPO_ROOT)

To close TODOs from a merged pull request's Closes: lines, use canopytag todos from-pr.`);
    return;
  }
  if (positionals.length !== 1) throw new Error('Provide one TODO ID. See canopytag todo done --help.');
  const agentName = values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME;
  if (!agentName?.trim()) throw new Error('Provide --agent-name or set CANOPYTAG_AGENT_NAME.');
  const canopyPath = resolveCanopyPath(values.repo);
  const canopy = readCanopy(canopyPath);
  const id = expandTodoId(canopy, positionals[0]);
  const places = values.file || values.project ? [{ file: values.file, projectId: values.project }] : locateTodo(canopy, id);
  const isFileTodo = places.length === 1 && places[0].file !== undefined;
  if (!isFileTodo && values.receipt === undefined && places.length === 1) {
    throw new Error(`${id} is a project TODO; pass --receipt with the pull request or evidence that finished it.`);
  }
  const update = values.receipt === undefined ? { status: 'done' as const } : doneUpdate(values.receipt, values.summary);
  const { handleUpdateTodo } = await import('../mcp/tools/writes.js');
  console.log(handleUpdateTodo(canopyPath, {
    id, file: values.file, project: values.project, ...update,
    agent_name: agentName, agent_session: values['agent-session'],
  }));
}

/** Pull request records from `gh pr view/list --json number,url,body,state,mergedAt`, or a compatible export from any host. */
export function pullRequestTexts(json: string, source: string): PullRequestText[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new Error(`Pull request JSON ${source} is not JSON: ${(error as Error).message}`);
  }
  const records = Array.isArray(parsed) ? parsed : [parsed];
  return records.map((record, index) => {
    if (typeof record !== 'object' || record === null) throw new Error(`Pull request ${index + 1} in ${source} must be an object.`);
    const { number, ref, body, state, mergedAt, merged } = record as Record<string, unknown>;
    const prRef = typeof ref === 'string' && ref.trim() ? ref.trim() : Number.isInteger(number) ? `#${number}` : undefined;
    if (!prRef) throw new Error(`Pull request ${index + 1} in ${source} needs a numeric "number" or a "ref".`);
    const isMerged = merged === true || Boolean(mergedAt) || String(state ?? '').toUpperCase() === 'MERGED';
    return {
      ref: prRef,
      body: typeof body === 'string' ? body : '',
      merged: isMerged,
      ...(typeof mergedAt === 'string' && mergedAt ? { mergedAt } : {}),
      ...(!isMerged && String(state ?? '').toUpperCase() === 'CLOSED' ? { closed: true } : {}),
    };
  });
}

const readInput = (file: string) => file === '-' ? fs.readFileSync(0, 'utf-8') : fs.readFileSync(path.resolve(file), 'utf-8');

async function runFromPr(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...CORE_OPTIONS,
      'pr-json': { type: 'string' },
      body: { type: 'string' },
      pr: { type: 'string' },
      merged: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      'agent-name': { type: 'string' },
      'agent-session': { type: 'string' },
    },
  });
  if (values.help) {
    console.log(`Usage: canopytag todos from-pr (--pr-json <file|-> | --body <file|-> --pr <ref> [--merged]) [options]

Audits and repairs TODOs from pull request descriptions. Normally the pull
request that does the work closes its own TODO on its branch (todo done <id>
--receipt "#N"), so this finds the ones that did not. "Closes: RT-012" means
the pull request finishes RT-012: once it has merged, an RT-012 still open is
closed with the pull request as its receipt. IDs must be full IDs: a prefix
is reported as not a full ID, never matched. "Tracks: RT-012 · PRJ-002" means the pull
request works on RT-012 and leaves its status alone: an open RT-012 gets the
pull request as a receipt. A done TODO is never written to; it is reported so
you can reopen it or open a follow-up. Project IDs on the line guard it: a
project TODO cited only under other projects is reported as wrong-project and
not written, since a numbered ID may have been reused on another branch. IDs
in prose or small letters are reported as unparsed, never linked. The text is
the input, so any Git host works. Run --dry-run first.

Export every open pull request, however old, plus those merged in your window;
gh lists only 30 unless given --limit:
${PR_EXPORT_HELP.split('\n').map(line => `  ${line}`).join('\n')}

  --pr-json <file|->          JSON object or array with number (or ref), body, and state
                              or mergedAt, as from:
                              gh pr view 12 --json number,url,body,state,mergedAt
  --body <file|->             A description as plain text; use with --pr
  --pr <ref>                  The pull request the --body belongs to (#12, owner/repo#12, or URL)
  --merged                    The --body pull request has merged; without it, Closes: only links
  --dry-run                   Print the plan without writing
  --agent-name <name>         Model identity (or CANOPYTAG_AGENT_NAME)
  --agent-session <id>        Optional session identifier
  --repo, -r <path>           Target repo (or REPO_ROOT)

File and project TODOs follow the same rule. Unknown or ambiguous IDs are reported, never guessed.`);
    return;
  }
  if (positionals.length) throw new Error('todos from-pr takes no positional arguments.');
  if ((values['pr-json'] === undefined) === (values.body === undefined)) throw new Error('Pass --pr-json, or --body with --pr.');
  if (values.body !== undefined && !values.pr) throw new Error('--body needs --pr to name the pull request.');
  if (values['pr-json'] !== undefined && (values.pr || values.merged)) throw new Error('--pr and --merged go with --body; --pr-json carries both.');
  const prs = values['pr-json'] !== undefined
    ? pullRequestTexts(readInput(values['pr-json']), values['pr-json'] === '-' ? 'stdin' : values['pr-json'])
    : [{ ref: values.pr!, body: readInput(values.body!), merged: Boolean(values.merged) }];
  for (const pr of prs) {
    if (!isPullRequestRef(pr.ref)) throw new Error(`"${pr.ref}" is not a pull request reference.`);
    pr.ref = normalizePullRequestRef(pr.ref);
  }

  const canopyPath = resolveCanopyPath(values.repo);
  const plan = (canopy: Canopy) => {
    const projectIds = new Set(Object.entries(canopy.projects ?? {}).flatMap(([key, project]) => [key, project.id]));
    return planPullRequestActions(prs, id => locateTodo(canopy, id).map(place => ({
      ...place,
      todo: place.file !== undefined
        ? canopy.files[place.file].todos!.find(todo => namesTodo(todo, id))!
        : canopy.projects![place.projectId!].todos!.find(todo => namesTodo(todo, id))!,
    })), id => projectIds.has(id) || /^PRJ-/.test(id));
  };
  const describe = (action: PullRequestAction) => {
    const where = action.file !== undefined ? `file ${action.file}` : action.projectId !== undefined ? `project ${action.projectId}` : '';
    return `${action.kind.padEnd(10)} ${action.id} ${action.pr}${where ? ` (${where})` : ''}${action.note ? ` — ${action.note}` : ''}`;
  };
  const lines: string[] = [];
  let actions: PullRequestAction[];
  if (values['dry-run']) {
    actions = plan(readCanopy(canopyPath));
    lines.push(...actions.map(describe));
  } else {
    const agentName = values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME;
    if (!agentName?.trim()) throw new Error('Provide --agent-name or set CANOPYTAG_AGENT_NAME.');
    const { withTodoUpdates } = await import('../mcp/tools/writes.js');
    // Plan and apply under one lock, as one write: nothing can change the
    // record between reading it and closing what it says to close.
    actions = withTodoUpdates(canopyPath, { agent_name: agentName, agent_session: values['agent-session'] }, (canopy, apply) => {
      const planned = plan(canopy);
      for (const action of planned) {
        if (action.kind !== 'close' && action.kind !== 'link') {
          lines.push(describe(action));
          continue;
        }
        const scope = action.file !== undefined ? { file: action.file } : { project: action.projectId };
        const update = action.kind === 'close'
          ? { status: 'done' as const, pr: action.pr, receipt: `Closed by ${action.pr}` }
          : { pr: action.pr };
        lines.push(describe(action), `  ${apply({ id: action.id, ...scope, ...update })}`);
      }
      return planned;
    });
  }
  const count = (kind: string) => actions.filter(action => action.kind === kind).length;
  lines.push(`${values['dry-run'] ? 'Plan' : 'Applied'}: ${count('close')} closed, ${count('link')} linked, ${count('unchanged')} unchanged, `
    + `${count('done')} already done, ${count('missing')} missing, ${count('ambiguous')} ambiguous, ${count('not-a-todo')} not TODOs, `
    + `${count('not-full-id')} not full IDs, ${count('unparsed')} unparsed, ${count('wrong-project')} wrong project, `
    + `${count('closed-unmerged')} closed unmerged.`);
  console.log(lines.join('\n'));
}

async function runRestore(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { ...CORE_OPTIONS, file: { type: 'string' }, project: { type: 'string' }, 'archived-at': { type: 'string' } },
  });
  if (values.help) {
    console.log('Usage: canopytag todos restore <id> (--file <path> | --project <id-or-name>) [--archived-at <timestamp>] [--repo <path>]');
    return;
  }
  if (positionals.length !== 1) throw new Error('Provide one archived TODO ID.');
  const { handleRestoreTodo } = await import('../mcp/tools/writes.js');
  console.log(handleRestoreTodo(resolveCanopyPath(values.repo), {
    id: positionals[0], file: values.file, project: values.project, archived_at: values['archived-at'],
  }));
}

const decisionRow = todoUpdateSchema.pick({ id: true, project: true, file: true, decision: true })
  .required({ decision: true }).strict();

export async function importDecisions(canopyPath: string, json: string, agentName: string, session?: string) {
  const raw = parseMetadataJson(json, 'decision input');
  const rows = z.array(decisionRow).min(1).parse(Array.isArray(raw) ? raw : [raw]);
  const { withTodoUpdates } = await import('../mcp/tools/writes.js');
  return withTodoUpdates(canopyPath, { agent_name: agentName, agent_session: session },
    (_canopy, apply) => rows.map(row => apply(row)));
}

async function runDecide(args: string[]) {
  const { values } = parseArgs({ args, options: {
    ...CORE_OPTIONS, input: { type: 'string' }, 'agent-name': { type: 'string' }, 'agent-session': { type: 'string' },
  } });
  if (values.help) {
    console.log(`Usage: canopytag todos decide --repo <root> --input <file.json|-> --agent-name <importer>
Import one answer or an array for one repository. Use the full ID and exact file or project ID.
{"project":"PRJ-001","id":"RT-001","decision":{"todo_created_at":"2026-01-01T12:00:00Z",
"question":"Which layout?","choice":"Compact","words":"Keep it compact.","answered_by":"Reviewer","answered_at":"2026-01-02T12:00:00Z"}}
Use todos --id <id> --format json for createdAt and the original question. No task or hold is closed.`);
    return;
  }
  const agent = values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME;
  if (!values.input || !values.repo || !agent?.trim()) throw new Error('Provide --repo, --input and --agent-name. See todos decide --help.');
  const json = fs.readFileSync(values.input === '-' ? 0 : values.input, 'utf8');
  for (const line of await importDecisions(resolveCanopyPath(values.repo), json, agent, values['agent-session'])) console.log(line);
}

async function runNumber(args: string[]) {
  const { values } = parseArgs({ args, options: {
    ...CORE_OPTIONS, apply: { type: 'boolean' }, issuer: { type: 'boolean' }, 'agent-name': { type: 'string' },
  } });
  if (values.help) {
    console.log('Usage: canopytag todos number [--repo <root>] [--apply --agent-name <name> [--issuer]]\n'
      + 'Preview legacy and provisional TODOs. Choose --issuer once on the single numbering clone. Applying keeps old IDs as aliases.');
    return;
  }
  const { numberTodos } = await import('../backend/lib/todo-numbering.js');
  const result = numberTodos(resolveCanopyPath(values.repo), {
    apply: values.apply, issuer: values.issuer, agentName: values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME,
  });
  const lines = [(values.apply ? 'Applied' : 'Preview') + ' · ' + result.changes.length + ' TODOs'];
  for (const change of result.changes) lines.push(change.from + ' -> ' + change.to);
  if (result.backup) lines.push('Local backup: ' + result.backup);
  if (result.needsIssuer && !values.apply) lines.push('Select this clone with --issuer --apply only if it will issue all final numbers.');
  console.log(lines.join('\n'));
}

// Guard: don't run when imported as a module (e.g. in tests)
const isDirectRun = process.argv[1]?.endsWith('todos.ts') || process.argv[1]?.endsWith('todos.js');
if (isDirectRun) {
  try {
    if (process.argv[2] === 'add') await runAdd(process.argv.slice(3));
    else if (process.argv[2] === 'number') await runNumber(process.argv.slice(3));
    else if (process.argv[2] === 'decide') await runDecide(process.argv.slice(3));
    else if (process.argv[2] === 'update') await runUpdate(process.argv.slice(3));
    else if (process.argv[2] === 'restore') await runRestore(process.argv.slice(3));
    else if (process.argv[2] === 'done') await runDone(process.argv.slice(3));
    else if (process.argv[2] === 'from-pr') await runFromPr(process.argv.slice(3));
    else if (process.argv[2] !== undefined && !process.argv[2].startsWith('-')) {
      throw new Error(`Unknown todos subcommand "${process.argv[2]}". Use add, update, decide, restore, done, number or from-pr; see canopytag todos --help.`);
    } else run();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
