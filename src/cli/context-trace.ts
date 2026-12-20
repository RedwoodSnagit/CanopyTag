import { linkedPullRequests } from '../backend/lib/todos.js';
import type { Canopy, Task } from '../shared/types.js';

const PAGE_CHARS = 1200;
type Home = { task: Task; project?: string; file?: string };
type Basis = 'direct' | 'linked' | 'mention' | 'tag';
type Lead = { basis: Basis; source: string; reason: string; text: string };
type Reference = { ref: string; basis: Exclude<Basis, 'tag'> };

function compact(s: string, width: number) {
  const line = s.replace(/[\x00-\x1f\x7f-\x9f\s]+/gu, ' ').trim();
  return line.length <= width ? line : line.slice(0, width - 1) + '…';
}

function homes(canopy: Canopy): Home[] {
  return [
    ...Object.entries(canopy.projects ?? {}).flatMap(([project, p]) =>
      (p.todos ?? []).map(task => ({ project, task }))),
    ...Object.entries(canopy.files).flatMap(([file, f]) =>
      (f.todos ?? []).map(task => ({ file, task }))),
  ];
}

// Local PR numbers in prose are discovery hints. Do not turn another
// repository's #number, a URL fragment or a task name into a local link.
function mentions(text: string) {
  return [...new Set(text.match(/(?<![\w./#-])#[1-9]\d*(?![\w-])/g) ?? [])];
}

// A reason to widen a single-file lookup, never a verdict about readiness.
export function hasContextLead(canopy: Canopy, file: string) {
  const card = canopy.files[file];
  const tags = new Set(card?.tags ?? []);
  return !!card?.comments?.some(c => c.type !== 'finding') || homes(canopy).some(({ task, file: owner }) => decision(task) && (
    owner === file || referencesFile(task, file) || sharedTag(task, tags)
  ));
}

function referencesFile(t: Task, file: string) {
  return t.sourceComment?.file === file || t.ownedPaths?.includes(file)
    || t.resources?.some(r => (r.kind === 'file' || r.kind === 'documentation') && r.ref === file);
}

function sharedTag(t: Task, tags: Set<string>) {
  return t.tags?.find(tag => tags.has(tag) && !['decision', 'idea', 'review', 'todo'].includes(tag));
}

function decision(task: Task) {
  return task.tags?.includes('decision') || task.openQuestions?.length ||
    task.receipts?.some(r => r.kind === 'decision');
}

function caption(row: Lead) {
  return '[' + row.basis + '] ' + row.source + ' · ' + row.reason + ' — ' + row.text;
}

/** One hop only. In particular, matching a tag never expands the search again. */
export function buildTrace(canopy: Canopy, raw: string, offset = 0, budget = PAGE_CHARS) {
  if (!Number.isSafeInteger(budget) || budget < 500 || budget > 12000) {
    throw new Error('Use a lead budget of 500 to 12000 characters.');
  }
  const seed = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!seed || seed.length > 512 || /[\x00-\x1f\x7f]/.test(seed)) throw new Error('Supply one file, full task ID or #PR.');
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Offset must be a non-negative integer.');
  const all = homes(canopy);
  const roots = all.filter(h => h.task.id === seed || h.task.aliases?.includes(seed));
  const file = Object.hasOwn(canopy.files, seed);
  const pr = /^#[1-9]\d*$/.test(seed);
  if (roots.length > 1 || Number(file) + Number(pr) + Number(roots.length > 0) > 1) {
    throw new Error('Ambiguous reference. Check the owning file or project before following this ID.');
  }
  if (!roots.length && !file && !pr) throw new Error('No exact task or annotated file. Use focus to find a starting point.');
  const root = roots[0];
  const leads: Lead[] = [];
  const references: Reference[] = [{ ref: seed, basis: 'direct' }];
  const prRows = new Map<Lead, Reference>();
  function add(basis: Basis, source: string, reason: string, text: string) {
    const row = { basis, source: compact(source, 140), reason: compact(reason, 90), text: compact(text, 184) };
    leads.push(row);
    return row;
  }
  const label = (h: Home) => h.task.id + ' · ' + (h.project ?? h.file);
  const taskRow = (h: Home, basis: Basis, why: string) =>
    add(basis, label(h), h.task.status + ' · ' + why, h.task.text);
  const tags = new Set(root?.task.tags ?? (file ? canopy.files[seed].tags : []) ?? []);
  const paths = new Set<string>();
  if (file) paths.add(seed);
  if (root?.file) paths.add(root.file);
  const source = root?.task.sourceComment;
  if (source) {
    const comment = canopy.files[source.file]?.comments?.find(c =>
      c.id === source.commentId && c.createdAt === source.createdAt);
    add('linked', source.file, 'source ' + source.commentId,
      comment?.text ?? 'Source missing or identity changed. Verify the original record.');
  }

  function signals(h: Home, basis: Basis) {
    const t = h.task;
    for (const risk of t.residualRisks ?? []) add(basis, label(h), 'risk', risk);
    for (const q of t.openQuestions ?? []) add(basis, label(h), 'recorded question · ' + t.status, q);
    for (const r of [...(t.receipts ?? [])].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))) {
      if (r.kind === 'decision' || r.outcome === 'failed' || r.outcome === 'rejected' || r.residualRisk) {
        const decision = (r as { decision?: { words?: string } }).decision;
        add(basis, label(h), [r.kind, r.outcome, r.recordedAt.slice(0, 10), r.id].join(' '),
          r.residualRisk ? r.residualRisk + ' · ' + r.summary : decision?.words || r.summary);
      }
    }
  }

  if (root) {
    const t = root.task;
    signals(root, 'direct');
    if (t.whyNow) add('direct', label(root), 'why now', t.whyNow);
    const linked = new Set(linkedPullRequests(t));
    for (const ref of new Set([...linked, ...mentions(t.text)])) {
      const basis = linked.has(ref) ? 'linked' : 'mention';
      const row = add(basis, ref, basis === 'linked' ? 'PR resource' : 'PR in text',
        'Check the PR for its latest review and changes.');
      if (ref === row.source) prRows.set(row, { ref, basis });
    }
    for (const path of t.ownedPaths ?? []) paths.add(path);
    for (const r of t.resources ?? []) if (r.kind === 'file' || r.kind === 'documentation') paths.add(r.ref);
    for (const dep of t.dependencies ?? []) {
      const related = all.filter(h => h.task.id === dep.taskId);
      if (related.length === 1) taskRow(related[0], 'linked', dep.type);
      else add('linked', dep.taskId, dep.type, 'Missing or ambiguous task. Check the owning record.');
    }
  }
  for (const path of paths) {
    const card = canopy.files[path];
    if (!card) continue;
    for (const c of [...(card.comments ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
      if (source?.file === path && source.commentId === c.id) continue;
      add('linked', path, [c.type ?? 'note', c.id, c.createdAt.slice(0, 10)].filter(Boolean).join(' '), c.text);
    }
  }
  for (const h of all) {
    if (h === root) continue;
    const t = h.task;
    if (pr) {
      const linked = linkedPullRequests(t).includes(seed);
      if (!linked && !mentions(t.text).includes(seed)) continue;
      const basis = linked ? 'linked' : 'mention';
      taskRow(h, basis, linked ? 'PR resource' : 'PR in text');
      signals(h, basis);
      continue;
    }
    const ownFile = h.file && paths.has(h.file);
    const fileLink = file && referencesFile(t, seed);
    if (ownFile || fileLink) {
      if (fileLink || decision(t) || t.status === 'open' || t.status === 'in_progress') {
        signals(h, 'linked');
        taskRow(h, 'linked', fileLink ? 'references this file' : 'on file');
      }
    } else if (decision(t)) {
      const tag = sharedTag(t, tags);
      if (tag) taskRow(h, 'tag', 'shared tag ' + tag);
    }
  }
  const order: Basis[] = ['direct', 'linked', 'mention', 'tag'];
  leads.sort((a, b) => order.indexOf(a.basis) - order.indexOf(b.basis));
  const subject = root ? compact(label(root) + ' · ' + root.task.status + ' · ' + root.task.text, 220)
    : file ? compact(seed + ' · ' + (canopy.files[seed].summary ?? 'file'), 220) : seed;
  const results: Lead[] = [];
  let chars = 0;
  if (offset > leads.length) throw new Error('Offset exceeds the number of leads.');
  for (const row of leads.slice(offset)) {
    const length = caption(row).length + 1;
    if (chars + length > budget) break;
    const prRef = prRows.get(row);
    if (prRef) references.push(prRef);
    chars += length;
    results.push(row);
  }
  const end = offset + results.length;
  return {
    subject, references, project: root?.project, total: leads.length, offset, results,
    nextOffset: end < leads.length ? end : null,
  };
}

export function formatTrace(report: ReturnType<typeof buildTrace>) {
  const { subject, results, total, nextOffset } = report;
  const lines = [subject];
  lines.push(...results.map(caption));
  if (nextOffset !== null) lines.push((total - nextOffset) + ' more · repeat with --offset ' + nextOffset);
  lines.push('Local map only · ' + total + (total === 1 ? ' lead' : ' leads') +
    ' · verify mentions and tags before acting.');
  return lines.join('\n');
}
