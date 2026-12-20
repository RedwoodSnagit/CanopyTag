/**
 * canopytag status --glance — one screen across every project
 *
 * Five parts, each capped so the worst case stays near 40 lines:
 *   NEEDS YOU   merged work whose TODO is still open, and work waiting on a human
 *   RUNNING     open pull requests and live claims
 *   LANDED      pull requests merged and TODOs done in the window
 *   PROJECTS    projects with recent work, each with its next ready TODO
 *   record      one line of record health; --audit lists each gap
 *
 * Inputs are read-only: the canopy, an optional pull request list (text, so
 * any Git host works), local work claims, and an optional JSONL claim log
 * that another coordination tool writes. Nothing here calls a host API.
 */

import fs from 'node:fs';
import path from 'node:path';
import { projectResolver } from '../shared/project-ids.js';
import { todoNames, todoResolver } from '../shared/todo-ids.js';
import { mergedBeforeDone, parsePullRequestLinks, worksOnDoneNote, wrongProjectFor } from '../backend/lib/pr-links.js';
import { LEGACY_LONG_X_ID, RECORD_ID_BODY } from '../backend/lib/record-id.js';
import type { Canopy, Task, WorkClaim } from '../shared/types.js';
import { linkedPullRequests } from '../backend/lib/todos.js';
import { buildProjectStatus, type PullRequestRecord } from './status.js';
import { truncate } from './shared.js';

/** A live claim from either source, in one shape. */
export interface GlanceClaim {
  id: string;
  owner: string;
  summary: string;
  expiresAt?: string;
  todoId?: string;
  where?: string;
  source: 'local' | 'log';
}

export interface GlanceInput {
  canopy: Canopy;
  /** Header label, such as the repository folder name and a ref. */
  label: string;
  since: Date;
  now?: Date;
  pullRequests?: PullRequestRecord[];
  /** When the pull request list was exported; the header shows its age. */
  prsAsOf?: Date;
  claims?: GlanceClaim[];
  /** Show quiet projects too. */
  all?: boolean;
  /** List each record gap under the record line. */
  audit?: boolean;
}

export interface GlanceRecordGaps {
  missing: string[];
  reused: string[];
  unknownProjects: string[];
  mergedNotClosed: string[];
  /** Pull requests open, or merged after the TODO was done, that name a done TODO they do not link. */
  worksOnDone: string[];
  /** IDs on Closes:/Tracks: lines that were not linked: prefixes, the 20-character form, prose, small letters. */
  notFull: string[];
  stale: string[];
}

export interface Glance {
  header: string;
  needsYou: string[];
  running: string[];
  landed: string[];
  projects: string[];
  gaps: GlanceRecordGaps;
  lines: string[];
}

const CAPS = { needs: 8, running: 10, landed: 6, projects: 8, audit: 12 };
const STALE_DAYS = 30;
const RECENT_DAYS = 14;
const DAY = 86_400_000;

const clip = (text: string, width: number) => truncate(text.replace(/\s+/g, ' ').trim(), width);
const md = (iso: string) => iso.slice(5, 10);

function capped(rows: string[], cap: number): string[] {
  return rows.length <= cap ? rows : [...rows.slice(0, cap), `  +${rows.length - cap} more`];
}

// ---- Claim log ----

/**
 * Reads a JSONL claim log, one JSON object per line, as other coordination
 * tools write it. A line with `kind: "claim"` opens a claim; `kind:
 * "release"` with `claim: <id>` closes one. Field names are flexible so a
 * log need not be rewritten: owner from `by` or `owner`, text from `purpose`
 * or `summary`, expiry from `until` or `expires_at`, and an optional
 * `checkout` or `where`. Unreadable lines are skipped. Returns live claims.
 */
