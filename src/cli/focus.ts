import { parseArgs } from 'node:util';
import { readCanopy } from '../backend/lib/canopy.js';
import { trackCanopyQueries } from '../backend/lib/analytics.js';
import { rankFocusMatches } from '../shared/catalogue-search.js';
import { assessLifecycleMarks, currentLocalIsoDay, describeLifecycleAssessment } from '../shared/lifecycle.js';
import type { Canopy, FileCanopy } from '../shared/types.js';
import {
  collectFreshnessPaths, CORE_OPTIONS, fetchGitDates, freshnessLabel, getFreshnessStatus,
  resolveCanopyPath, resolveRepoRoot, truncate,
} from './shared.js';

export const MAX_FOCUS_PATHS = 10_000;
export const MAX_FOCUS_LIMIT = 100;
export const FOCUS_PAGE_CHARS = 2400;
const MAX_BYTES = 2 * 1024 * 1024;

interface FocusOptions {
  // An explicitly empty list is a source search with no hits.
  paths?: string[];
  offset?: number;
  limit?: number;
  repoRoot?: string;
}

function relativePath(raw: string): string {
  const value = raw.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (!value.trim() || value.startsWith('/') || /[:\x00-\x1f\x7f]/.test(value)
      || value.split('/').some(part => !part || part === '..' || part === '.')) {
    throw new Error('Expected repo-relative filenames only. Use rg -l or git grep -l from the repo root.');
  }
  return value;
}

function oneLine(text: string, max: number): string {
  return truncate(text.replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim(), max);
}

function warnings(card: FileCanopy, day: string): string[] {
  const active = assessLifecycleMarks(card.lifecycleMarks, day).filter(a => a.state !== 'resolved');
  const lines = active.slice(0, 2).map(item => {
    const description = describeLifecycleAssessment({
      ...item, mark: item.mark && { ...item.mark, supersededBy: undefined },
    });
    const successor = item.mark?.supersededBy?.[0];
    return oneLine(description, 110) + (successor ? ' → ' + oneLine(successor, 120) : '');
  });
  if (active.length > 2) lines.push('More lifecycle warnings in context.');
  return lines;
}

interface FocusRow {
  path: string;
  annotated: boolean;
  fields: string[];
  terms: string[];
  summary: string;
  status?: FileCanopy['status'];
  authority?: FileCanopy['authorityLevel'];
  review?: string;
  warnings: string[];
}

function caption(row: FocusRow, rank: number, matched: number): string {
  const labels = [
    !row.annotated && 'no card',
    row.status && row.status !== 'active' && row.status,
    row.authority,
    row.review === 'Review Drift' && 'review drift',
    row.review === 'Unknown' && 'review unknown',
    matched > 0 && !row.fields.length && 'source hit only',
  ].filter(Boolean);
  const label = labels.length ? ' [' + labels.join(', ') + ']' : '';
  const summary = row.summary ? ' — ' + row.summary : '';
  const alerts = row.warnings.map(text => '\n   ! ' + text).join('');
  return rank + '. ' + row.path + label + summary + alerts;
}

