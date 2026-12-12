#!/usr/bin/env node
/**
 * canopytag status — a read-only rollup per project for a status update
 *
 * Usage:
 *   canopytag status                         # every active project
 *   canopytag status PRJ-002                 # one project
 *   canopytag status --since 14d --prs prs.json --format markdown
 *   canopytag status --glance [--audit] [--claims log.jsonl] [--ref origin/main]
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { readActiveWork, resolveActiveWorkPath } from '../backend/lib/active-work.js';
import { parseCanopyText, readCanopy, resolveCanopyDir } from '../backend/lib/canopy.js';
import { parsePullRequestLinks, parseTracks } from '../backend/lib/pr-links.js';
import { linkedPullRequests } from '../backend/lib/todos.js';
import { resolveProjectTaskReadiness } from '../shared/project-tasks.js';
import type { Canopy, Project, ProjectStateLine, Task, WorkClaim } from '../shared/types.js';
import { normalizeAuthor } from '../shared/types.js';
import { findProject, formatAuthor, HEALTH_LABELS } from './projects.js';
import { CORE_OPTIONS, resolveCanopyPath, resolveRepoRoot, truncate } from './shared.js';
import { buildGlance, fromWorkClaims, loadClaimLog, readGlanceSettings, type Glance } from './glance.js';

/** One pull request as `gh pr list --json number,title,state,isDraft,url,body,mergedAt` prints it. */
export interface PullRequestRecord {
  number: number;
  title?: string;
  state?: string;
  isDraft?: boolean;
  url?: string;
  body?: string;
  mergedAt?: string | null;
  updatedAt?: string;
}

export type StatusPullRequestState = 'open' | 'draft' | 'merged' | 'closed' | 'unknown';

export interface StatusPullRequest {
  ref: string;
  state: StatusPullRequestState;
  title?: string;
  url?: string;
  mergedAt?: string;
}

export interface StatusItem {
  todoId?: string;
  text: string;
  priority?: number;
  /** Why the item sits in its list, such as "decision: Which first?" or "#12 open". */
  why: string;
  /** Completion or merge time, for landed items. */
  at?: string;
  lanes: string[];
  pullRequests: StatusPullRequest[];
}

export interface ProjectStatusReport {
  project: { id: string; name: string; status: Project['status'] };
  stateLine?: ProjectStateLine;
  since: string;
  landed: StatusItem[];
  inFlight: StatusItem[];
  needsHuman: StatusItem[];
  next: StatusItem[];
  held: StatusItem[];
  counts: { open: number; ready: number; blocked: number; held: number; ideas: number; deferred: number };
}

export interface StatusOptions {
  since: Date;
  now?: Date;
  claims?: WorkClaim[];
  pullRequests?: PullRequestRecord[];
}

/** IDs named by `Tracks:` lines; see parsePullRequestLinks for `Closes:`. */
export { parseTracks };

function pullRequestState(record: PullRequestRecord): StatusPullRequestState {
  const state = (record.state ?? '').toUpperCase();
  if (state === 'MERGED' || record.mergedAt) return 'merged';
  if (state === 'CLOSED') return 'closed';
  if (state === 'OPEN') return record.isDraft ? 'draft' : 'open';
  return 'unknown';
}

/** The refs a receipt may use for this record: "#N", and "owner/repo#N" when the URL names the repository. */
function recordRefs(record: PullRequestRecord): string[] {
  const refs = [`#${record.number}`];
  const slug = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\//i.exec(record.url ?? '');
  if (slug) refs.push(`${slug[1]}#${record.number}`);
  return refs;
}

function toStatusPullRequest(record: PullRequestRecord): StatusPullRequest {
  return {
    ref: `#${record.number}`,
    state: pullRequestState(record),
    ...(record.title ? { title: record.title } : {}),
    ...(record.url ? { url: record.url } : {}),
    ...(record.mergedAt ? { mergedAt: record.mergedAt } : {}),
  };
}

export function readPullRequestList(text: string, source: string): PullRequestRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`Pull request list ${source} is not JSON: ${(error as Error).message}`);
  }
  if (!Array.isArray(parsed) || parsed.some(item => typeof item !== 'object' || item === null || !Number.isInteger((item as PullRequestRecord).number))) {
    throw new Error(`Pull request list ${source} must be a JSON array of objects with a numeric "number", as gh pr list --json prints.`);
  }
  return parsed as PullRequestRecord[];
}