export function readClaimLog(text: string, now = new Date()): GlanceClaim[] {
  const claims = new Map<string, GlanceClaim>();
  const released = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(raw);
    } catch {
      continue;
    }
    if (typeof record !== 'object' || record === null) continue;
    const str = (...keys: string[]) => keys.map(key => record[key]).find((value): value is string => typeof value === 'string' && value.trim() !== '');
    if (record.kind === 'release') {
      const id = str('claim', 'id');
      if (id) released.add(id);
      continue;
    }
    if (record.kind !== 'claim') continue;
    const id = str('id');
    if (!id) continue;
    claims.set(id, {
      id,
      owner: str('by', 'owner', 'from') ?? '?',
      summary: str('purpose', 'summary', 'subject') ?? '',
      expiresAt: str('until', 'expires_at', 'expiresAt'),
      where: str('checkout', 'where', 'branch'),
      source: 'log',
    });
  }
  return [...claims.values()].filter(claim => !released.has(claim.id)
    && (!claim.expiresAt || Number.isNaN(Date.parse(claim.expiresAt)) || new Date(claim.expiresAt) > now));
}

export function loadClaimLog(file: string, now = new Date()): GlanceClaim[] {
  return readClaimLog(fs.readFileSync(file, 'utf-8'), now);
}

export function fromWorkClaims(claims: WorkClaim[], now = new Date()): GlanceClaim[] {
  return claims.filter(claim => claim.state === 'active' && new Date(claim.expiresAt) > now).map(claim => ({
    id: claim.id,
    owner: claim.owner,
    summary: claim.summary,
    expiresAt: claim.expiresAt,
    ...(claim.todo?.id ? { todoId: claim.todo.id } : {}),
    ...(claim.branch ? { where: claim.branch } : {}),
    source: 'local' as const,
  }));
}

// ---- Settings ----

export interface GlanceSettings {
  since?: string;
  claims?: string;
  prs?: string | string[];
}

/**
 * The `glance` block of canopytag/settings.json, with paths resolved against
 * the repository root. Keep machine-specific paths out of a shared settings
 * file: pass them by flag or the CANOPYTAG_CLAIMS_JSONL environment variable.
 */
export function readGlanceSettings(repoRoot: string): GlanceSettings {
  const file = path.join(repoRoot, 'canopytag', 'settings.json');
  if (!fs.existsSync(file)) return {};
  try {
    const glance = JSON.parse(fs.readFileSync(file, 'utf-8'))?.glance;
    if (!glance || typeof glance !== 'object') return {};
    const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined;
    const resolved = (value: unknown) => text(value) && path.resolve(repoRoot, text(value)!);
    return {
      ...(text(glance.since) ? { since: text(glance.since) } : {}),
      ...(resolved(glance.claims) ? { claims: resolved(glance.claims) } : {}),
      ...(Array.isArray(glance.prs)
        ? { prs: glance.prs.map(resolved).filter((file: unknown): file is string => typeof file === 'string') }
        : resolved(glance.prs) ? { prs: resolved(glance.prs) } : {}),
    };
  } catch {
    return {};
  }
}

// ---- Build ----

interface TodoHome { todo: Task; projectId?: string; file?: string }

function allTodos(canopy: Canopy): Map<string, TodoHome> {
  const todos = new Map<string, TodoHome>();
  for (const [projectId, project] of Object.entries(canopy.projects ?? {})) {
    for (const todo of project.todos ?? []) todos.set(todo.id, { todo, projectId: project.id ?? projectId });
  }
  for (const [file, card] of Object.entries(canopy.files)) {
    for (const todo of card.todos ?? []) if (!todos.has(todo.id)) todos.set(todo.id, { todo, file });
  }
  return todos;
}