export function buildFocus(canopy: Canopy, question: string, options: FocusOptions = {}) {
  if (!question.trim()) throw new Error('Supply a question or search term.');
  const { offset = 0, limit = MAX_FOCUS_LIMIT } = options;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_FOCUS_LIMIT) {
    throw new Error('Limit must be an integer from 1 to ' + MAX_FOCUS_LIMIT + '.');
  }
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Offset must be a non-negative integer.');
  if (options.paths && (options.paths.length > MAX_FOCUS_PATHS ||
      options.paths.reduce((n, p) => n + Buffer.byteLength(p), 0) > MAX_BYTES)) {
    throw new Error('Too many input paths. Narrow the source search first.');
  }

  const day = currentLocalIsoDay();
  const supplied = options.paths === undefined ? undefined : [...new Set(options.paths.map(relativePath))].sort();
  const cards = new Map(Object.entries(canopy.files));
  const files = supplied === undefined ? canopy.files :
    Object.fromEntries(supplied.map(file => [file, cards.get(file) ?? {}]));
  const hits = rankFocusMatches({ ...canopy, files }, question, day, supplied !== undefined);
  const byPath = new Map(hits.map(hit => [hit.path, hit]));
  // Keep even a completely unlabelled source match reachable. Never expand
  // to a neighbour outside the supplied set or use quality as relevance.
  const ordered = [...byPath.keys(), ...(supplied ?? []).filter(file => !byPath.has(file))];
  const results: FocusRow[] = [];
  const dates = new Map<string, string>();
  const checked = new Set<string>();
  let chars = 0;
  for (const file of ordered.slice(offset, offset + limit)) {
    const hit = byPath.get(file);
    const card = cards.get(file);
    if (options.repoRoot && card?.lastReviewed) {
      const missing = collectFreshnessPaths([[file, card]]).filter(p => !checked.has(p));
      for (const p of missing) checked.add(p);
      for (const [p, date] of fetchGitDates(options.repoRoot, missing)) dates.set(p, date);
    }
    const row: FocusRow = {
      path: file,
      annotated: !!card,
      fields: hit?.matchedFields ?? [],
      terms: hit?.matchedTerms.slice(0, 4).map(term => oneLine(term, 36)) ?? [],
      summary: oneLine(card?.summary || card?.title || '', 160),
      status: card?.status,
      authority: card?.authorityLevel,
      review: card ? freshnessLabel(getFreshnessStatus(file, card, dates)) : undefined,
      warnings: card ? warnings(card, day) : [],
    };
    // Explicit file counts override the automatic text budget. Keep the
    // same boundaries in JSON and MCP, and never split a warning from its row.
    chars += caption(row, offset + results.length + 1, hits.length).length + 1;
    if (options.limit === undefined && results.length && chars > FOCUS_PAGE_CHARS) break;
    results.push(row);
  }
  const end = offset + results.length;
  return {
    scope: supplied === undefined ? 'catalogue' : 'supplied',
    total: ordered.length,
    matched: hits.length,
    unannotated: supplied?.filter(file => !cards.has(file)).length ?? 0,
    offset,
    nextOffset: end < ordered.length ? end : null,
    results,
  };
}

export function formatFocus(report: ReturnType<typeof buildFocus>): string {
  const { scope, total, matched, unannotated, results, offset, nextOffset } = report;
  if (!total) return scope === 'supplied'
    ? 'No paths supplied. Check the source search or omit --stdin to search the catalogue.'
    : 'No catalogue matches. Try a shorter term or pass paths from rg -l with --stdin.';
  const header = scope === 'supplied'
    ? total + ' paths · ' + matched + ' with matching terms · ' + unannotated + ' without cards'
    : total + ' catalogue matches';
  const lines = [header];
  if (!matched) lines.push('No path or card matches the question. Showing source hits in path order.');
  if (!results.length) lines.push('No paths at this offset.');
  results.forEach((row, i) => lines.push(caption(row, offset + i + 1, matched)));
  if (nextOffset !== null) lines.push((total - nextOffset) + ' more · repeat with --offset ' + nextOffset);
  return lines.join('\n');
}

async function readPaths(nul: boolean): Promise<string[]> {
  if (process.stdin.isTTY) throw new Error('Pipe filenames from rg -l or git grep -l to --stdin.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('Path input exceeds 2 MiB. Narrow the source search first.');
    chunks.push(chunk);
  }
  const data = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  if (nul && data && !data.endsWith('\0')) throw new Error('Use rg -l -0 for NUL-delimited paths.');
  return data.split(nul ? '\0' : /\r?\n/).filter(Boolean);
}

async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      ...CORE_OPTIONS, stdin: { type: 'boolean' }, null: { type: 'boolean' }, json: { type: 'boolean' },
      limit: { type: 'string' }, offset: { type: 'string' },
    },
  });
  if (values.help) {
    console.log('canopytag focus "question" [--stdin [--null]] [--limit N] [--offset 0] [--json] [--repo path]\n' +
      'Rank catalogue matches or only the filenames supplied on stdin (rg -l or git grep -l).\n' +
      'Run from the repository root. Use --null with rg -l -0. Default 2,400 caption characters. --limit 1–100 overrides it. Inputs up to 10,000 paths and 2 MiB.');
    return;
  }
  if (values.null && !values.stdin) throw new Error('--null requires --stdin.');
  const repoRoot = resolveRepoRoot(values.repo);
  const paths = values.stdin ? await readPaths(!!values.null) : undefined;
  const report = buildFocus(readCanopy(resolveCanopyPath(repoRoot)), positionals.join(' '), {
    repoRoot, paths,
    limit: values.limit === undefined ? undefined : Number(values.limit),
    offset: values.offset === undefined ? undefined : Number(values.offset),
  });
  trackCanopyQueries(repoRoot, report.results.filter(row => row.annotated).map(row => row.path));
  console.log(values.json ? JSON.stringify(report) : formatFocus(report));
}

if (/[/\\]focus\.[tj]s$/.test(process.argv[1] ?? '')) {
  run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
