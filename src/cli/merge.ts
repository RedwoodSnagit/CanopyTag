#!/usr/bin/env node

import { parseArgs } from 'node:util';
import { previewGitMetadataMerge, writeMetadataMergeCandidate } from '../backend/lib/metadata-merge.js';
import { CORE_OPTIONS, resolveRepoRoot } from './shared.js';

const HELP = `Usage: canopytag merge --preview --theirs <ref> [options]

Compare committed CanopyTag metadata using a read-only three-way merge preview.

  --theirs <ref>         Incoming Git commit, branch, or tag
  --ours <ref>           Current Git commit, branch, or tag (default HEAD)
  --base <ref>           Comparison base (default the Git merge base)
  --repo, -r <path>      Target repo (default REPO_ROOT or cwd)
  --json                 Show all changes and conflicts as JSON
  --format <text|json>   Output format (default text)
  --write <new-dir>      Export a conflict-free candidate to a new directory

Exit status: 0 for no metadata conflicts, 2 for conflicts, 1 for errors.`;

function locationLabel(location: { document: string; path: string[] }): string {
  return ['canopytag/' + location.document, ...location.path.map(part => JSON.stringify(part))].join(' › ');
}

function renderText(
  preview: ReturnType<typeof previewGitMetadataMerge>['preview'],
  written?: ReturnType<typeof writeMetadataMergeCandidate>,
): string {
  const lines = [
    'CanopyTag metadata merge preview',
    `Base ${preview.base.slice(0, 12)} · Ours ${preview.ours.slice(0, 12)} · Theirs ${preview.theirs.slice(0, 12)}`,
    `${preview.changes.length} compatible changes · ${preview.conflicts.length} conflicts`,
  ];
  for (const conflict of preview.conflicts) {
    const id = conflict.id === undefined ? '' : ` ${JSON.stringify(conflict.id)}`;
    const locations = (conflict.locations ?? [conflict]).map(locationLabel).join(' and ');
    const cycle = conflict.relatedIds?.length ? ` (${[...conflict.relatedIds, conflict.relatedIds[0]].join(' → ')})` : '';
    lines.push(`${conflict.kind}${id} at ${locations}${cycle}`);
  }
  for (const change of preview.changes.slice(0, 12)) {
    lines.push(`${change.side} ${change.kind} at ${locationLabel(change)}`);
  }
  if (preview.changes.length > 12) lines.push('Use --json for the complete change list.');
  if (preview.ignoredFields.length) lines.push(`Derived fields excluded from conflict checks: ${preview.ignoredFields.join(', ')}`);
  if (written) {
    lines.push(`Exported ${written.files.length} metadata files to ${written.directory}`);
    if (written.absent.length) lines.push(`Absent from the candidate: ${written.absent.join(', ')}`);
  }
  return lines.join('\n');
}

try {
  const { values } = parseArgs({
    options: {
      ...CORE_OPTIONS,
      preview: { type: 'boolean' },
      base: { type: 'string' },
      ours: { type: 'string' },
      theirs: { type: 'string' },
      json: { type: 'boolean' },
      format: { type: 'string' },
      write: { type: 'string' },
    },
  });

  if (values.help || process.argv.length === 2) {
    console.log(HELP);
  } else {
    if (!values.preview || !values.theirs) throw new Error('Use --preview --theirs <ref>. See canopytag merge --help.');
    if (values.format !== undefined && values.format !== 'text' && values.format !== 'json') {
      throw new Error('Invalid --format. Use text or json.');
    }
    const repoRoot = resolveRepoRoot(values.repo);
    const result = previewGitMetadataMerge(repoRoot, {
      base: values.base, ours: values.ours ?? 'HEAD', theirs: values.theirs,
    });
    const { preview } = result;
    const written = values.write !== undefined && !preview.conflicts.length
      ? writeMetadataMergeCandidate(repoRoot, values.write, result) : undefined;
    console.log(values.json || values.format === 'json' ? JSON.stringify({ ...preview, written }, null, 2) : renderText(preview, written));
    if (preview.conflicts.length) process.exitCode = 2;
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
