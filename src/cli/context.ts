#!/usr/bin/env node
/**
 * canopytag context — compact context block for agent prompt injection
 *
 * Usage:
 *   canopytag context src/cli/health.ts          # context for a single file
 *   canopytag context --feature cli-tools         # context for a feature
 *   canopytag context --feature cli-tools --depth 3  # include connections at depth
 */

import { buildTrace, formatTrace, hasContextLead } from './context-trace.js';
import { parseArgs } from 'node:util';
import { readCanopy } from '../backend/lib/canopy.js';
import { trackCanopyQueries } from '../backend/lib/analytics.js';
import { normalizeAuthor, normalizeRelation } from '../shared/types.js';
import type {
  Author, Canopy, DirectorySummary, Feature, FileCanopy, AuthorityLevel, RelationType, FileRelation,
} from '../shared/types.js';
import { briefedLines } from '../shared/briefs.js';
import {
  assessLifecycleMarks,
  currentLocalIsoDay,
  describeLifecycleAssessment,
} from '../shared/lifecycle.js';
import {
  resolveCanopyPath, resolveRepoRoot, truncate, authorityScore, hasUnreviewedScores,
  CORE_OPTIONS,
  filterFiles, isSurprising, fetchGitDates, collectFreshnessPaths, getFreshnessStatus, freshnessLabel,
} from './shared.js';
import { buildProjectDetail } from './projects.js';

// ---- Per-dimension expected minimums by authority level ----
// A spec with completeness=2 is a warning. A guideline with completeness=2 is fine.

const DIMENSION_MINIMUMS: Record<AuthorityLevel, number> = {
  idea:          0,
  blueprint:     1,
  guideline:     2,
  specification: 3,
  standard:      4,
};

const DIMENSION_NAMES = ['validity', 'clarity', 'completeness', 'stability'] as const;
type DimensionName = typeof DIMENSION_NAMES[number];

export interface DimensionWarning {
  dimension: DimensionName;
  score: number;
  minimum: number;
}

export function getDimensionWarnings(fc: FileCanopy): DimensionWarning[] {
  if (!fc.authorityLevel) return [];
  const min = DIMENSION_MINIMUMS[fc.authorityLevel];
  if (min === 0) return [];  // ideas get no warnings

  const warnings: DimensionWarning[] = [];
  for (const dim of DIMENSION_NAMES) {
    const score = fc[dim];
    if (score != null && score < min) {
      warnings.push({ dimension: dim, score, minimum: min });
    }
  }
  return warnings;
}

// ---- Context block rendering ----

function authLabel(level?: AuthorityLevel): string {
  if (!level) return 'unclassified';
  return level;
}

function authorLabel(author: Author): string {
  const signature = normalizeAuthor(author);
  return signature.name ? `${signature.role}:${signature.name}` : signature.role;
}

function renderFeatureCard(feature: Feature): string[] {
  const lines: string[] = [];
  const meta = [
    feature.status ? `status: ${feature.status}` : undefined,
    feature.promotionStatus ? `promotion: ${feature.promotionStatus}` : undefined,
  ].filter((value): value is string => Boolean(value));

  if (meta.length > 0) {
    lines.push(`Feature: ${meta.join(', ')}`);
  }
  if (feature.canonicalFile) {
    lines.push(`Start: ${feature.canonicalFile}`);
  }
  if (feature.owners?.length) {
    lines.push(`Owners: ${feature.owners.map(authorLabel).join(', ')}`);
  }
  if (feature.tags?.length) {
    lines.push(`Tags: ${feature.tags.join(', ')}`);
  }
  lines.push(...briefedLines(feature, ''));
  if (feature.openQuestions?.length) {
    lines.push('Open questions:');
    for (const question of feature.openQuestions) {
      lines.push(`- ${question}`);
    }
  }

  return lines;
}

/** The closest directory above a path whose record carries a brief or checks. */
export function nearestBriefedDirectory(canopy: Canopy, filePath: string): [string, DirectorySummary] | undefined {
  const parts = filePath.replace(/\\/g, '/').split('/');
  for (let size = parts.length - 1; size > 0; size -= 1) {
    const dir = parts.slice(0, size).join('/');
    const record = canopy.directories?.[dir] ?? canopy.directories?.[`${dir}/`];
    if (record?.brief || record?.checks?.length) return [dir, record];
  }
  return undefined;
}

