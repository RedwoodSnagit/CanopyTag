import { projectResolver } from './project-ids.js';
import {
  isInactiveTodoStatus, normalizeAuthor, normalizeRelation,
  type ActionReceipt, type Author, type Canopy, type Check, type FileCanopy, type Project,
  type ResourceRef, type Task, type WorkClaim,
} from './types.js';
import { assessLifecycleMarks, currentLocalIsoDay, describeLifecycleAssessment } from './lifecycle.js';
import { resolveProjectTaskReadiness } from './project-tasks.js';

export const sections = {
  decisions: 'Decisions',
  review: 'What to revisit',
  evidence: 'Checks and evidence',
  scope: 'Scope and sources',
  reuse: 'Ideas and observations',
};

export interface AssessmentItem {
  section: keyof typeof sections;
  label: string;
  text: string;
  source: string;
  detail?: string;
  receipt?: ActionReceipt;
  check?: Check;
  file?: string;
  project?: string;
  attention?: 'hold' | 'review' | 'gap';
  next?: string;
}

export interface Assessment {
  target: AssessmentTarget;
  subject: string;
  summary?: string;
  context: string;
  items: AssessmentItem[];
  next: string;
}

export interface AssessmentTarget {
  file?: string;
  project?: string;
  todo?: string;
}

export const reviewKinds = ['validity', 'clarity', 'completeness', 'stability'] as const;
export type ReviewKind = typeof reviewKinds[number];
export const reviewGuides = {
  validity: {
    title: 'Verify a claim',
    question: 'What does the evidence actually establish?',
    action: 'Check the source and revision. Try one counterexample before applying the result elsewhere.',
    empty: 'No scoped result found. Identify the claim and look for a reproducible example.',
  },
  clarity: {
    title: 'Clarify the scope',
    question: 'Where could two readers act differently?',
    action: 'Name one case inside the decision and one outside it. Check the original wording with the responsible role.',
    empty: 'No recorded boundary found. Ask which action the guidance covers.',
  },
  completeness: {
    title: 'Find missing evidence',
    question: 'Which promise still needs a result?',
    action: 'Match each required check to a verdict for this task. Verify release and actual use separately.',
    empty: 'No task criteria or results found. Identify one observable outcome and who can verify it.',
  },
  stability: {
    title: 'Recheck a change',
    question: 'What changed, and which decision depends on it?',
    action: 'Check for later corrections. Revisit the affected step and keep independent evidence in scope.',
    empty: 'No change signal found here. Compare the source with the version used for the decision.',
  },
};

/** One question at a time. A hold always travels with the preview, regardless of topic. */
export function reviewAssessment(report: Assessment, kind: ReviewKind) {
  const holds = report.items.filter(i => i.attention === 'hold');
  const rest = report.items.filter(i => i.attention !== 'hold');
  const evidence = rest.filter(i => i.section === 'evidence');
  const decisions = rest.filter(i => i.section === 'decisions');
  const concerns = rest.filter(i => i.section === 'review');
  const gaps = evidence.filter(i => i.attention);
  const results = evidence.filter(i => i.receipt?.kind === 'validation');
  const candidates = {
    validity: [...evidence.filter(i => i.attention === 'review'), ...results, ...gaps, ...decisions],
    clarity: [...decisions, ...rest.filter(i => i.label === 'Excluded paths' || i.label === 'Open question'),
      ...gaps.filter(i => i.check?.kind === 'subjective'), ...concerns.filter(i => i.label === 'Context question')],
    completeness: [...gaps, ...concerns.filter(i => i.label === 'Completion only' || i.label === 'Unmatched receipt'),
      ...results, ...evidence.filter(i => i.check || i.label === 'Acceptance criterion')],
    stability: concerns.filter(i => i.attention === 'review' && i.label !== 'Open question'),
  }[kind];
  const distinct = [...new Set(candidates)];
  const rows = distinct.slice(0, 2);
  // An unannotated document is a source lookup. Don't imply we inspected its contents.
  const missingCard = !rows.length && concerns.find(i => i.label === 'Unknown scope');
  const remaining = rest.filter(i => i.attention && !rows.includes(i) && i !== missingCard).length;
  if (missingCard) return {
    ...reviewGuides[kind], holds, rows, more: 0, remaining,
    empty: missingCard.text,
    action: 'Read the owner document and follow any later correction directly.',
  };
  return { ...reviewGuides[kind], holds, rows, more: distinct.length - rows.length, remaining };
}