function lanes(task: Task): string[] {
  return (task.owners ?? []).map(formatAuthor);
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text: string, ref: string) => text.split(/[\s,;]+/).includes(ref);
const isHuman = (author: Parameters<typeof normalizeAuthor>[0]) => normalizeAuthor(author).role === 'human';
const byPriority = (a: StatusItem, b: StatusItem) => (a.priority ?? 9) - (b.priority ?? 9);

/**
 * Sort one project's work into the four lists a status update needs. Each
 * TODO lands in one list, checked in this order: landed, needs a human, in
 * flight, held, next. Tags follow the shared convention: `decision` waits on a
 * human, `held` waits on an outside hold, and `idea` is backlog, never next.
 */
export function buildProjectStatus(projectKey: string, project: Project, options: StatusOptions): ProjectStatusReport {
  const now = options.now ?? new Date();
  const since = options.since.toISOString();
  const tasks = project.todos ?? [];
  const readiness = new Map(resolveProjectTaskReadiness(project, options.claims ?? [], now).map(item => [item.taskId, item]));
  const activeClaims = (options.claims ?? []).filter(claim => claim.state === 'active' && new Date(claim.expiresAt) > now);
  const projectIds = new Set([projectKey, project.id]);
  const taskIds = new Set(tasks.map(task => task.id));

  const linkedIds = (body: string) => {
    const links = parsePullRequestLinks(body);
    return [...links.closes, ...links.tracks];
  };
  const records = (options.pullRequests ?? []).map(record => ({ record, refs: recordRefs(record), tracks: linkedIds(record.body ?? '') }))
    .filter(entry => entry.tracks.some(id => projectIds.has(id) || taskIds.has(id))
      || tasks.some(task => linkedPullRequests(task).some(ref => entry.refs.includes(ref))));
  const attached = new Set<PullRequestRecord>();

  const pullRequestsFor = (task: Task): StatusPullRequest[] => {
    const linked = linkedPullRequests(task);
    const matched = records.filter(entry => entry.tracks.includes(task.id) || linked.some(ref => entry.refs.includes(ref)));
    matched.forEach(entry => attached.add(entry.record));
    const known = matched.map(entry => toStatusPullRequest(entry.record));
    const unmatched = linked.filter(ref => !matched.some(entry => entry.refs.includes(ref)));
    return [...known, ...unmatched.map(ref => ({ ref, state: 'unknown' as const }))];
  };

  const report: ProjectStatusReport = {
    project: { id: project.id, name: project.name, status: project.status },
    ...(project.stateLine ? { stateLine: project.stateLine } : {}),
    since,
    landed: [], inFlight: [], needsHuman: [], next: [], held: [],
    counts: { open: 0, ready: 0, blocked: 0, held: 0, ideas: 0, deferred: 0 },
  };

  for (const task of tasks) {
    const pullRequests = pullRequestsFor(task);
    const item = (why: string, at?: string): StatusItem => ({
      todoId: task.id, text: task.text, priority: task.priority, why, lanes: lanes(task), pullRequests, ...(at ? { at } : {}),
    });
    if (task.status === 'done') {
      if (task.completedAt && task.completedAt >= since) report.landed.push(item('done', task.completedAt));
      continue;
    }
    if (task.status === 'deferred' || task.status === 'dismissed') {
      if (task.status === 'deferred') report.counts.deferred += 1;
      continue;
    }
    report.counts.open += 1;
    const tags = task.tags ?? [];
    const open = pullRequests.filter(pr => pr.state === 'open');
    const draft = pullRequests.filter(pr => pr.state === 'draft');

    const human: string[] = [];
    if (task.openQuestions?.length) {
      const more = task.openQuestions.length > 1 ? ` (+${task.openQuestions.length - 1} more)` : '';
      human.push(`decision: ${task.openQuestions[0]}${more}`);
    } else if (tags.includes('decision')) {
      human.push('decision');
    }
    if (task.owners?.some(isHuman)) human.push('human lane');
    if (task.reviewers?.some(isHuman) && open.length) human.push(`review ${open.map(pr => pr.ref).join(', ')}`);
    if (human.length) {
      report.needsHuman.push(item(human.join('; ')));
      continue;
    }

    const flight: string[] = [];
    if (task.status === 'in_progress') flight.push('in progress');
    const claims = [
      ...(readiness.get(task.id)?.claims ?? []),
      ...activeClaims.filter(claim => claim.todo?.id === task.id || new RegExp(`\\b${escapeRegExp(task.id)}\\b`).test(claim.summary)),
    ];
    const claimOwners = [...new Map(claims.map(claim => [claim.id, claim])).values()];
    for (const claim of claimOwners) flight.push(`claimed by ${claim.owner} until ${claim.expiresAt.slice(0, 16)}Z`);
    flight.push(...open.map(pr => `${pr.ref} open`), ...draft.map(pr => `${pr.ref} draft`));
    if (flight.length) {
      report.inFlight.push(item(flight.join('; ')));
      continue;
    }

    if (tags.includes('held')) {
      report.counts.held += 1;
      report.held.push(item('held'));
    } else if (tags.includes('idea')) {
      report.counts.ideas += 1;
    } else if (readiness.get(task.id)?.state === 'ready') {
      report.counts.ready += 1;
      report.next.push(item('ready'));
    } else {
      report.counts.blocked += 1;
    }
  }

  // Pull requests that track the project but no TODO in it.
  for (const { record } of records) {
    if (attached.has(record)) continue;
    const pr = toStatusPullRequest(record);
    const entry: StatusItem = { text: record.title ?? pr.ref, why: `${pr.ref} ${pr.state}`, lanes: [], pullRequests: [pr] };
    if (pr.state === 'merged' && pr.mergedAt && pr.mergedAt >= since) report.landed.push({ ...entry, at: pr.mergedAt });
    else if (pr.state === 'open' || pr.state === 'draft') report.inFlight.push(entry);
  }

  report.landed.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  report.inFlight.sort(byPriority);
  report.needsHuman.sort(byPriority);
  report.next.sort(byPriority);
  report.held.sort(byPriority);
  return report;
}