/** One-line routing context inherited by a path: its area's brief, with a pointer to the area's checks. */
function areaLines(canopy: Canopy, filePath: string, indent: string, shown = new Set<string>()): string[] {
  const area = nearestBriefedDirectory(canopy, filePath);
  if (!area || shown.has(`area:${area[0]}`)) return [];
  const [dir, record] = area;
  shown.add(`area:${dir}`);
  const checks = record.checks?.length ? ` (${record.checks.length} check${record.checks.length === 1 ? '' : 's'})` : '';
  return [`${indent}Area ${dir}/${checks}: ${record.brief?.replace(/\s+/g, ' ').trim() ?? 'no brief'}`];
}

function renderFileContext(
  filePath: string,
  fc: FileCanopy,
  canopy: Canopy,
  depth: number,
  asOfDate: string,
  gitDates?: Map<string, string>,
  ratings = false,
  shown = new Set<string>(),
): string[] {
  const lines: string[] = [];
  const auth = authLabel(fc.authorityLevel);
  const status = fc.status ?? 'status unset';
  const review = freshnessLabel(getFreshnessStatus(filePath, fc, gitDates));

  // Header
  lines.push(`${filePath} — ${auth} (${status})`);

  // Summary
  if (fc.summary) {
    lines.push(`  ${fc.summary}`);
  }
  lines.push(`  Review: ${review}`);
  const feature = fc.featureId ? canopy.features[fc.featureId] : undefined;
  if (feature?.brief && !shown.has(`feature:${fc.featureId}`)) {
    shown.add(`feature:${fc.featureId}`);
    lines.push(`  Feature ${fc.featureId}: ${feature.brief.replace(/\s+/g, ' ').trim()}`);
  }
  lines.push(...areaLines(canopy, filePath, '  ', shown));

  // Lifecycle marks are authority modifiers, not replacements for authority.
  // Resolved marks stay preserved in metadata but are hidden from default reads.
  const lifecycleWarnings = assessLifecycleMarks(fc.lifecycleMarks, asOfDate)
    .filter(assessment => assessment.state !== 'resolved');
  for (const assessment of lifecycleWarnings) {
    lines.push(`  !! Lifecycle: ${describeLifecycleAssessment(assessment)}`);
  }

  if (ratings) {
    for (const w of getDimensionWarnings(fc)) {
      lines.push(`  ⚠ ${w.dimension}: ${w.score}/5 — below ${w.minimum} expected for ${fc.authorityLevel}`);
    }
    if (hasUnreviewedScores(fc)) lines.push('  Quality scores not human-reviewed');
  }

  // Findings (finding-type comments — surfaces surprises prominently)
  const findings = (fc.comments ?? []).filter(c => c.type === 'finding');
  if (findings.length > 0) {
    for (const f of findings) {
      const conf = f.confidence ? ` (confidence: ${f.confidence}/5)` : '';
      lines.push(`  !! ${f.text}${conf}`);
    }
  }

  // Open TODOs
  const openTodos = (fc.todos ?? []).filter(t => t.status === 'open' || t.status === 'in_progress');
  if (openTodos.length > 0) {
    const todoLine = openTodos
      .sort((a, b) => a.priority - b.priority)
      .map(t => `${t.id}(P${t.priority}): ${truncate(t.text, 50)}`)
      .join('; ');
    lines.push(`  TODOs: ${todoLine}`);
    for (const todo of openTodos.filter(t => t.brief || t.checks?.length)) {
      lines.push(`  ${todo.id}:`, ...briefedLines(todo, '    '));
    }
  }

  // Project context is inherited read-only. The TODO remains owned by the
  // project and is never copied onto the file card.
  const implicatedProjects = Object.values(canopy.projects ?? {})
    .filter(project => (project.files ?? []).includes(filePath));
  if (implicatedProjects.length > 0) {
    lines.push(`  Projects: ${implicatedProjects.map(project =>
      `${project.id} ${project.name}${project.description ? ` — ${truncate(project.description, 70)}` : ''}`
    ).join('; ')}`);
    for (const project of implicatedProjects.filter(project => project.brief)) {
      lines.push(`  ${project.id} brief: ${project.brief!.replace(/\s+/g, ' ').trim()}`);
    }
    const questions = implicatedProjects.flatMap(project =>
      (project.openQuestions ?? []).map(question => `${project.id}: ${truncate(question, 70)}`)
    );
    if (questions.length > 0) lines.push(`  Project questions: ${questions.slice(0, 5).join('; ')}`);
    const projectTodos = implicatedProjects
      .flatMap(project => (project.todos ?? [])
        .filter(todo => todo.status === 'open' || todo.status === 'in_progress')
        .map(todo => ({ ...todo, projectId: project.id })))
      .sort((a, b) => a.priority - b.priority)
      .slice(0, 10);
    if (projectTodos.length > 0) {
      lines.push(`  Project TODOs (inherited): ${projectTodos.map(todo => `${todo.id}(P${todo.priority}, ${todo.projectId}): ${truncate(todo.text, 50)}`).join('; ')}`);
    }
  }

  // Relations (at requested depth)
  const relations = (fc.relatedFiles ?? []).map(normalizeRelation);
  const minCloseness = depth;
  const filtered = relations
    .filter(r => (r.closeness ?? 3) >= minCloseness)
    .sort((a, b) => (b.closeness ?? 3) - (a.closeness ?? 3));

  if (filtered.length > 0) {
    const relParts = filtered.map(r => {
      const relType = r.relation ? `[${r.relation}] ` : '';
      return `${relType}${r.path} (${r.closeness ?? 3}/5)`;
    });
    lines.push(`  Relations: ${relParts.join(', ')}`);
  }

  // Tags
  if (fc.tags?.length) {
    lines.push(`  Tags: ${fc.tags.join(', ')}`);
  }

  return lines;
}

