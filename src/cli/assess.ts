import { parseArgs } from 'node:util';
import path from 'node:path';
import { readAssessment } from '../backend/lib/assessment.js';
import { readCanopy } from '../backend/lib/canopy.js';
import { assess, differingAnswers, reviewAssessment, reviewKinds, sections, taskNamesFile,
  type Assessment, type AssessmentItem, type AssessmentTarget, type ReviewKind } from '../shared/assessment.js';
import type { Canopy } from '../shared/types.js';
import { CORE_OPTIONS, filterFiles, resolveCanopyPath, resolveRepoRoot, truncate, type FileFilters } from './shared.js';

function line(item: AssessmentItem, full: boolean) {
  const body = [item.text, item.detail].filter(Boolean).join(' · ');
  const link = item.file && !body.includes(item.file) ? ' → ' + item.file : '';
  return `  ${item.attention ? '! ' : ''}${item.label} — ${full ? body : truncate(body, 240)}${link} [${item.source}]`;
}

export function formatAssessment(report: Assessment, full = false): string {
  const lines = [`${report.subject} · ${report.context}`];
  if (report.summary) lines.push(full ? report.summary : truncate(report.summary, 260));
  lines.push('Next check — ' + (full ? report.next : truncate(report.next, 300)));
  let shortened = !full && (report.next.length > 300 || (report.summary?.length ?? 0) > 260);
  for (const [key, name] of Object.entries(sections)) {
    const rows = report.items.filter(row => row.section === key);
    if (!rows.length) {
      if (key === 'decisions') lines.push('Decisions — no recorded answer in scope.');
      if (key === 'evidence') lines.push('Evidence — no checks or result receipts in scope.');
      continue;
    }
    lines.push(name);
    let hidden = 0;
    for (const [i, row] of rows.entries()) {
      // Keep conflicting results and decisions visible together, even after
      // a long list of criteria has used up the preview.
      if (!full && i >= 3 && !row.attention && !row.receipt) { hidden++; continue; }
      const text = line(row, full);
      if (!full && text !== line(row, true)) shortened = true;
      lines.push(text);
    }
    if (hidden) { lines.push(`  + ${hidden} more`); shortened = true; }
  }
  lines.push('Release and adoption require separate evidence.');
  if (shortened) lines.push('Use --full or full=true for all records and original wording.');
  return lines.join('\n');
}

export function formatReview(report: Assessment, kind: ReviewKind): string {
  const { question, action, empty, holds, rows, more, remaining } = reviewAssessment(report, kind);
  const clip = (s: string, max: number) => truncate(s.replace(/\s+/g, ' ').trim(), max);
  const preview = (row: AssessmentItem) => {
    const receipt = row.receipt;
    const decision = receipt?.decision;
    const date = (decision?.answeredAt ?? receipt?.recordedAt)?.slice(0, 10);
    const source = receipt ? row.source.split(' · ')[0] : row.source;
    const locator = [clip(source, 72), date].filter(Boolean).join(' · ');
    const body = row.check ? [row.detail, row.text] : [row.text, decision?.words];
    return `[${locator}] ${clip(row.label, 44)} · ${clip(body.filter(Boolean).join(' · '), 128)}`;
  };
  const lines = [`${clip(report.subject, 92)} · ${question}`];
  if (holds.length) lines.push(`HOLD (${holds.length}) ${preview(holds[0])}`);
  if (!rows.length) lines.push(empty);
  for (const row of rows) lines.push(preview(row));
  lines.push(action);
  const hidden = [more && `${more} more relevant`, remaining && `${remaining} other ${remaining === 1 ? 'flag' : 'flags'}`].filter(Boolean);
  lines.push((hidden.length ? hidden.join(' · ') + '. ' : '') + 'Preview only. Omit the review option to see the assessment.');
  return lines.join('\n');
}

export function buildAssessment(canopy: Canopy, target: AssessmentTarget, root: string, full = false, review?: ReviewKind) {
  if (review !== undefined && (!reviewKinds.includes(review) || full)) {
    throw new Error(`Choose one review (${reviewKinds.join(', ')}) without full output.`);
  }
  const report = readAssessment(canopy, target, root);
  return review ? formatReview(report, review) : formatAssessment(report, full);
}

