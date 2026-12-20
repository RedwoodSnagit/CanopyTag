#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { inspectIntegration } from '../backend/lib/integration.js';
import { todoLinkLabel } from '../backend/lib/active-work.js';
import { CORE_OPTIONS, resolveRepoRoot } from './shared.js';

const HELP = 'Usage: canopytag integration --base <target> [--theirs <incoming>] [--repo <root>] [--json]\n\n' +
  'Inspect local branches, linked worktrees and active claims. No fetch or checkout.\n' +
  '--theirs also compares committed tips using Git merge-tree and CanopyTag metadata.\n' +
  'Run previews in trusted repositories. Git can run merge drivers and write temporary objects.\n' +
  'Exit 2 for conflicts, 1 for an incomplete inspection or error. Keep local paths private.';

function printReport(report: ReturnType<typeof inspectIntegration>) {
  console.log('Target ' + report.baseRef + ' @ ' + report.base.slice(0, 12));
  for (const e of report.entries) {
    const name = (e.branch ?? '(detached)') + ' ' + (e.head?.slice(0, 12) ?? 'unknown');
    const status = e.unavailable ? 'unavailable: ' + e.unavailable :
      [e.ahead + ' ahead', e.behind + ' behind', e.sameTree && 'same tree',
        e.dirty && e.dirty.length + ' dirty'].filter(Boolean).join(' · ');
    console.log([name, e.progress + ' → ' + report.baseRef, status, e.locked && 'locked', e.prunable && 'prunable',
      e.worktree ?? 'no checkout'].filter(Boolean).join('  '));
  }
  for (const overlap of report.concurrent) {
    console.log('Uncommitted in multiple worktrees: ' + overlap.file + '  ' + overlap.worktrees.join(', '));
  }
  console.log('\nActive claims (' + report.claimScope + '): ' + report.claims.length);
  for (const c of report.claims) {
    console.log([report.preview?.overlap.claims.includes(c.id) && '[incoming overlap]',
      c.owner, c.session, c.branch, c.todo && todoLinkLabel(c.todo),
      c.paths.map(p => p.path).join(', ')].filter(Boolean).join('  '));
  }
  const p = report.preview;
  if (!p) return;
  console.log('\nIncoming ' + p.ref + ' @ ' + p.head.slice(0, 12) + ' · committed tips only');
  console.log('Changed on both sides: ' + (p.overlap.committed.join(', ') || 'none'));
  for (const d of p.overlap.dirty) console.log('Uncommitted overlap in ' + d.worktree + ': ' + d.files.join(', '));
  console.log('Git merge: ' + (p.git.conflicted ? 'conflicts ' + p.git.files.join(', ') : 'clean'));
  console.log('Metadata: ' + p.metadata.compatible + ' compatible changes · ' + p.metadata.conflicts.length + ' conflicts');
  for (const c of p.metadata.conflicts) {
    console.log('  ' + c.kind + ' ' + (c.locations ?? [c]).map(l => [l.document, ...l.path].join(' > ')).join(' and '));
  }
}

try {
  const { values } = parseArgs({ options: {
    ...CORE_OPTIONS, base: { type: 'string' }, theirs: { type: 'string' }, json: { type: 'boolean' },
  } });
  if (values.help) console.log(HELP);
  else {
    if (!values.base) throw new Error(HELP);
    const report = inspectIntegration(resolveRepoRoot(values.repo), values.base, values.theirs);
    if (values.json) console.log(JSON.stringify(report, null, 2));
    else printReport(report);
    if (report.entries.some(e => e.unavailable)) process.exitCode = 1;
    else if (report.preview?.git.conflicted || report.preview?.metadata.conflicts.length) process.exitCode = 2;
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