/** A short age such as 40m, 5h or 3d. */
const age = (ms: number) => {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes}m` : minutes < 48 * 60 ? `${Math.round(minutes / 60)}h` : `${Math.round(minutes / 1440)}d`;
};

const isOpen = (todo: Task) => todo.status === 'open' || todo.status === 'in_progress';
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function buildGlance(input: GlanceInput): Glance {
  const now = input.now ?? new Date();
  const since = input.since.toISOString();
  const { canopy } = input;
  const todos = allTodos(canopy);
  const projects = Object.entries(canopy.projects ?? {});
  const projectIds = new Set(projects.flatMap(([key, project]) => [key, project.id]));
  const identities = [...todos.values()].map(home => home.todo);
  const ticket = todoResolver(identities);
  const projectId = projectResolver(canopy);
  const canonical = (id: string) => projectId(ticket(id));
  const claims = (input.claims ?? []).map(claim => claim.todoId ? { ...claim, todoId: canonical(claim.todoId) } : claim);

  // IDs in free text count only with a prefix this canopy already uses, so
  // "UTF-8" in a claim is not a missing TODO.
  const prefixes = new Set([...identities.flatMap(todoNames), ...projectIds].map(id => id.split('-')[0]));
  prefixes.add('PRJ');
  const idPattern = new RegExp(`\\b(?:${[...prefixes].map(escape).join('|')})-${RECORD_ID_BODY}\\b`, 'g');
  const idsIn = (text: string) => [...new Set((text.match(idPattern) ?? []).map(canonical))];
  const legacyPattern = new RegExp(`\\b(?:${[...prefixes].map(escape).join('|')})-X[0-9A-F]{20}\\b`, 'g');

  // One gap line per ID, naming everything that cites it, so the counts are
  // IDs, not citations.
  const unlinked = new Map<string, { why: string; by: string[] }>();
  const unknownProjectRefs = new Map<string, string[]>();
  const cite = <T>(map: Map<string, T>, id: string, make: () => T, by: string, list: (entry: T) => string[]) => {
    const entry = map.get(id) ?? make();
    if (!list(entry).includes(by)) list(entry).push(by);
    map.set(id, entry);
  };
  const legacyWhy = (id: string) => {
    const short = LEGACY_LONG_X_ID.exec(id)?.[1];
    return short ? `the earlier 20-character form; the record should name it ${short}` : 'not a full ID';
  };

  const prs = (input.pullRequests ?? []).map(record => {
    const links = parsePullRequestLinks(record.body ?? '');
    const ids = [...new Set([...links.closes, ...links.tracks].map(canonical))];
    const state = (record.state ?? '').toUpperCase();
    return {
      record,
      ref: `#${record.number}`,
      closes: links.closes.map(canonical).filter(id => !projectIds.has(id) && !/^PRJ-/.test(id)),
      todoIds: ids.filter(id => !projectIds.has(id) && !/^PRJ-/.test(id)),
      projectRefs: ids.filter(id => projectIds.has(id) || /^PRJ-/.test(id)),
      notFull: links.notFull,
      unparsed: [...links.unparsed, ...links.lowercase],
      open: state === 'OPEN' || (!state && !record.mergedAt),
      merged: state === 'MERGED' || Boolean(record.mergedAt),
    };
  });
  const openPrs = prs.filter(pr => pr.open);
  const merged = prs.filter(pr => pr.merged).sort((a, b) => (b.record.mergedAt ?? '').localeCompare(a.record.mergedAt ?? ''));
  const stillTracked = new Set(openPrs.flatMap(pr => pr.todoIds));
  const isTodoId = (id: string) => !projectIds.has(id) && !/^PRJ-/.test(id);

  // ---- Record gaps ----
  const gaps: GlanceRecordGaps = { missing: [], reused: [], unknownProjects: [], mergedNotClosed: [], worksOnDone: [], notFull: [], stale: [] };
  const citedBy = new Map<string, string[]>();
  const wrongProject = new Map<string, { refs: Set<string>; prs: Set<string>; citers: typeof prs }>();
  for (const pr of prs) {
    for (const id of pr.todoIds) {
      citedBy.set(id, [...(citedBy.get(id) ?? []), pr.ref]);
      // A pull request may track several projects; it cites a TODO under the
      // wrong one only when none of its projects is the TODO's home.
      if (wrongProjectFor(todos.get(id)?.projectId, pr.projectRefs)) {
        const entry = wrongProject.get(id) ?? { refs: new Set<string>(), prs: new Set<string>(), citers: [] };
        pr.projectRefs.forEach(ref => entry.refs.add(ref));
        entry.prs.add(pr.ref);
        entry.citers.push(pr);
        wrongProject.set(id, entry);
      }
    }
    for (const id of pr.notFull) {
      cite(unlinked, id, () => ({ why: legacyWhy(id), by: [] }), pr.ref, entry => entry.by);
    }
    for (const id of pr.unparsed) {
      cite(unlinked, id, () => ({ why: 'in prose or small letters, not linked', by: [] }), pr.ref, entry => entry.by);
    }
    for (const projectRef of pr.projectRefs) {
      if (!projectIds.has(projectRef)) cite(unknownProjectRefs, projectRef, () => [], pr.ref, entry => entry);
    }
  }
  for (const claim of claims) {
    const by = `a claim of ${claim.owner}`;
    for (const id of claim.summary.match(legacyPattern) ?? []) {
      cite(unlinked, id, () => ({ why: legacyWhy(id), by: [] }), by, entry => entry.by);
    }
    for (const id of [...idsIn(claim.summary), ...(claim.todoId ? [claim.todoId] : [])]) {
      if (!isTodoId(id)) {
        if (!projectIds.has(id)) cite(unknownProjectRefs, id, () => [], by, entry => entry);
      } else if (!citedBy.has(id)) {
        citedBy.set(id, []);
      }
    }
  }
  for (const [id, refs] of [...citedBy].sort(([a], [b]) => a.localeCompare(b))) {
    if (!todos.has(id)) gaps.missing.push(`${id} cited by ${refs.length ? refs.join(', ') : 'a claim'}; no TODO has it`);
  }
  for (const [id, entry] of [...wrongProject].sort(([a], [b]) => a.localeCompare(b))) {
    gaps.reused.push(`${id} cited under ${[...entry.refs].sort().join(', ')} by ${[...entry.prs].join(', ')}; the record has it in ${todos.get(id)!.projectId}`);
  }
  for (const [id, by] of [...unknownProjectRefs].sort(([a], [b]) => a.localeCompare(b))) {
    gaps.unknownProjects.push(`${id} cited by ${by.join(', ')}; no such project`);
  }
  for (const [id, { why, by }] of [...unlinked].sort(([a], [b]) => a.localeCompare(b))) {
    gaps.notFull.push(`${id} cited by ${by.join(', ')}: ${why}`);
  }
  for (const { todo } of todos.values()) {
    if (isOpen(todo) && todo.createdAt && now.getTime() - Date.parse(todo.createdAt) > STALE_DAYS * DAY) {
      gaps.stale.push(`${todo.id} open since ${todo.createdAt.slice(0, 10)}: ${clip(todo.text, 60)}`);
    }
  }
  const flagged = (pr: typeof prs[number]) => pr.todoIds.some(id => !todos.has(id) || wrongProject.has(id))
    || pr.projectRefs.some(ref => !projectIds.has(ref));

  /**
   * The IDs a pull request names, never clipped so they can be copied: its
   * first TODO and a count of the rest, plus any project that none of its
   * known TODOs already implies. A trailing ! marks a record gap.
   */
  const tag = (pr: typeof prs[number]) => {
    const homes = new Set(pr.todoIds.map(id => todos.get(id)?.projectId).filter(Boolean));
    const parts = [
      ...(pr.todoIds.length ? [`${pr.todoIds[0]}${pr.todoIds.length > 1 ? ` +${pr.todoIds.length - 1}` : ''}`] : []),
      ...pr.projectRefs.filter(ref => !homes.has(ref)),
    ];
    return `${parts.join(' ') || 'untracked'}${flagged(pr) ? ' !' : ''}`;
  };
  /** A row whose title is the only flexible column, so long IDs never push it past ~100 columns. */
  const row = (prefix: string, title: string, suffix: string) => {
    const width = Math.max(16, 100 - prefix.length - suffix.length - 4);
    return `  ${prefix} ${clip(title, width).padEnd(width)}  ${suffix}`.trimEnd();
  };

  // ---- Needs you ----
  // Human decisions come first: they block agents. Then repairs: a merged
  // Closes: whose TODO is still open, with the command that closes it.
  const claimsFor = (todoId: string) => claims.filter(claim => claim.todoId === todoId
    || idsIn(claim.summary).includes(todoId) || new RegExp(`\\b${escape(todoId)}\\b`).test(claim.summary));
  const reports = projects
    .filter(([, project]) => input.all || project.status === 'active')
    .map(([key, project]) => buildProjectStatus(key, project, {
      since: input.since, now, pullRequests: input.pullRequests,
      claims: [],  // claims join below, from both sources
    }));
  const humanRows: string[] = [];
  for (const report of reports) {
    for (const item of report.needsHuman) {
      const kind = item.why.startsWith('decision') ? 'decide' : item.why.startsWith('review') ? 'review'
        : item.why.includes('human lane') ? 'lane' : 'human';
      const id = item.todoId ?? '';
      humanRows.push(`  ${kind.padEnd(8)} ${id} ${clip(item.text, Math.max(16, 56 - id.length))} — ${clip(item.why, 40)} (${report.project.id})`);
    }
  }
  const closeRows: string[] = [];
  const closeIds = new Set<string>();
  // A TODO cited under another project: name each pull request that does so,
  // with its own projects, before offering anything else for it.
  for (const [id, entry] of [...wrongProject].sort(([a], [b]) => a.localeCompare(b))) {
    const home = todos.get(id)!;
    if (!isOpen(home.todo)) continue;
    closeIds.add(id);
    for (const citer of entry.citers) {
      const state = citer.merged ? `merged ${md(citer.record.mergedAt ?? '')}` : citer.open ? 'open' : 'closed';
      closeRows.push(`  check?   ${id} ${citer.ref} ${state} under ${citer.projectRefs.join(', ')}; the record has it in ${home.projectId}`);
    }
  }
  const mergedFor = new Map<string, string[]>();  // open TODO id -> merged PRs that track it
  for (const pr of merged) {
    for (const id of pr.todoIds) {
      const home = todos.get(id);
      if (!home || !isOpen(home.todo) || closeIds.has(id)) continue;
      const when = md(pr.record.mergedAt ?? '');
      if (!pr.closes.includes(id)) {
        // Tracks: works on the TODO and leaves it open. When more is still
        // open, that pull request's row shows this one merged.
        if (stillTracked.has(id)) mergedFor.set(id, [...(mergedFor.get(id) ?? []), pr.ref]);
        continue;
      }
      // The pull request that finishes a TODO closes it on its own branch, so a
      // merged Closes: with the TODO still open is a slip to repair.
      closeIds.add(id);
      const command = `canopytag todo done ${id} --receipt "${pr.ref}"`;
      gaps.mergedNotClosed.push(`${id} open; ${pr.ref} merged ${when} -> ${command}`);
      closeRows.push(row('close?  ', home.todo.text, `${pr.ref} merged ${when} -> ${command}`));
    }
  }
  // A pull request that works on a TODO already done, without being its
  // receipt: open now, or merged after the TODO closed. Nothing writes to a
  // done TODO, so a person reopens it or opens a follow-up.
  const doneRows: string[] = [];
  for (const pr of prs) {
    for (const id of pr.todoIds) {
      const home = todos.get(id);
      if (!home || home.todo.status !== 'done' || linkedPullRequests(home.todo).includes(pr.ref)) continue;
      if (!pr.open && (!pr.record.mergedAt || mergedBeforeDone(pr.record.mergedAt, home.todo.completedAt))) continue;
      gaps.worksOnDone.push(worksOnDoneNote(pr.ref, id));
      doneRows.push(`  done?    ${worksOnDoneNote(pr.ref, id)}`);
    }
  }
  const needsYou = [...humanRows, ...closeRows, ...doneRows];

  // ---- Running ----
  const running: string[] = [];
  const usedClaims = new Set<string>();
  const unclaimed: string[] = [];
  const prRow = (pr: typeof prs[number], who: string) => {
    const earlier = [...new Set(pr.todoIds.flatMap(id => mergedFor.get(id) ?? []))];
    const note = earlier.length ? ` (${earlier.join(', ')} merged)` : '';
    return row(pr.ref.padEnd(5), `${pr.record.title ?? ''}${note}`, `${who}  ${tag(pr)}`);
  };
  for (const pr of [...openPrs].sort((a, b) => a.record.number - b.record.number)) {
    const claim = claims.find(candidate => !usedClaims.has(candidate.id)
      && (new RegExp(`(^|[^\\w])${escape(pr.ref)}\\b`).test(candidate.summary) || pr.todoIds.some(id => claimsFor(id).includes(candidate))));
    if (!claim) {
      unclaimed.push(pr.ref);
      continue;
    }
    usedClaims.add(claim.id);
    running.push(prRow(pr, `${claim.owner}${claim.where ? `@${claim.where}` : ''}${pr.record.isDraft ? ', draft' : ''}`));
  }
  const shownTodos = new Set(openPrs.flatMap(pr => pr.todoIds));
  for (const claim of claims.filter(candidate => !usedClaims.has(candidate.id))) {
    const hours = claim.expiresAt ? Math.max(0, Math.floor((Date.parse(claim.expiresAt) - now.getTime()) / 3_600_000)) : undefined;
    const todo = claim.todoId ?? idsIn(claim.summary).find(id => todos.has(id));
    if (todo) shownTodos.add(todo);
    running.push(row('(no PR)', claim.summary, `${claim.owner}${hours === undefined ? '' : `, ${hours}h left`}${todo ? `  ${todo}` : ''}`));
  }
  // In-progress TODOs that no pull request or claim shows.
  for (const home of [...todos.values()].filter(({ todo }) => todo.status === 'in_progress' && !shownTodos.has(todo.id))) {
    running.push(row('(in progress)', home.todo.text, `${home.todo.id} (${home.projectId ?? home.file})`));
  }
  // Unclaimed pull requests are listed while there is room, then counted.
  const room = Math.max(0, CAPS.running - 1 - running.length);
  const listed = unclaimed.length <= room + 1 ? unclaimed : unclaimed.slice(0, room);
  for (const ref of listed) {
    const pr = openPrs.find(candidate => candidate.ref === ref)!;
    running.push(prRow(pr, pr.record.isDraft ? 'draft, no claim' : 'no claim'));
  }
  const counted = unclaimed.length - listed.length;
  if (counted > 0) {
    running.push(`  ${counted} more open PR${counted === 1 ? '' : 's'} with no live claim (oldest ${unclaimed[listed.length]}); claim or close them`);
  }

  // ---- Landed ----
  const landedPrs = merged.filter(pr => (pr.record.mergedAt ?? '') >= since);
  const landedRefs = new Set(landedPrs.map(pr => pr.ref));
  const dated: Array<[string, string]> = landedPrs.map(pr => [pr.record.mergedAt!, row(`${md(pr.record.mergedAt!)} ${pr.ref.padEnd(5)}`, pr.record.title ?? '', tag(pr))]);
  for (const { todo } of [...todos.values()].filter(({ todo }) => todo.status === 'done' && (todo.completedAt ?? '') >= since)
    .sort((a, b) => (b.todo.completedAt ?? '').localeCompare(a.todo.completedAt ?? ''))) {
    const refs = linkedPullRequests(todo);
    if (refs.some(ref => landedRefs.has(ref))) continue;
    dated.push([todo.completedAt!, row(`${md(todo.completedAt!)} ${todo.id}`, todo.text, refs.length ? `(${[...new Set(refs)].join(', ')})` : '')]);
  }
  // Newest first, pull requests and TODOs together.
  const landed = dated.sort(([a], [b]) => b.localeCompare(a)).map(([, line]) => line);

  // ---- Projects ----
  const recentCutoff = new Date(now.getTime() - RECENT_DAYS * DAY).toISOString();
  const runningFor = new Map<string, string>();
  for (const pr of openPrs) {
    for (const ref of pr.projectRefs) if (!runningFor.has(ref)) runningFor.set(ref, pr.ref);
    for (const id of pr.todoIds) {
      const home = todos.get(id)?.projectId;
      if (home && !runningFor.has(home)) runningFor.set(home, pr.ref);
    }
  }
  const projectRows: string[] = [];
  let quiet = 0;
  let quietOpen = 0;
  for (const report of reports) {
    const project = canopy.projects?.[report.project.id] ?? projects.find(([, candidate]) => candidate.id === report.project.id)?.[1];
    const tasks = project?.todos ?? [];
    const recent = runningFor.has(report.project.id)
      || prs.some(pr => pr.projectRefs.includes(report.project.id) && ((pr.record.mergedAt ?? '') >= recentCutoff || pr.open))
      || tasks.some(task => (task.completedAt ?? task.createdAt ?? '') >= recentCutoff || claimsFor(task.id).length > 0)
      || (report.stateLine?.updatedAt ?? '') >= recentCutoff;
    if (!input.all && !recent) {
      quiet += 1;
      quietOpen += report.counts.open;
      continue;
    }
    const p1 = tasks.filter(task => isOpen(task) && task.priority === 1).length;
    // Next is the first ready TODO nobody is already on and nothing above flags.
    const next = report.next.find(item => item.todoId && !claimsFor(item.todoId).length && !stillTracked.has(item.todoId)
      && !closeIds.has(item.todoId) && !wrongProject.has(item.todoId));
    const runningText = runningFor.has(report.project.id) ? `running ${runningFor.get(report.project.id)}` : '';
    const head = `${report.project.id} ${clip(report.project.name, 24).padEnd(24)} ${String(report.counts.open).padStart(2)} open (${p1} P1) ${runningText.padEnd(11)}`;
    projectRows.push(next ? row(head, next.text, `next: ${next.todoId}`) : `  ${head}`.trimEnd());
  }
  const projectSection = capped(projectRows, CAPS.projects);
  if (quiet) projectSection.push(`  ${quiet} quiet project${quiet === 1 ? '' : 's'} (${quietOpen} open; --all shows them)`);
  const fileOpen = [...todos.values()].filter(home => home.file !== undefined && isOpen(home.todo));
  projectSection.push(`  ${fileOpen.length} file TODO${fileOpen.length === 1 ? '' : 's'} (${fileOpen.filter(home => home.todo.priority === 1).length} P1)`);

  // File questions are recorded context, not necessarily a request for a person.
  const fileQuestions = fileOpen.filter(({ todo }) => todo.openQuestions?.length || todo.tags?.includes('decision'));
  if (fileQuestions.length) {
    projectSection.push(`  File questions or decision tags outside NEEDS YOU: ${fileQuestions.length} · canopytag context --trace ${clip(fileQuestions[0].todo.id, 50)}`);
  }

  // ---- Render ----
  const openCount = [...todos.values()].filter(home => isOpen(home.todo)).length;
  const prAge = input.prsAsOf ? ` · PRs ${age(now.getTime() - input.prsAsOf.getTime())} old` : input.pullRequests ? '' : ' · no PR list';
  const header = `CanopyTag glance · ${input.label} · ${now.toISOString().slice(5, 16).replace('T', ' ')}Z · ${openCount} open TODOs${prAge}`;
  const days = Math.max(1, Math.round((now.getTime() - input.since.getTime()) / DAY));
  const lines = [header];
  const section = (title: string, rows: string[], cap: number) => {
    if (rows.length) lines.push('', `${title} (${rows.length})`, ...capped(rows, cap));
  };
  section('NEEDS YOU', needsYou, CAPS.needs);
  section('RUNNING', running, CAPS.running);
  section(`LANDED ${days}d`, landed, CAPS.landed);
  lines.push('', 'PROJECTS', ...projectSection);
  const counts = [
    [gaps.missing.length, 'cited-but-absent'],
    [gaps.reused.length, 'wrong-project'],
    [gaps.unknownProjects.length, 'unknown projects'],
    [gaps.mergedNotClosed.length, 'merged-not-closed'],
    [gaps.worksOnDone.length, 'works-on-done'],
    [gaps.notFull.length, 'unlinked IDs'],
    [gaps.stale.length, `open >${STALE_DAYS}d`],
  ] as const;
  const shown = counts.filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`);
  const recordLine = shown.length ? `record: ${shown.join(', ')}` : 'record: clean';
  lines.push('', shown.length && !input.audit ? `${recordLine} (--audit lists each)` : recordLine);
  if (input.audit) {
    const list = (label: string, rows: string[]) => lines.push(...capped(rows.map(row => `  [${label}] ${row}`), CAPS.audit));
    list('cited-but-absent', gaps.missing);
    list('wrong-project', gaps.reused);
    list('unknown project', gaps.unknownProjects);
    list('merged-not-closed', gaps.mergedNotClosed);
    list('works-on-done', gaps.worksOnDone);
    list('unlinked ID', gaps.notFull);
    list('open >30d', gaps.stale);
  }
  return { header, needsYou, running, landed, projects: projectSection, gaps, lines };
}