export function compareAssessments(canopy: Canopy, paths: string[], root: string, full = false) {
  if (!paths.length) throw new Error('Supply at least one file to compare.');
  const reports = [...new Set(paths)].map(file => readAssessment(canopy, { file }, root));
  const lines = ['Compare scope first. Authority resolves conflicts only between applicable, current sources.'];
  for (const [question, choices] of differingAnswers(reports)) {
    lines.push(`Different answers to “${question}” — verify scope and dates with the owners.`);
    for (const [choice, sources] of choices) lines.push(`  ${choice} [${[...sources].join(', ')}]`);
  }
  return [...lines, ...reports.map(report => '\n' + formatAssessment(report, full))].join('\n');
}

/** Evidence only. No Git or live claims sweep, no requirement to fill blank ratings. */
export function assessmentHealth(canopy: Canopy, filters: FileFilters, all = false) {
  const entries = filterFiles(Object.entries(canopy.files), filters);
  const paths = new Set(entries.map(([file]) => file));
  const findings = new Map<string, AssessmentItem>();
  function collect(report: Assessment) {
    for (const item of report.items) {
      if (!item.attention) continue;
      findings.set(line(item, true), item);
    }
  }
  // Inspect project tasks once, including tasks with no file link in unfiltered runs.
  const filesOnly = { ...canopy, projects: {} };
  for (const [file] of entries) collect(assess(filesOnly, { file }));
  for (const project of Object.values(canopy.projects ?? {})) {
    for (const task of project.todos ?? []) {
      if (Object.keys(filters).length && ![...paths].some(file => taskNamesFile(task, file))) continue;
      collect(assess(canopy, { project: project.id, todo: task.id }));
    }
  }
  const lines = ['Assessment review · recorded metadata only · check Git and live claims separately'];
  for (const kind of ['hold', 'review', 'gap'] as const) {
    const group = [...findings].filter(([, row]) => row.attention === kind);
    if (group.length) lines.push(`${kind.toUpperCase()} (${group.length})`, ...group.map(([, row]) => line(row, all)));
  }
  if (!findings.size) lines.push('No recorded issues found in scope. Execution and adoption remain unverified.');
  return lines.join('\n');
}

export function repoPath(file: string, root: string) {
  return (path.isAbsolute(file) ? path.relative(root, file) : file).replace(/\\/g, '/').replace(/^\.\//, '');
}

function run() {
  const { values, positionals } = parseArgs({ options: {
    ...CORE_OPTIONS, project: { type: 'string' }, todo: { type: 'string' },
    full: { type: 'boolean' }, json: { type: 'boolean' }, review: { type: 'string' },
  }, allowPositionals: true });
  if (values.help) {
    console.log(`canopytag assess <file> [--todo ID] [--full | --json] [--repo PATH]
canopytag assess --project PRJ-ID --todo ID [--full | --json] [--repo PATH]

Read a file or exact live task, its answers, holds, evidence and next check.
--review validity|clarity|completeness|stability gives one short guided check.
--full includes all records. --json returns the full structured view. Omit --review for either.
For multiple files use compare --assessment. See health --assessment for gaps.`);
    return;
  }
  if (positionals.length > 1) throw new Error('Use compare --assessment for multiple files.');
  const root = resolveRepoRoot(values.repo);
  const target = { file: positionals[0] && repoPath(positionals[0], root), project: values.project, todo: values.todo };
  if (values.json && values.review !== undefined) throw new Error('Omit --review for --json.');
  const canopy = readCanopy(resolveCanopyPath(root));
  console.log(values.json ? JSON.stringify(readAssessment(canopy, target, root), null, 2)
    : buildAssessment(canopy, target, root, values.full, values.review as ReviewKind | undefined));
}

if (process.argv[1]?.endsWith('assess.ts') || process.argv[1]?.endsWith('assess.js')) {
  try { run(); } catch (error) { console.error((error as Error).message); process.exitCode = 1; }
}