/** Reports for one named project, or every active project (every project with `all`). */
export function buildStatusReports(canopy: Canopy, options: StatusOptions & { project?: string; all?: boolean }): ProjectStatusReport[] {
  const entries = options.project
    ? [findProject(canopy, options.project)]
    : Object.entries(canopy.projects ?? {}).filter(([, project]) => options.all || project.status === 'active');
  return entries.map(([key, project]) => buildProjectStatus(key, project, options));
}

function stateText(report: ProjectStatusReport): string {
  const line = report.stateLine;
  if (!line) {
    return `State: not written. Add it with canopytag projects update ${report.project.id} --state "<outcome>" --health on_track|at_risk|waiting_on_human`;
  }
  return `State: ${HEALTH_LABELS[line.health] ?? line.health}. ${line.outcome} (${line.updatedAt.slice(0, 10)}, ${formatAuthor(line.updatedBy)})`;
}

function itemText(item: StatusItem, markdown: boolean): string {
  const id = item.todoId ? (markdown ? `**${item.todoId}**` : item.todoId) : '';
  const priority = item.priority ? ` P${item.priority}` : '';
  const prs = item.pullRequests.filter(pr => !mentions(item.why, pr.ref)).map(pr => pr.state === 'unknown' ? pr.ref : `${pr.ref} ${pr.state}`);
  const details = [
    item.why === 'done' || item.why === 'ready' || item.why === 'held' ? '' : item.why,
    ...prs,
    ...item.lanes,
    item.at ? item.at.slice(0, 10) : '',
  ].filter(Boolean);
  const head = id ? `${id}${priority} ` : '';
  return `${head}${truncate(item.text.replace(/\s+/g, ' '), 100)}${details.length ? ` — ${details.join(' · ')}` : ''}`;
}