function featureRatings(featureFiles: [string, FileCanopy][]): string[] {
  const lines: string[] = [];
  // Aggregate dimension stats across the feature
  const dimTotals: Record<DimensionName, { sum: number; count: number }> = {
    validity:     { sum: 0, count: 0 },
    clarity:      { sum: 0, count: 0 },
    completeness: { sum: 0, count: 0 },
    stability:    { sum: 0, count: 0 },
  };
  let unreviewedCount = 0;
  let totalWarnings = 0;

  for (const [, fc] of featureFiles) {
    for (const dim of DIMENSION_NAMES) {
      const score = fc[dim];
      if (score != null) {
        dimTotals[dim].sum += score;
        dimTotals[dim].count++;
      }
    }
    if (hasUnreviewedScores(fc)) unreviewedCount++;
    totalWarnings += getDimensionWarnings(fc).length;
  }

  // Feature-level dimension summary
  const dimSummaryParts: string[] = [];
  let weakest: { dim: DimensionName; avg: number } | null = null;
  for (const dim of DIMENSION_NAMES) {
    const { sum, count } = dimTotals[dim];
    if (count > 0) {
      const avg = sum / count;
      dimSummaryParts.push(`${dim}: ${avg.toFixed(1)} (${count}/${featureFiles.length})`);
      if (!weakest || avg < weakest.avg) {
        weakest = { dim, avg };
      }
    }
  }
  if (dimSummaryParts.length > 0) {
    lines.push(`Avg scores: ${dimSummaryParts.join(', ')}`);
  }
  if (weakest && DIMENSION_NAMES.every(dim => dimTotals[dim].count === featureFiles.length)) {
    lines.push(`Weakest dimension: ${weakest.dim} (${weakest.avg.toFixed(1)})`);
  }
  if (unreviewedCount > 0) {
    lines.push(`Ratings: ${unreviewedCount}/${featureFiles.length} files have unreviewed scores`);
  }
  if (totalWarnings > 0) {
    lines.push(`⚠ ${totalWarnings} dimension warning${totalWarnings !== 1 ? 's' : ''} across ${featureFiles.length} files`);
  }
  lines.push('');
  return lines;
}

export interface ContextOptions {
  ratings?: boolean;
  file?: string;
  files?: string[];   // multiple file lookup (e.g. after grep)
  feature?: string;
  project?: string;
  depth?: number;
  surprising?: boolean;  // filter to files tagged 'surprising' or with finding comments
  repoRoot?: string;
  gitDates?: Map<string, string>;
  asOfDate?: string;
}

