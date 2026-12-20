import { LEGACY_LONG_X_ID, TRACKABLE_RECORD_ID } from './record-id.js';

/**
 * Record links written in a pull request description. Two line kinds count:
 *
 *   Tracks: RT-022, RT-023 · PRJ-002   the change works on these records and
 *                                      leaves their status alone
 *   Closes: RT-022                     merging the change finishes RT-022
 *
 * The pull request that does the work closes its own TODO on its branch, so
 * it flips on merge. Applying the text is the audit and repair path, with one
 * rule for every TODO, file or project: an open TODO named on either line
 * gets the pull request as an `implements` receipt, and a merged `Closes:`
 * whose TODO is still open marks it done. A done TODO is never written to: a PR that names
 * one is reported, so a person can reopen it or open a follow-up. Project
 * IDs only group the PR; an unknown or ambiguous ID is reported, never
 * guessed.
 *
 * The text is the input, so any Git host works: pass the description however
 * it was fetched. A line starts with the keyword (after list or quote marks
 * and bold), so prose such as "this closes: nothing" does not count. A part
 * qualified with another repository's name ("CanopyTag PRJ-002") is skipped,
 * since IDs are per repository. HTML comments are ignored, so an untouched
 * template line does not count.
 */
export interface PullRequestLinks {
  /** IDs the change finishes when it merges. */
  closes: string[];
  /** IDs the change relates to without finishing; an ID that is also closed is listed only in closes. */
  tracks: string[];
  /**
   * ID-shaped parts that are not full IDs: a short prefix, or the earlier
   * 20-character form. A saved reference must be a full ID, so these are
   * reported and never matched against a TODO.
   */
  notFull: string[];
  /**
   * ID-shaped tokens inside a part that is not a bare ID, such as
   * "RT-101, RT-102 and RT-103" or "RT-104 / PRJ-004". Reported, never
   * linked: guessing from prose can link the wrong record.
   */
  unparsed: string[];
  /** Parts that would be IDs in capitals, such as "rt-022". Reported, never matched. */
  lowercase: string[];
}

/** An X-form ID of the wrong length, such as a prefix: reported as "not a full ID". */
const X_FORM = /^[A-Z][A-Z0-9]*-X[0-9A-F]+$/;
/**
 * A hand-named record ID, such as RELEASE-BRIDGE or WEB-GPS-HOLDS. CanopyTag
 * mints only the X form, but records may hold other IDs; the record decides
 * whether one exists.
 */