export function renderStatus(reports: ProjectStatusReport[], format: 'text' | 'markdown' | 'json' = 'text', limit = 10): string {
  if (format === 'json') return JSON.stringify({ projects: reports }, null, 2);
  if (!reports.length) return 'No active projects. Use --all to include paused and done projects.';
  const markdown = format === 'markdown';
  return reports.map(report => {
    const since = report.since.slice(0, 10);
    const lines = markdown
      ? [`## ${report.project.id} ${report.project.name}`, '', `**${stateText(report).replace(/^State: /, 'State:** ')}`]
      : [`${report.project.id}  ${report.project.name}  [${report.project.status}]`, stateText(report)];
    // Empty lists fold into one line, so a rollup of many projects stays readable.
    const empty: string[] = [];
    const section = (title: string, items: StatusItem[]) => {
      if (!items.length) {
        empty.push(title);
        return;
      }
      lines.push('', markdown ? `### ${title} (${items.length})` : `${title} (${items.length})`);
      for (const item of items.slice(0, limit)) lines.push(`${markdown ? '' : '  '}- ${itemText(item, markdown)}`);
      if (items.length > limit) lines.push(`${markdown ? '' : '  '}- ${items.length - limit} more; use --limit ${items.length}`);
    };
    section(`Landed since ${since}`, report.landed);
    section('In flight', report.inFlight);
    section('Needs a human', report.needsHuman);
    section('Next ready', report.next);
    if (report.held.length) section('Held', report.held);
    if (empty.length) lines.push('', `Empty: ${empty.join('; ')}`);
    const { open, ready, blocked, held, ideas, deferred } = report.counts;
    const todos = (items: StatusItem[]) => items.filter(item => item.todoId).length;
    lines.push('', `${open} open TODO${open === 1 ? '' : 's'}: ${todos(report.inFlight)} in flight, `
      + `${todos(report.needsHuman)} need a human, ${ready} ready, ${blocked} blocked, ${held} held, `
      + `${ideas} idea${ideas === 1 ? '' : 's'}; ${deferred} deferred`);
    return lines.join('\n');
  }).join(markdown ? '\n\n---\n\n' : '\n\n');
}

/** `7d`, `2w`, or an ISO date, measured back from `now`. */
export function parseSince(value: string, now = new Date()): Date {
  const relative = /^(\d+)([dw])$/.exec(value.trim());
  if (relative) {
    const days = Number(relative[1]) * (relative[2] === 'w' ? 7 : 1);
    return new Date(now.getTime() - days * 86_400_000);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`--since must be a date or a span such as 7d or 2w, not "${value}".`);
  return date;
}

/** Reads a pull request list from a file (relative to `base`) or from stdin with "-". */
/**
 * Reads one or more pull request lists, such as open PRs and recently
 * merged PRs exported separately, and joins them. A number listed twice
 * keeps its last record.
 */
export function loadPullRequests(files: string | string[], base: string): PullRequestRecord[] {
  const byNumber = new Map<number, PullRequestRecord>();
  for (const file of Array.isArray(files) ? files : [files]) {
    const source = file === '-' ? 'stdin' : file;
    const text = file === '-' ? fs.readFileSync(0, 'utf-8') : fs.readFileSync(path.resolve(base, file), 'utf-8');
    for (const record of readPullRequestList(text, source)) byNumber.set(record.number, record);
  }
  return [...byNumber.values()];
}

/** The export command that covers every open pull request, however old, plus those merged since a date. */
export const PR_EXPORT_HELP = `gh pr list --state open --limit 1000 --json number,title,state,isDraft,url,body,mergedAt > prs-open.json
gh pr list --state merged --search "merged:>=YYYY-MM-DD" --limit 1000 --json number,title,state,isDraft,url,body,mergedAt > prs-merged.json`;

function oldestExport(files: string | string[] | undefined, base: string): Date | undefined {
  const times = (Array.isArray(files) ? files : files ? [files] : []).filter(file => file !== '-')
    .map(file => fs.statSync(path.resolve(base, file)).mtime);
  return times.length ? new Date(Math.min(...times.map(time => time.getTime()))) : undefined;
}

export interface GlanceRepoOptions {
  since?: string;
  /** Pull request list files; relative paths resolve against prsBase. */
  prs?: string | string[];
  prsBase?: string;
  /** JSONL claim log; relative paths resolve against the current directory. */
  claims?: string;
  /** Read canopy.json as committed at this Git ref. */
  ref?: string;
  all?: boolean;
  audit?: boolean;
  now?: Date;
}

/**
 * The glance for one repository. Flags win, then CANOPYTAG_CLAIMS_JSONL for
 * the claim log, then the `glance` block of canopytag/settings.json.
 */
