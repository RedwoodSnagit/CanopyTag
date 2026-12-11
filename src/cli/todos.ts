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

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { readCanopy, readRepoArchive, withCanopyMetadataLock } from '../backend/lib/canopy.js';
import {
  isPullRequestRef, linkedPullRequests, locateTodo, normalizePullRequestRef, todoCreateSchema, todoRecords, todoUpdateSchema,
} from '../backend/lib/todos.js';
import { planPullRequestActions, type PullRequestAction, type PullRequestText } from '../backend/lib/pr-links.js';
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
    return a.id.localeCompare(b.id);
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

  lines.push(
    `${'ID'.padEnd(7)}  ${'P'.padEnd(2)}  ${'D'.padEnd(2)}  ${'STATUS'.padEnd(11)}  ${'SCOPE'.padEnd(fileWidth)}  ${'KIND'.padEnd(7)}  ${'FEATURE'.padEnd(featureWidth)}  TEXT`
  );
  lines.push('-'.repeat(7 + 2 + 2 + 2 + 2 + 2 + 11 + 2 + fileWidth + 2 + 7 + 2 + featureWidth + 2 + 4));

  for (const r of shown) {
    const fileTrunc = truncate(r.scope, fileWidth);
    lines.push(
      `${r.id.padEnd(7)}  P${r.priority}  ${r.difficulty.padEnd(2)}  ${r.status.padEnd(11)}  ${fileTrunc.padEnd(fileWidth)}  ${r.scopeKind.padEnd(7)}  ${truncate(r.feature, featureWidth).padEnd(featureWidth)}  ${truncate(r.text, 60)}${briefedMarker(r)}`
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

export function buildTodoHistory(
  canopy: Canopy,
  archive: CanopyArchive,
  opts: { id?: string; archive?: boolean; file?: string; project?: string; sourceFile?: string; sourceComment?: string; limit?: number; format?: string },
): string {
  const project = opts.project
    ? Object.keys(canopy.projects ?? {}).find(key => key === opts.project || canopy.projects![key].id === opts.project) ?? opts.project
    : undefined;
  const rows = todoRecords(canopy, archive, opts.archive).filter(row =>
    (!opts.id || row.item.id === opts.id) && (!opts.file || row.filePath === opts.file)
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
    const commits = [...new Set((item.receipts ?? []).flatMap(receipt => receipt.resources ?? [])
      .filter(resource => resource.kind === 'commit').map(resource => resource.ref.slice(0, 12)))];
    const linked = (prs.length ? `\n  Pull requests: ${prs.join(', ')}` : '') + (commits.length ? `\n  Commits: ${commits.join(', ')}` : '');
    const history = archivedAt ? ` [archived ${archivedAt}]` : '';
    const briefed = briefedLines(item, '  ').map(line => `\n${line}`).join('');
    return `${item.id}  P${item.priority}  ${item.status}  ${filePath ? `file ${filePath}` : `project ${projectId}`}${history}\n  ${item.text}${briefed}${source}${linked}`;
  });
  if (opts.id && rows.length > 1) lines.push(`\n${rows.length} matches for ${opts.id}. Use the owning scope to disambiguate.`);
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
Update one TODO: canopytag todos update <id> --help
Reopen one TODO: canopytag todos restore <id> --help
Close one TODO:  canopytag todos done <id> --receipt <pr|commit|summary>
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
  --check <spec>              How the work is verified (repeat): objective|run|pass[|scope]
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
  --acceptance <text>         One acceptance criterion (repeat)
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
    id: positionals[0],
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
 * ("#12", "owner/repo#12", or a pull or merge request URL) or a commit SHA
 * becomes a linked receipt; anything else is the receipt's summary.
 */
export function doneUpdate(ref: string, summary?: string): { status: 'done'; pr?: string; commit?: string; receipt?: string } {
  const value = ref.trim();
  if (!value) throw new Error('--receipt needs a pull request, commit, or short summary.');
  // Seven or more bare digits could be a pull request number or an
  // abbreviated commit SHA made only of digits; ask rather than guess.
  if (/^\d{7,39}$/.test(value)) {
    throw new Error(`"${value}" could be a pull request or a commit. Write "#${value}" for a pull request, or the full 40-character SHA for a commit.`);
  }
  if (isPullRequestRef(value)) return { status: 'done', pr: value, ...(summary ? { receipt: summary } : {}) };
  if (/^[0-9a-f]{7,40}$/i.test(value)) return { status: 'done', commit: value, ...(summary ? { receipt: summary } : {}) };
  if (summary) throw new Error('--summary words a pull request or commit receipt; pass free text as --receipt alone.');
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
    console.log(`Usage: canopytag todos done <id> --receipt <ref> [--summary <text>] [options]

Marks a TODO done and records what finished it.

  --receipt <ref>             A pull request (#12, owner/repo#12, or its URL), a commit SHA,
                              or a short summary of the evidence. Required for project TODOs;
                              file TODOs are closed without a receipt.
  --summary <text>            Word the receipt for a pull request or commit
  --file <path> | --project <id>   The TODO's owner, when its ID is in more than one place
  --agent-name <name>         Model identity (or CANOPYTAG_AGENT_NAME)
  --agent-session <id>        Optional session identifier
  --repo, -r <path>           Target repo (or REPO_ROOT)

To close TODOs from a merged pull request's Closes: lines, use canopytag todos from-pr.`);
    return;
  }
  if (positionals.length !== 1) throw new Error('Provide one TODO ID. See canopytag todos done --help.');
  const agentName = values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME;
  if (!agentName?.trim()) throw new Error('Provide --agent-name or set CANOPYTAG_AGENT_NAME.');
  const canopyPath = resolveCanopyPath(values.repo);
  const id = positionals[0];
  const places = values.file || values.project ? [{ file: values.file, projectId: values.project }] : locateTodo(readCanopy(canopyPath), id);
  const isFileTodo = places.length === 1 && places[0].file !== undefined;
  if (isFileTodo && values.receipt !== undefined) {
    throw new Error(`${id} is a file TODO; file TODOs are closed without a receipt. Drop --receipt, or move the work to a project TODO.`);
  }
  if (!isFileTodo && values.receipt === undefined && places.length === 1) {
    throw new Error(`${id} is a project TODO; pass --receipt with the pull request, commit, or evidence that finished it.`);
  }
  const update = values.receipt === undefined ? { status: 'done' as const } : doneUpdate(values.receipt, values.summary);
  const { handleUpdateTodo } = await import('../mcp/tools/writes.js');
  console.log(handleUpdateTodo(canopyPath, {
    id, file: values.file, project: values.project, ...update,
    agent_name: agentName, agent_session: values['agent-session'],
  }));
  if (update.commit) {
    const warning = unlandedCommitWarning(path.dirname(path.dirname(canopyPath)), update.commit);
    if (warning) console.error(warning);
  }
}

/**
 * A commit receipt outlives its branch only once the commit is on the default
 * branch: a squash or rebase leaves an unlanded SHA pointing at nothing. Warns
 * when Git can tell the commit is not there yet; stays quiet when it cannot.
 */
export function unlandedCommitWarning(repoRoot: string, commit: string): string | undefined {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let base: string | undefined;
  for (const candidate of [() => git('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'), () => 'origin/main', () => 'main']) {
    try {
      const ref = candidate();
      git('rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`);
      base = ref;
      break;
    } catch { /* try the next candidate */ }
  }
  if (!base) return undefined;
  try {
    git('merge-base', '--is-ancestor', '--end-of-options', commit, base);
    return undefined;
  } catch (error: any) {
    if (error?.status !== 1) return undefined;  // unknown commit or no Git: nothing to say
    return `Note: ${commit} is not on ${base} yet. If its branch is squashed or rebased, this receipt will name a commit that no longer exists; a pull request receipt survives that.`;
  }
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
    return {
      ref: prRef,
      body: typeof body === 'string' ? body : '',
      merged: merged === true || Boolean(mergedAt) || String(state ?? '').toUpperCase() === 'MERGED',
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

Applies pull request descriptions to TODOs. A line "Closes: RT-012" closes RT-012
once the pull request has merged, recording it as the receipt. A line
"Tracks: RT-012 · PRJ-002" relates the work: the pull request is linked to
RT-012 without closing it. The text is the input, so any Git host works.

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

File TODOs are closed without a receipt. Missing IDs are reported, not created.`);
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
        ? canopy.files[place.file].todos!.find(todo => todo.id === id)!
        : canopy.projects![place.projectId!].todos!.find(todo => todo.id === id)!,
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
          ? { status: 'done' as const, ...(action.projectId !== undefined ? { pr: action.pr, receipt: `Closed by ${action.pr}` } : {}) }
          : { pr: action.pr };
        lines.push(describe(action), `  ${apply({ id: action.id, ...scope, ...update })}`);
      }
      return planned;
    });
  }
  const count = (kind: string) => actions.filter(action => action.kind === kind).length;
  lines.push(`${values['dry-run'] ? 'Plan' : 'Applied'}: ${count('close')} closed, ${count('link')} linked, ${count('unchanged')} unchanged, `
    + `${count('missing')} missing, ${count('ambiguous')} ambiguous, ${count('not-a-todo')} not TODOs.`);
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

// Guard: don't run when imported as a module (e.g. in tests)
const isDirectRun = process.argv[1]?.endsWith('todos.ts') || process.argv[1]?.endsWith('todos.js');
if (isDirectRun) {
  try {
    if (process.argv[2] === 'add') await runAdd(process.argv.slice(3));
    else if (process.argv[2] === 'update') await runUpdate(process.argv.slice(3));
    else if (process.argv[2] === 'restore') await runRestore(process.argv.slice(3));
    else if (process.argv[2] === 'done') await runDone(process.argv.slice(3));
    else if (process.argv[2] === 'from-pr') await runFromPr(process.argv.slice(3));
    else run();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
