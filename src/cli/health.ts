#!/usr/bin/env node
/**
 * Review recorded evidence by default. The explicit --ratings report keeps
 * the original band comparisons and coverage for existing data.
 */

import { parseArgs } from 'node:util';
import { readCanopy } from '../backend/lib/canopy.js';
import { assessmentHealth } from './assess.js';
import { getDimensionWarnings } from './context.js';
import { checkAuthorityHealth } from '../shared/types.js';
import type { Canopy, AuthorityHealth } from '../shared/types.js';
import type { LifecycleAssessment } from '../shared/lifecycle.js';
import {
  assessLifecycleMarks,
  currentLocalIsoDay,
  describeLifecycleAssessment,
} from '../shared/lifecycle.js';
import {
  resolveCanopyPath,
  CORE_OPTIONS, FILTER_OPTIONS,
  parseBaseFilters, filterFiles,
  type FileFilters,
} from './shared.js';

function statusIcon(status: AuthorityHealth['status']): string {
  switch (status) {
    case 'healthy': return '  ';
    case 'underscored': return '!!';
    case 'promotion-candidate': return '^^';
    case 'partial': return '..';
    case 'unscored': return '??';
  }
}

export function buildHealth(
  canopy: Canopy,
  filters: FileFilters,
  showAll: boolean,
  _repoRoot?: string,
  asOfDate: string = currentLocalIsoDay(),
): string {
  const lines: string[] = [];
  const entries = filterFiles(Object.entries(canopy.files), filters);

  const results: { file: string; health: AuthorityHealth }[] = [];
  const concerns: string[] = [];
  const lifecycleFindings: { file: string; assessment: LifecycleAssessment }[] = [];

  for (const [filePath, fc] of entries) {
    const health = checkAuthorityHealth(fc);
    for (const warning of getDimensionWarnings(fc)) {
      concerns.push(`!!  ${filePath} — ${warning.dimension} ${warning.score}/5, below ${warning.minimum} for ${fc.authorityLevel}${fc.scoresReviewed ? '' : ' (unreviewed)'}`);
    }
    if (health && (showAll || health.status !== 'healthy')) {
      results.push({ file: filePath, health });
    }

    for (const assessment of assessLifecycleMarks(fc.lifecycleMarks, asOfDate)) {
      if (assessment.state === 'resolved') continue;
      const needsAttention = assessment.state === 'invalid'
        || assessment.state === 'expired'
        || assessment.state === 'due'
        || assessment.mark?.type === 'review_needed';
      if (showAll || needsAttention) {
        lifecycleFindings.push({ file: filePath, assessment });
      }
    }
  }

  if (concerns.length) lines.push('Individual rating concerns:', ...concerns, '');
  if (results.length === 0 && lifecycleFindings.length === 0 && !concerns.length) {
    return 'All annotated files with authority levels are healthy.';
  }

  // Show complete mismatches before gaps in rating coverage.
  const statusOrder: Record<string, number> = { underscored: 0, 'promotion-candidate': 1, partial: 2, unscored: 3, healthy: 4 };
  results.sort((a, b) => (statusOrder[a.health.status] ?? 9) - (statusOrder[b.health.status] ?? 9));

  if (results.length > 0) {
    const fileCol = Math.max(4, ...results.map(r => r.file.length));

    lines.push(`${''.padEnd(2)}  ${'FILE'.padEnd(fileCol)}  AUTH           SCORE  EXPECTED  RATING COVERAGE`);
    lines.push('-'.repeat(lines[lines.length - 1].length));

    for (const { file, health } of results) {
      const icon = statusIcon(health.status);
      const complete = health.scoredCount === 4;
      const scoreStr = complete ? String(health.aggregate).padStart(5) : '    -';
      const rangeStr = complete ? health.expectedRange.join('-') : '-';
      const review = canopy.files[file].scoresReviewed === true ? 'reviewed' : 'unreviewed';
      const coverage = health.scoredCount ? `${health.scoredCount}/4 ${review}` : '0/4';
      lines.push(
        `${icon}  ${file.padEnd(fileCol)}  ${health.authorityLevel.padEnd(13)}  ${scoreStr}  ${rangeStr.padEnd(8)}  ${coverage}`
      );
    }
  }

  // Summary
  const counts = { underscored: 0, 'promotion-candidate': 0, partial: 0, unscored: 0, healthy: 0 };
  for (const { health } of results) counts[health.status]++;
  const parts: string[] = [];
  if (counts.underscored > 0) parts.push(`${counts.underscored} underscored`);
  if (counts['promotion-candidate'] > 0) parts.push(`${counts['promotion-candidate']} promotion candidates`);
  if (counts.partial > 0) parts.push(`${counts.partial} partial`);
  if (counts.unscored > 0) parts.push(`${counts.unscored} unscored`);
  if (parts.length > 0) lines.push(`\n${parts.join(', ')}`);

  if (lifecycleFindings.length > 0) {
    const stateOrder = { invalid: 0, expired: 1, due: 2, open: 3, resolved: 4 };
    lifecycleFindings.sort((a, b) => {
      const byState = stateOrder[a.assessment.state] - stateOrder[b.assessment.state];
      return byState !== 0 ? byState : a.file.localeCompare(b.file);
    });

    if (lines.length > 0) lines.push('');
    lines.push('Lifecycle findings:');
    for (const { file, assessment } of lifecycleFindings) {
      const icon = assessment.state === 'invalid' || assessment.state === 'expired'
        ? '!!'
        : assessment.state === 'due' ? '??' : '--';
      lines.push(`${icon}  ${file}: ${describeLifecycleAssessment(assessment)}`);
    }
  }

  return lines.join('\n');
}