export function glanceForRepo(repoRoot: string, options: GlanceRepoOptions = {}): Glance {
  const now = options.now ?? new Date();
  const settings = readGlanceSettings(repoRoot);
  const claimLog = options.claims ? path.resolve(options.claims) : process.env.CANOPYTAG_CLAIMS_JSONL?.trim() || settings.claims;
  const prs = options.prs ?? settings.prs;
  const git = (args: string[]) => execFileSync('git', ['-C', repoRoot, ...args], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
  const canopy = options.ref
    ? parseCanopyText(git(['show', '--end-of-options', `${options.ref}:canopytag/canopy.json`]))
    : readCanopy(path.join(resolveCanopyDir(repoRoot), 'canopy.json'));
  const sha = options.ref ? ` ${options.ref} ${git(['rev-parse', '--short', '--verify', '--end-of-options', `${options.ref}^{commit}`]).trim()}` : '';
  return buildGlance({
    canopy,
    label: `${path.basename(path.resolve(repoRoot))}${sha}`,
    since: parseSince(options.since ?? settings.since ?? '7d', now),
    now,
    pullRequests: prs ? loadPullRequests(prs, options.prsBase ?? repoRoot) : undefined,
    // A pull request export is a snapshot; its age tells the reader how far to trust it.
    prsAsOf: oldestExport(prs, options.prsBase ?? repoRoot),
    claims: [
      ...fromWorkClaims(readActiveWork(resolveActiveWorkPath(repoRoot)).claims, now),
      ...(claimLog ? loadClaimLog(claimLog, now) : []),
    ],
    all: options.all,
    audit: options.audit,
  });
}

function run(): void {
  const { values, positionals } = parseArgs({
    options: {
      ...CORE_OPTIONS,
      since: { type: 'string' },
      prs: { type: 'string', multiple: true },
      format: { type: 'string' },
      limit: { type: 'string', short: 'n' },
      all: { type: 'boolean', short: 'a' },
      glance: { type: 'boolean' },
      audit: { type: 'boolean' },
      claims: { type: 'string' },
      ref: { type: 'string' },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(`canopytag status [project] — a read-only rollup for a status update

Each project leads with its hand-written state line, then four generated lists:
landed since a date, in flight, needs a human, and next ready by priority.

Options:
  -r, --repo <path>       Repo root (default: cwd)
      --since <when>      Start of "landed": a date, or a span such as 7d or 2w (default 7d)
      --prs <file|->      Pull request list to join on Tracks and Closes lines and receipts (repeat
                          to join several). Export every open pull request, however old, plus
                          those merged since --since; gh's default limit of 30 misses old open ones:
${PR_EXPORT_HELP.split('\n').map(line => `                            ${line}`).join('\n')}
      --format <format>   text, markdown, or json
  -n, --limit <count>     Items shown per list (default 10)
  -a, --all               Include paused and done projects
  -h, --help              Show this help

One screen across projects:
      --glance            Needs you, running, landed, projects, and one record-health line
      --audit             With --glance, list each record gap (cited but absent, wrong project,
                          unknown projects, merged but not closed, open over 30 days)
      --claims <file>     A JSONL claim log from another coordination tool (one JSON object per
                          line: kind claim with id, by, purpose, until; kind release with claim)
      --ref <git-ref>     With --glance, read canopy.json as committed at this ref

Defaults for --since, --claims and --prs come from the "glance" block of
canopytag/settings.json; --claims also from CANOPYTAG_CLAIMS_JSONL. Flags win.

Write the state line with:
  canopytag projects update <project> --state "<outcome>" --health on_track|at_risk|waiting_on_human`);
    return;
  }
  if (positionals.length > 1) throw new Error('Name at most one project.');
  const format = (values.format ?? 'text') as 'text' | 'markdown' | 'json';
  if (!['text', 'markdown', 'json'].includes(format)) throw new Error('Format must be text, markdown, or json.');
  const limit = values.limit === undefined ? 10 : Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Limit must be a positive integer.');

  const repoRoot = resolveRepoRoot(values.repo);
  const now = new Date();
  if (values.glance) {
    if (positionals.length) throw new Error('--glance covers every project; drop the project name, or use --all for quiet ones.');
    const glance = glanceForRepo(repoRoot, {
      since: values.since, prs: values.prs, prsBase: process.cwd(), claims: values.claims, ref: values.ref,
      all: values.all, audit: values.audit, now,
    });
    console.log(format === 'json' ? JSON.stringify(glance, null, 2) : glance.lines.join('\n'));
    return;
  }
  if (values.audit || values.claims || values.ref) throw new Error('--audit, --claims and --ref go with --glance.');
  const reports = buildStatusReports(readCanopy(resolveCanopyPath(values.repo)), {
    project: positionals[0],
    all: values.all,
    since: parseSince(values.since ?? '7d', now),
    now,
    claims: readActiveWork(resolveActiveWorkPath(repoRoot)).claims,
    pullRequests: values.prs ? loadPullRequests(values.prs, process.cwd()) : undefined,
  });
  console.log(renderStatus(reports, format, limit));
}

const isDirectRun = process.argv[1]?.endsWith('status.ts') || process.argv[1]?.endsWith('status.js');
if (isDirectRun) {
  try {
    run();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