export function buildContext(canopy: Canopy, opts: ContextOptions): string {
  const depth = opts.depth ?? 4;  // default: tight connections
  const asOfDate = opts.asOfDate ?? currentLocalIsoDay();
  const lines: string[] = [];

  const resolveGitDates = (entries: [string, FileCanopy][]): Map<string, string> | undefined => {
    if (opts.gitDates) return opts.gitDates;
    if (!opts.repoRoot) return undefined;
    const paths = collectFreshnessPaths(entries);
    if (paths.length === 0) return undefined;
    return fetchGitDates(opts.repoRoot, paths);
  };

  if (opts.project && (opts.file || opts.files?.length || opts.feature)) {
    throw new Error('Project context cannot be combined with file or feature context.');
  }
  if (opts.project) {
    return buildProjectDetail(canopy, opts.project);
  }

  // Multi-file mode: agent passes several paths from grep results.
  // A shared feature or area brief is shown once, at its first file.
  if (opts.files && opts.files.length > 0) {
    const shown = new Set<string>();
    let found = 0;
    let notFound = 0;
    const annotatedEntries = opts.files
      .map((filePath): [string, FileCanopy | undefined] => [filePath, canopy.files[filePath]])
      .filter((entry): entry is [string, FileCanopy] => entry[1] != null);
    const gitDates = resolveGitDates(annotatedEntries);
    for (const filePath of opts.files) {
      const fc = canopy.files[filePath];
      if (fc) {
        lines.push(...renderFileContext(filePath, fc, canopy, depth, asOfDate, gitDates, opts.ratings, shown));
        lines.push('');
        found++;
      } else {
        lines.push(`${filePath} — not annotated`);
        lines.push(...areaLines(canopy, filePath, '  ', shown));
        lines.push('');
        notFound++;
      }
    }
    if (notFound > 0) {
      lines.push(`${found} annotated, ${notFound} not annotated out of ${opts.files.length} files`);
    }
    return lines.join('\n');
  }

  if (opts.file) {
    // Single file mode
    const fc = canopy.files[opts.file];
    if (!fc) {
      return [`No annotation found for: ${opts.file}`, ...areaLines(canopy, opts.file, '  ')].join('\n');
    }
    const gitDates = resolveGitDates([[opts.file, fc]]);
    lines.push(...renderFileContext(opts.file, fc, canopy, depth, asOfDate, gitDates, opts.ratings));
    if (hasContextLead(canopy, opts.file)) {
      lines.push('  Related note or decision · repeat with context --trace for sources');
    }
    return lines.join('\n');
  }

  if (opts.feature) {
    // Feature mode — feature summary + all files in feature
    const featId = opts.feature.toLowerCase();
    const feature = canopy.features[featId] ?? canopy.features[opts.feature];

    if (feature) {
      lines.push(`# ${feature.name ?? opts.feature}`);
      if (feature.description) {
        lines.push(feature.description);
      }
      lines.push(...renderFeatureCard(feature));
      lines.push('');
    } else {
      lines.push(`# ${opts.feature}`);
      lines.push('');
    }

    // Collect files in this feature
    const featureFiles = filterFiles(Object.entries(canopy.files), {
      feature: featId,
      ...(opts.surprising ? { surprising: true } : {}),
    });

    if (featureFiles.length === 0) {
      lines.push('No annotated files in this feature.');
      return lines.join('\n');
    }
    const gitDates = resolveGitDates(featureFiles);

    // Sort by authority (highest first)
    featureFiles.sort((a, b) => authorityScore(b[1]) - authorityScore(a[1]));

    if (opts.ratings) lines.push(...featureRatings(featureFiles));

    // Render each file
    const shown = new Set<string>(feature ? [`feature:${featId}`, `feature:${opts.feature}`] : []);
    for (const [filePath, fc] of featureFiles) {
      lines.push(...renderFileContext(filePath, fc, canopy, depth, asOfDate, gitDates, opts.ratings, shown));
      lines.push('');
    }

    // Collect all open TODOs across the feature
    const allTodos: { file: string; id: string; priority: number; text: string }[] = [];
    for (const [filePath, fc] of featureFiles) {
      for (const todo of (fc.todos ?? [])) {
        if (todo.status === 'open' || todo.status === 'in_progress') {
          allTodos.push({ file: filePath, id: todo.id, priority: todo.priority, text: todo.text });
        }
      }
    }
    if (allTodos.length > 0) {
      allTodos.sort((a, b) => a.priority - b.priority);
      lines.push('Open TODOs:');
      for (const t of allTodos) {
        lines.push(`  ${t.id} P${t.priority}  ${truncate(t.text, 60)}`);
      }
    }

    return lines.join('\n');
  }

  return 'Usage: canopytag context <file>, --feature <name>, or --project <id>';
}