// Exact wording is a review cue. Different scopes can justify different answers.
export function differingAnswers(reports: Assessment[]) {
  const answers = new Map<string, Map<string, Set<string>>>();
  for (const report of reports) {
    for (const row of report.items.filter(i => i.section === 'decisions')) {
      const choices = answers.get(row.label) ?? new Map<string, Set<string>>();
      const sources = choices.get(row.text) ?? new Set<string>();
      sources.add(row.source);
      choices.set(row.text, sources);
      answers.set(row.label, choices);
    }
  }
  return [...answers].filter(([, choices]) => choices.size > 1);
}

interface Observations {
  now?: Date;
  dates?: Map<string, string>;
  claims?: WorkClaim[];
  claimsUnavailable?: boolean;
}

const actor = (value: Author) => {
  const { role, name } = normalizeAuthor(value);
  return name ? `${name} (${role})` : role;
};

const pathOf = (ref: string) => ref.split('#')[0].replace(/\\/g, '/').replace(/^\.\//, '');
const resourcePath = (resource: ResourceRef) =>
  ['file', 'test', 'documentation', 'procedure', 'artifact'].includes(resource.kind)
    ? pathOf(resource.ref) : undefined;

// A project backlink alone never assigns that project's decisions to a file.
export function taskNamesFile(task: Task, file: string): boolean {
  return !!(task.ownedPaths?.some(path => pathOf(path) === file)
    || task.sourceComment?.file === file
    || task.resources?.some(resource => resourcePath(resource) === file)
    || task.receipts?.some(r => r.resources?.some(resource => resourcePath(resource) === file)));
}

function checkText(check: Check) {
  return check.kind === 'objective'
    ? `${check.run} → ${check.pass}${check.scope ? ' · ' + check.scope : ''}`
    : `${check.judge} · ${check.audit} · ${check.principles}`;
}

function exactTask(tasks: Task[] | undefined, id: string): Task {
  const matches = tasks?.filter(t => t.id === id || t.aliases?.includes(id)) ?? [];
  if (matches.length !== 1) throw new Error(`${matches.length ? 'Ambiguous' : 'Unknown'} live TODO ${id} for this owner.`);
  return matches[0];
}

function addReceipt(items: AssessmentItem[], receipt: ActionReceipt, owner: string) {
  const source = `${owner} / ${receipt.id} · ${actor(receipt.actor)} · ${receipt.recordedAt}`;
  const answer = receipt.kind === 'decision' && receipt.decision;
  if (answer) {
    items.push({
      section: 'decisions', label: answer.question, text: answer.choice, source, receipt,
      detail: `“${answer.words}” — ${answer.answeredBy} · ${answer.answeredAt}`,
    });
  } else {
    const concern = receipt.outcome === 'failed' || receipt.outcome === 'rejected';
    items.push({
      section: 'evidence', label: [receipt.check, receipt.kind, receipt.outcome].filter(Boolean).join(' · '),
      text: receipt.summary, source, receipt,
      ...(concern && { attention: 'review', next: 'Check this result against the current revision and any later evidence.' }),
    });
  }
  if (receipt.residualRisk) items.push({
    section: 'review', label: 'Residual risk', text: receipt.residualRisk, source, attention: 'review',
    next: 'Check whether this risk still applies.',
  });
}

function addChecks(items: AssessmentItem[], checks: Check[] = [], source: string, receipts?: ActionReceipt[]) {
  const matched = new Set<ActionReceipt>();
  for (const [index, check] of checks.entries()) {
    const key = check.label || String(index + 1);
    const linked = receipts?.filter(r => r.kind === 'validation' && r.check?.toLowerCase() === key.toLowerCase());
    linked?.forEach(r => matched.add(r));
    const missing = linked?.length === 0;
    const noVerdict = !missing && linked?.every(r => r.outcome === 'recorded');
    const detail = !linked ? 'Shared criterion' : missing ? 'No linked validation'
      : (noVerdict ? 'No verdict · ' : '') + 'Receipts · ' + linked.map(r => r.id).join(', ');
    items.push({
      section: 'evidence', label: `${key} · ${check.kind}`, text: checkText(check), source, check,
      detail,
      ...((missing || noVerdict) && { attention: 'gap', next: check.kind === 'subjective'
        ? `Ask the ${check.judge.replaceAll('-', ' ')} for a review.`
        : noVerdict ? 'A validation was recorded without a verdict. Verify the result.' : 'Find or record the result of this check.' }),
    });
  }
  for (const r of receipts ?? []) {
    if (r.check && !matched.has(r)) items.push({
      section: 'review', label: 'Unmatched receipt', text: `No matching validation for check “${r.check}”.`,
      source: `${source} / ${r.id}`, attention: 'review', next: 'Verify the check identity before using this receipt.',
    });
  }
}

function addFileWarnings(items: AssessmentItem[], path: string, card: FileCanopy, day: string) {
  if (card.status && ['superseded', 'archived', 'deprecated'].includes(card.status)) {
    items.push({ section: 'review', label: 'Historical source', text: `${path} is ${card.status}.`, source: path,
      attention: 'review', next: 'Find the current source before applying this guidance.' });
  }
  for (const mark of assessLifecycleMarks(card.lifecycleMarks, day)) {
    if (mark.state === 'resolved') continue;
    items.push({ section: 'review', label: 'Lifecycle', text: describeLifecycleAssessment(mark), source: path,
      file: mark.mark?.supersededBy?.[0], attention: 'review',
      next: mark.mark?.type === 'superseded' ? 'Check the successor before reusing this source.' : 'Check the recorded limit before relying on this source.' });
  }
}

/** Read-only projection. No ratings, inferred approvals, or persisted assessment state. */
export function assess(canopy: Canopy, target: AssessmentTarget, observations: Observations = {}): Assessment {
  const { file, todo } = target;
  const project = target.project && projectResolver(canopy)(target.project);
  if ([file, project, todo].some(v => v !== undefined && !v.trim()) || Boolean(file) === Boolean(project) || (project && !todo)) {
    throw new Error('Choose a file, a file with a TODO, or a project ID with a TODO.');
  }
  const now = observations.now ?? new Date();
  const day = currentLocalIsoDay(now);
  const items: AssessmentItem[] = [];
  const projects = Object.values(canopy.projects ?? {});
  const card = file && Object.hasOwn(canopy.files, file) ? canopy.files[file] : undefined;
  const subject = [file || project, todo].filter(Boolean).join(' / ');
  let summary = card?.summary;
  let context = card ? [card.authorityLevel ?? 'Authority unset', card.status ?? 'Status unset'].join(' · ') : 'No file card';
  const scope = (label: string, text: string, source: string, link?: string) =>
    items.push({ section: 'scope', label, text, source, file: link });
  const question = (text: string, source: string, inherited = false) =>
    items.push({ section: 'review', label: inherited ? 'Context question' : 'Open question', text, source,
      ...(!inherited && { attention: 'review', next: 'Check for an owner answer and reconcile the open question.' }) });
  const seenWarnings = new Set<string>();
  function warnings(path: string, governedTask?: string) {
    if (!Object.hasOwn(canopy.files, path)) return;
    if (governedTask && (['superseded', 'archived', 'deprecated'].includes(canopy.files[path].status ?? '')
      || assessLifecycleMarks(canopy.files[path].lifecycleMarks, day).some(m => m.state !== 'resolved'
        && (m.mark?.type === 'superseded' || m.state === 'expired')))) {
      items.push({ section: 'review', label: 'Governing source needs review', source: governedTask, file: path,
        text: `${governedTask} cites ${path}.`, attention: 'review', next: 'Check which version governs this task.' });
    }
    if (seenWarnings.has(path)) return;
    seenWarnings.add(path);
    addFileWarnings(items, path, canopy.files[path], day);
  }
  function resource(ref: ResourceRef, source: string) {
    const path = resourcePath(ref);
    scope(`${ref.role.replaceAll('_', ' ')} · ${ref.kind}`, [ref.label, ref.ref].filter(Boolean).join(' · '), source, path);
    if (path && ref.role === 'governs') warnings(path, source);
  }
  function addTask(task: Task, owner: string, parent?: Project) {
    const source = `${owner} / ${task.id}`;
    const inactive = isInactiveTodoStatus(task.status);
    if (todo) {
      summary = task.text;
      context = [parent?.name ?? context, task.status.replaceAll('_', ' ')].join(' · ');
    }
    items.push({
      section: inactive ? 'reuse' : 'scope', label: `Task · ${task.status.replaceAll('_', ' ')}`,
      text: task.text, source, project: parent?.id,
      detail: task.owners?.map(actor).join(', '),
      ...(!inactive && { next: 'Review the open task and how to verify it.' }),
    });
    if (task.whyNow) scope('Reason', task.whyNow, source);
    if (task.brief) scope('Brief', task.brief, source);
    if (task.ownedPaths?.length) scope('Owned paths', task.ownedPaths.join(', '), source);
    if (task.excludedPaths?.length) scope('Excluded paths', task.excludedPaths.join(', '), source);
    // Active project questions come from readiness below, once, with their actual scope.
    if (!parent || inactive) for (const q of task.openQuestions ?? []) question(q, source);
    for (const risk of task.residualRisks ?? []) items.push({ section: 'review', label: 'Residual risk',
      text: risk, source, attention: 'review', next: 'Revisit this assumption with the owner.' });
    for (const dep of task.dependencies ?? []) scope(dep.type.replaceAll('_', ' '),
      [dep.taskId, dep.reason].filter(Boolean).join(' · '), source);
    for (const ref of task.resources ?? []) resource(ref, source);
    for (const text of task.acceptance ?? []) items.push({ section: 'evidence', label: 'Acceptance criterion', text, source });
    addChecks(items, task.checks, source, task.receipts ?? []);
    for (const receipt of task.receipts ?? []) {
      addReceipt(items, receipt, source);
      for (const ref of receipt.resources ?? []) resource(ref, `${source} / ${receipt.id}`);
    }
    if (task.status === 'done' && !task.receipts?.length) items.push({
      section: 'review', label: 'Completion only', text: 'No receipt on this completed task.', source,
      attention: 'gap', next: 'Locate the result before claiming completion beyond the task.',
    });
    const ref = task.sourceComment;
    if (ref && ref.file !== file) {
      const notes = canopy.files[ref.file]?.comments?.filter(c => c.id === ref.commentId && c.createdAt === ref.createdAt) ?? [];
      const note = notes.length === 1 ? notes[0] : undefined;
      items.push({ section: 'reuse', label: 'Original observation', text: note?.text ?? 'Original comment unavailable or ambiguous.',
        source: `${ref.file}#${ref.commentId}`, detail: note && actor(note.author), file: ref.file });
    }
  }

  if (file) {
    warnings(file);
    for (const claim of observations.claims ?? []) {
      if (claim.state !== 'active' || !(Date.parse(claim.expiresAt) > now.getTime())) continue;
      if (!(claim.todo?.file === file && (!todo || claim.todo.id === todo))
        && !claim.paths.some(p => p.path === file || (p.kind === 'directory' && file.startsWith(p.path + '/')))) continue;
      items.push({ section: 'review', label: claim.exclusive ? 'Exclusive claim' : 'Shared claim',
        text: `${claim.owner} · ${claim.summary} · until ${claim.expiresAt}`, source: claim.id,
        attention: 'hold', next: 'Coordinate with the claimant before editing.' });
    }
    if (!card) items.push({ section: 'review', label: 'Unknown scope', text: 'No authored card for this path.', source: file,
      attention: 'gap', next: 'Verify the path and look for the owning source.' });
    const feature = card?.featureId && canopy.features[card.featureId];
    if (feature) {
      scope('Feature', [feature.name, feature.owners?.map(actor).join(', ')].filter(Boolean).join(' · '), file, feature.canonicalFile);
      if (feature.brief) scope('Brief', feature.brief, feature.name);
      for (const q of feature.openQuestions ?? []) question(q, feature.name, true);
      addChecks(items, feature.checks, feature.name);
    }
    const reviewed = card?.lastReviewed?.slice(0, 10);
    if (card) scope('Annotation review', reviewed ?? 'Unknown', file);
    const paths = new Set([file]);
    for (const link of (card?.relatedFiles ?? []).map(normalizeRelation)) {
      scope(link.relation ?? 'Related source', link.path, file, link.path);
      if ((link.closeness ?? 3) >= 4) paths.add(link.path);
    }
    for (const path of paths) {
      const changed = observations.dates?.get(path)?.slice(0, 10);
      if (reviewed && changed && changed > reviewed) items.push({
        section: 'review', label: path === file ? 'File changed' : 'Related file changed',
        text: `${path} changed ${changed} after annotation review on ${reviewed}.`, source: file, file: path,
        attention: 'review', next: 'Check whether the change affects the annotation.',
      });
    }
    for (const note of card?.comments ?? []) items.push({
      section: note.type === 'bug' || note.type === 'finding' ? 'review' : 'reuse',
      label: note.type ?? 'Note', text: note.text, source: `${file}${note.id ? '#' + note.id : ''} · ${actor(note.author)} · ${note.createdAt}`,
    });
    for (const task of todo ? [exactTask(card?.todos, todo)] : card?.todos ?? []) addTask(task, file);
  }

  if (project && projects.filter(p => p.id === project).length !== 1) throw new Error(`Unknown or ambiguous project ${project}.`);
  for (const parent of projects) {
    if (project && project !== parent.id) continue;
    const tasks = project ? [exactTask(parent.todos, todo!)] :
      todo ? [] : (parent.todos ?? []).filter(task => taskNamesFile(task, file!));
    if (!project && !tasks.length && !parent.files?.includes(file!)) continue;
    const source = parent.id;
    items.push({ section: 'scope', label: `Project · ${parent.status}`, text: parent.name,
      detail: parent.stateLine?.outcome ?? parent.description, source, project: source });
    if (parent.status === 'paused' || parent.stateLine?.health === 'waiting_on_human') items.push({
      section: 'review', label: parent.status === 'paused' ? 'Project paused' : 'Waiting on a human',
      text: parent.name, source, project: source, attention: 'hold', next: 'Confirm the project hold with its owner before proceeding.',
    });
    for (const q of parent.openQuestions ?? []) question(q, source, true);
    if (!tasks.length) continue;
    if (parent.brief) scope('Project brief', parent.brief, source);
    addChecks(items, parent.checks, source);
    const readiness = resolveProjectTaskReadiness(parent, observations.claims, now);
    for (const task of tasks) {
      addTask(task, parent.id, parent);
      if (isInactiveTodoStatus(task.status)) continue;
      for (const blocker of readiness.find(r => r.taskId === task.id)?.blockers ?? []) {
        const owner = `${source} / ${task.id}`;
        const decision = blocker.kind === 'decision';
        items.push({ section: 'review', label: decision ? 'Open question' : blocker.kind, text: blocker.message, source: owner,
          attention: 'hold', next: decision ? `Resolve the open question on ${owner} before proceeding with that task.`
            : blocker.kind === 'claim' ? 'Coordinate with the claimant before editing.' : 'Resolve the task dependency before proceeding.' });
      }
    }
  }
  if (observations.claimsUnavailable) items.push({ section: 'review', label: 'Coordination unknown',
    text: 'Local claims could not be read.', source: subject, attention: 'review', next: 'Check active work before editing.' });

  const next = items.find(item => item.attention === 'hold')
    ?? items.find(item => item.section === 'evidence' && item.attention === 'review')
    ?? items.find(item => item.attention === 'review')
    ?? items.find(item => item.attention === 'gap')
    ?? items.find(item => item.next);
  return {
    target, subject, summary, context, items,
    next: next ? `${next.next} ${next.check?.kind === 'subjective' ? next.check.audit : next.text}`
      : 'Verify the intended use against the current owner and revision.',
  };
}