export function healthReport(
  canopy: Canopy, filters: FileFilters, all: boolean,
  options: { ratings?: boolean; assessment?: boolean },
): string {
  if (options.assessment && options.ratings) throw new Error('Choose either ratings or assessment.');
  if (options.ratings || (filters.unreviewed && !options.assessment)) {
    return buildHealth(canopy, filters, all);
  }
  return assessmentHealth(canopy, filters, all);
}

function run() {
  const { values } = parseArgs({
    options: {
      ...CORE_OPTIONS, ...FILTER_OPTIONS,
      all: { type: 'boolean', short: 'a' },
      assessment: { type: 'boolean' },
      ratings: { type: 'boolean' },
    },
    strict: false,
  });

  if (values.help) {
    console.log(`canopytag health — review recorded holds, risks, lifecycle and evidence gaps

Options:
  --ratings              Show legacy rating coverage and authority mismatches
  --assessment           Explicitly select the default evidence review
  -r, --repo <path>      Repo root (default: cwd)
  -f, --feature <name>   Filter by feature ID
  -t, --tag <name>       Filter by tag
  -k, --kind <type>      Filter by file kind: doc, code, test, config, asset, data
      --unreviewed       Unreviewed rating report unless --assessment is set
      --after <date>     Files reviewed on or after ISO date
      --before <date>    Files reviewed on or before ISO date
  -a, --all              Full findings, or include healthy files with --ratings
  -h, --help             Show this help`);
    return;
  }

  const canopyPath = resolveCanopyPath(values.repo as string | undefined);
  const canopy = readCanopy(canopyPath);

  let filters: FileFilters;
  try {
    filters = parseBaseFilters(values);
    console.log(healthReport(canopy, filters, !!values.all, {
      ratings: values.ratings === true, assessment: values.assessment === true,
    }));
  } catch (e: any) {
    console.error(e.message);
    process.exit(1);
  }
}

// Guard: don't run when imported as a module (e.g. in tests)
const isDirectRun = process.argv[1]?.endsWith('health.ts') || process.argv[1]?.endsWith('health.js');
if (isDirectRun) run();