export function parseContextArgs(args: string[]) {
  return parseArgs({
    args,
    options: {
      ...CORE_OPTIONS,
      trace:      { type: 'string' },
      offset:     { type: 'string' },
      chars:      { type: 'string' },
      json:       { type: 'boolean' },
      feature:    { type: 'string', short: 'f' },
      project:    { type: 'string', short: 'p' },
      depth:      { type: 'string', short: 'd' },
      surprising: { type: 'boolean' },
      ratings:    { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
  });
}

function run() {
  let parsed: ReturnType<typeof parseContextArgs>;
  try {
    parsed = parseContextArgs(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Error: ${message}\nRun \`canopytag context --help\` for supported options.`);
    process.exit(1);
  }
  const { values, positionals } = parsed;

  if (values.help) {
    console.log(`canopytag context — compact context block for prompt injection

Usage:
  canopytag context <file>                    # single file context
  canopytag context --trace <file|id|#PR>      # local reasons, risks and leads
      [--offset <n>] [--json]                  # continue or return structured leads
      [--chars <n>]                            # lead characters, 500–12000 (default 1200)
  canopytag context <file1> <file2> ...       # multi-file lookup (after grep)
  canopytag context --feature <name>          # feature context (all files)
  canopytag context --project <id>            # multi-file project context
  canopytag context <file> --depth 3          # include wider relations

Surfaces: summary, active or invalid lifecycle warnings,
open TODOs, relations, and tags. Resolved lifecycle marks stay hidden.
Unannotated files are reported as "not annotated" rather than silently skipped.

Options:
  -r, --repo <path>        Repo root (default: cwd)
  -f, --feature <name>     Feature ID to summarize
  -p, --project <id>       Project ID or name to summarize
  -d, --depth <1-5>        Relation closeness threshold (default: 4)
      --ratings            Include legacy file rating warnings and feature averages
      --surprising         Only files tagged 'surprising' or with finding comments
  -h, --help               Show this help`);
    return;
  }

  const repoRoot = resolveRepoRoot(values.repo as string | undefined);
  const canopyPath = resolveCanopyPath(values.repo as string | undefined);
  const canopy = readCanopy(canopyPath);

  const feature = values.feature as string | undefined;
  const project = values.project as string | undefined;
  const depth = parseInt(values.depth as string, 10) || undefined;
  const surprising = (values.surprising as boolean | undefined) ?? false;

  if (values.trace !== undefined) {
    try {
      if (positionals.length || feature !== undefined || project !== undefined || values.depth !== undefined || surprising || values.ratings) {
        throw new Error('Use --trace on its own with a single file, full task ID or #PR.');
      }
      if (values.offset !== undefined && !/^\d+$/.test(values.offset)) throw new Error('Expected a non-negative offset.');
      if (values.chars !== undefined && !/^\d+$/.test(values.chars)) throw new Error('Expected a character count.');
      const budget = values.chars === undefined ? undefined : Number(values.chars);
      const report = buildTrace(canopy, values.trace, Number(values.offset ?? 0), budget);
      console.log(values.json ? JSON.stringify(report) : formatTrace(report));
      return;
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
      return;
    }
  }
  if (values.offset !== undefined || values.json || values.chars !== undefined) {
    console.error('--offset, --chars and --json require --trace.');
    process.exitCode = 1;
    return;
  }
  if (positionals.length === 0 && !feature && !project) {
    console.error('Usage: canopytag context <file> [<file2> ...], --feature <name>, or --project <id>');
    process.exit(1);
  }

  let output: string;
  try {
    if (positionals.length > 1) {
      output = buildContext(canopy, { files: positionals, depth, surprising, ratings: values.ratings, repoRoot });
    } else if (positionals.length === 1) {
      output = buildContext(canopy, { file: positionals[0], feature, depth, surprising, ratings: values.ratings, repoRoot });
    } else {
      output = buildContext(canopy, { feature, project, depth, surprising, ratings: values.ratings, repoRoot });
    }
  } catch (error: any) {
    console.error(error.message);
    process.exit(1);
  }

  if (positionals.length > 0) {
    trackCanopyQueries(values.repo as string | undefined, positionals);
  }

  console.log(output);
}

// Guard: don't run when imported as a module (e.g. in tests)
const isDirectRun = process.argv[1]?.endsWith('context.ts');
if (isDirectRun) run();