const NAMED_ID = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/;
/** An ID-shaped token anywhere in text. */
const ID_TOKEN = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+\b/g;
/** A part qualified with another repository's name, such as "CanopyTag PRJ-002": skipped. */
const QUALIFIED = /^[A-Za-z][\w.-]*\s+[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/;
/**
 * The export that covers every open pull request, however old, plus those
 * merged since a date. gh pr list returns 30 unless given --limit.
 */
export const PR_EXPORT_HELP = `gh pr list --state open --limit 1000 --json number,title,state,isDraft,url,body,mergedAt > prs-open.json
gh pr list --state merged --search "merged:>=YYYY-MM-DD" --limit 1000 --json number,title,state,isDraft,url,body,mergedAt > prs-merged.json`;

/** A part that starts with an ID and a parenthesised note, such as "PRJ-003 (launch polish)". */
const ID_THEN_NOTE = /^([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\s*\((.*)$/;

const LINK_LINE = /^[ \t>-]*\**(Tracks|Closes):\**[ \t]*(.+)$/gim;

interface LinkSinks { notFull: Set<string>; unparsed: Set<string>; lowercase: Set<string> }

function idsIn(list: string, sinks?: LinkSinks): string[] {
  const ids: string[] = [];
  const take = (id: string) => {
    if (TRACKABLE_RECORD_ID.test(id)) ids.push(id);
    else if (X_FORM.test(id)) sinks?.notFull.add(id);
    else if (NAMED_ID.test(id)) ids.push(id);
    else return false;
    return true;
  };
  for (const part of list.split(/[·,;|]/)) {
    const id = part.trim().replace(/^[*`_]+|[*`_.]+$/g, '');
    if (!id || take(id)) continue;
    if (id !== id.toUpperCase() && /^[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+$/.test(id) && NAMED_ID.test(id.toUpperCase())) {
      sinks?.lowercase.add(id);
      continue;
    }
    if (QUALIFIED.test(id)) continue;
    const noted = ID_THEN_NOTE.exec(id);
    if (noted && take(noted[1])) {
      for (const token of noted[2].match(ID_TOKEN) ?? []) sinks?.unparsed.add(token);
      continue;
    }
    for (const token of id.match(ID_TOKEN) ?? []) sinks?.unparsed.add(token);
  }
  return ids;
}

export function parsePullRequestLinks(body: string): PullRequestLinks {
  const text = body.replace(/<!--[\s\S]*?-->/g, '');
  const closes = new Set<string>();
  const tracks = new Set<string>();
  const sinks: LinkSinks = { notFull: new Set(), unparsed: new Set(), lowercase: new Set() };
  for (const match of text.matchAll(LINK_LINE)) {
    const target = match[1].toLowerCase() === 'closes' ? closes : tracks;
    for (const id of idsIn(match[2], sinks)) target.add(id);
  }
  return {
    closes: [...closes], tracks: [...tracks].filter(id => !closes.has(id)), notFull: [...sinks.notFull],
    unparsed: [...sinks.unparsed].filter(id => !closes.has(id) && !tracks.has(id)), lowercase: [...sinks.lowercase],
  };
}

/** IDs named by `Tracks:` lines only, in first-seen order. */
export function parseTracks(body: string): string[] {
  const text = body.replace(/<!--[\s\S]*?-->/g, '');
  const ids: string[] = [];
  for (const match of text.matchAll(LINK_LINE)) {
    if (match[1].toLowerCase() === 'tracks') ids.push(...idsIn(match[2]));
  }
  return [...new Set(ids)];
}

/** One pull request to apply: its reference, description, and whether it has merged. */
export interface PullRequestText {
  ref: string;
  body: string;
  merged: boolean;
  /** When it merged, if known: a pull request that merged before its TODO closed is history, not news. */
  mergedAt?: string;
  /** Closed without merging: nothing is linked or closed. */
  closed?: boolean;
}

/**
 * True when a TODO lives in a project, the pull request names at least one
 * project, and none of them is the TODO's. Then the citation is wrong, often
 * a numbered ID reused on another branch, and nothing is written. File TODOs
 * never count. Shared by from-pr and the glance so the rules cannot drift.
 */
export function wrongProjectFor(home: string | undefined, prProjects: readonly string[]): boolean {
  return home !== undefined && prProjects.length > 0 && !prProjects.includes(home);
}

/** True when a pull request merged at or before its TODO was completed: it is part of the history. */
export function mergedBeforeDone(mergedAt: string | undefined, completedAt: string | undefined): boolean {
  if (!mergedAt || !completedAt) return false;
  const merged = Date.parse(mergedAt);
  const completed = Date.parse(completedAt);
  return Number.isFinite(merged) && Number.isFinite(completed) && merged <= completed;
}

export type PullRequestActionKind =
  | 'close'          // merged and named on a Closes: line, still open: repair, mark done with the PR as receipt
  | 'link'           // open, named on a Tracks: line or on Closes: before merge: record the PR as a receipt
  | 'unchanged'      // already links this PR
  | 'done'           // already done and does not link this PR: no write; reopen it or open a follow-up
  | 'missing'        // no live TODO has this ID
  | 'ambiguous'      // the ID is in more than one place
  | 'not-full-id'    // a prefix or the earlier 20-character form: never matched, a saved reference is a full ID
  | 'unparsed'       // an ID in prose or in small letters: reported, never linked
  | 'wrong-project'  // the TODO is in a project the pull request does not name: no write
  | 'closed-unmerged' // the pull request was closed without merging: nothing is linked
  | 'not-a-todo';    // a project ID on a Closes: line; projects are not closed by a merge

export interface PullRequestAction {
  kind: PullRequestActionKind;
  id: string;
  pr: string;
  /** Where the TODO lives, when found. */
  file?: string;
  projectId?: string;
  note?: string;
}

interface TodoPlace { file?: string; projectId?: string }

/** The reminder for an open pull request that finishes a TODO it has not closed on its branch yet. */
export function closeOnBranchNote(pr: string, id: string): string {
  return `close it on that branch: canopytag todo done ${id} --receipt "${pr}"`;
}

/** The report for a pull request that names a TODO already done by other work. */
export function worksOnDoneNote(pr: string, id: string): string {
  return `${pr} works on done ${id}: reopen it or open a follow-up`;
}
interface PlannedTodo { status: string; completedAt?: string; receipts?: Array<{ resources?: Array<{ kind: string; ref: string }> }>; resources?: Array<{ kind: string; ref: string }> }

/**
 * What applying pull request descriptions would do to TODOs. Pure: the
 * caller looks TODOs up and writes. File and project TODOs follow the same
 * rule.
 */
export function planPullRequestActions(
  prs: PullRequestText[],
  locate: (id: string) => Array<TodoPlace & { todo: PlannedTodo }>,
  isProjectId: (id: string) => boolean,
  resolveProject: (id: string) => string = id => id,
): PullRequestAction[] {
  const actions: PullRequestAction[] = [];
  for (const pr of prs) {
    const links = parsePullRequestLinks(pr.body);
    if (pr.closed && !pr.merged) {
      actions.push({ kind: 'closed-unmerged', id: '-', pr: pr.ref, note: `${pr.ref} was closed without merging; nothing is linked` });
      continue;
    }
    for (const id of links.unparsed) {
      // Suggest the line that would link it: with the TODO's own project when
      // the record has one, never a made-up one.
      const places = isProjectId(id) ? [] : locate(id);
      const home = places.length === 1 ? places[0].projectId : undefined;
      const line = `Tracks: ${id}${home ? ` · ${home}` : ''}`;
      actions.push({ kind: 'unparsed', id, pr: pr.ref, note: `${pr.ref} mentions ${id} in prose; to link it, list it as its own part, such as "${line}"` });
    }
    for (const id of links.lowercase) {
      actions.push({ kind: 'unparsed', id, pr: pr.ref, note: `${pr.ref} names ${id}; write IDs in capitals` });
    }
    const prProjects = [...links.closes, ...links.tracks].filter(isProjectId).map(resolveProject);
    for (const id of links.notFull) {
      const short = LEGACY_LONG_X_ID.exec(id)?.[1];
      const note = short
        ? `${pr.ref} names ${id}, the earlier 20-character form; once the record is renamed (canopytag doctor lists it), write ${short}`
        : `${pr.ref} names ${id}, which is not a full ID; write the full ID`;
      actions.push({ kind: 'not-full-id', id, pr: pr.ref, note });
    }
    const wanted = [
      ...links.closes.map(id => ({ id, closing: true })),
      ...links.tracks.map(id => ({ id, closing: false })),
    ];
    for (const { id, closing } of wanted) {
      if (isProjectId(id)) {
        if (closing) actions.push({ kind: 'not-a-todo', id, pr: pr.ref, note: 'projects are not closed by a merge' });
        continue;
      }
      const places = locate(id);
      if (places.length === 0) {
        actions.push({ kind: 'missing', id, pr: pr.ref, note: `${pr.ref} names ${id}, which no live TODO has` });
        continue;
      }
      if (places.length > 1) {
        actions.push({ kind: 'ambiguous', id, pr: pr.ref, note: `${id} is in ${places.length} places` });
        continue;
      }
      const [{ todo, file, projectId }] = places;
      const where = { ...(file !== undefined ? { file } : {}), ...(projectId !== undefined ? { projectId } : {}) };
      if (wrongProjectFor(projectId, prProjects)) {
        actions.push({
          kind: 'wrong-project', id, pr: pr.ref, ...where,
          note: `${pr.ref} cites ${id} under ${prProjects.join(', ')}; the record has it in ${projectId}`,
        });
        continue;
      }
      const linksPr = [...(todo.resources ?? []), ...(todo.receipts ?? []).flatMap(receipt => receipt.resources ?? [])]
        .some(resource => resource.kind === 'pull_request' && resource.ref === pr.ref);
      const done = todo.status === 'done';
      if (done && !linksPr && pr.merged && mergedBeforeDone(pr.mergedAt, todo.completedAt)) {
        actions.push({ kind: 'unchanged', id, pr: pr.ref, ...where, note: 'merged before the TODO closed' });
      } else if (done && !linksPr) {
        actions.push({ kind: 'done', id, pr: pr.ref, ...where, note: worksOnDoneNote(pr.ref, id) });
      } else if (closing && pr.merged && !done) {
        actions.push({ kind: 'close', id, pr: pr.ref, ...where });
      } else if (!linksPr) {
        actions.push({
          kind: 'link', id, pr: pr.ref, ...where,
          ...(closing && !pr.merged ? { note: closeOnBranchNote(pr.ref, id) } : {}),
        });
      } else {
        actions.push({
          kind: 'unchanged', id, pr: pr.ref, ...where,
          note: done ? 'already done' : 'already links this pull request',
        });
      }
    }
  }
  return actions;
}
