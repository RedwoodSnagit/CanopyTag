#!/usr/bin/env node

/**
 * Git merge driver for CanopyTag metadata. Once `canopytag setup merge-driver`
 * has registered it, Git runs it through a short shell wrapper as
 *
 *   canopytag merge-driver %O %A %B %P %L
 *
 * It merges canopy.json and agent_manifest.json record by record, with the
 * same rules as `canopytag merge --preview`, and writes the result over %A.
 * Two branches that each add Activity entries or edit different TODOs then
 * merge without a conflict.
 *
 * Exit codes: 0 means merged. CONFLICT_EXIT (42) means records truly
 * conflict: %A then holds Git's line merge for review, which usually has
 * conflict markers but can have none (see the help). Node never exits 42 by
 * itself, so the wrapper reads every other code, including 1 from a driver
 * that could not start, as "the driver failed" and runs Git's line merge
 * itself. A broken driver therefore behaves like no driver, never like a
 * conflict with %A left as ours.
 *
 * The engine also covers canopy_archive.json, but setup does not register
 * it: an archived linked TODO points at a comment in canopy.json, which a
 * one-document merge cannot see.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { DuplicateMetadataKeyError, parseMetadataJson } from '../backend/lib/metadata-json.js';
import { countChangedRecords, mergeMetadataDocument, metadataDocumentFor } from '../backend/lib/metadata-merge.js';

type JsonObject = Parameters<typeof mergeMetadataDocument>[1];

/** The exit code for "records conflict; %A holds the line merge". Node never emits it on its own. */
export const CONFLICT_EXIT = 42;

export interface MergeDriverResult {
  status: 0 | typeof CONFLICT_EXIT;
  message: string;
}

function readSide(file: string): JsonObject | undefined {
  const text = fs.readFileSync(file, 'utf-8');
  if (!text.trim()) return undefined;
  const parsed = parseMetadataJson(text, 'merge input');
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('expected a JSON object');
  return parsed as JsonObject;
}

/**
 * Git's own line merge, written over `ours`. Returns how many conflicts it
 * left (0 when clean). A failure to run, or Git's error status, throws, so the
 * driver exits with a code the wrapper reads as "the driver failed".
 */
function lineMerge(base: string, ours: string, theirs: string, markerSize?: number): number {
  const result = spawnSync('git', [
    'merge-file', ...(markerSize ? [`--marker-size=${markerSize}`] : []),
    '-L', 'ours', '-L', 'base', '-L', 'theirs', ours, base, theirs,
  ], { stdio: 'ignore' });
  if (result.error) throw result.error;
  if (result.status === null || result.status < 0 || result.status > 127) {
    throw new Error(`git merge-file failed (status ${result.status ?? result.signal})`);
  }
  return result.status;
}

export function runMergeDriver(
  base: string, ours: string, theirs: string, displayPath = ours, markerSize?: number,
): MergeDriverResult {
  const label = `canopytag merge-driver: ${displayPath}`;
  const document = metadataDocumentFor(displayPath);
  const fallback = (reason: string): MergeDriverResult => lineMerge(base, ours, theirs, markerSize) === 0
    ? { status: 0, message: `${label}: ${reason}; Git's line merge applied cleanly.` }
    : { status: CONFLICT_EXIT, message: `${label}: ${reason}; left Git's conflict markers.` };
  if (!document) return fallback('not a CanopyTag metadata file');

  // Check every input before falling back. A malformed ancestor must not mask
  // a duplicate key on another side, even if Git could merge the lines.
  const sides: Array<JsonObject | undefined> = [];
  let failure: Error | undefined;
  for (const file of [base, ours, theirs]) {
    try {
      sides.push(readSide(file));
    } catch (error) {
      if (error instanceof DuplicateMetadataKeyError) {
        const markers = lineMerge(base, ours, theirs, markerSize) > 0;
        const hint = markers ? "Git's conflict markers remain." : 'No conflict markers. Check both versions before git add.';
        return { status: CONFLICT_EXIT, message: `${label}: ${error.message} ${hint}` };
      }
      failure ??= error as Error;
    }
  }
  if (failure) return fallback(`could not read a side as JSON (${failure.message})`);
  const { content, preview } = mergeMetadataDocument(document, sides[0], sides[1], sides[2]);
  if (preview.conflicts.length) {
    const lines = preview.conflicts.slice(0, 10).map(conflict =>
      `  ${conflict.kind}${conflict.id ? ` ${conflict.id}` : ''} at ${conflict.path.join(' › ') || '(document)'}`);
    if (preview.conflicts.length > 10) lines.push(`  ${preview.conflicts.length - 10} more; run canopytag merge --preview`);
    const count = `${preview.conflicts.length} record conflict${preview.conflicts.length === 1 ? '' : 's'}`;
    const markers = lineMerge(base, ours, theirs, markerSize) > 0;
    const headline = markers
      ? `${label}: ${count}; left Git's conflict markers.`
      : `${label}: ${count}. Git reports a conflict, but the line merge left no markers: fix these records before git add.`;
    return { status: CONFLICT_EXIT, message: [headline, ...lines].join('\n') };
  }
  if (content === undefined) return fallback('the file is deleted on one side');
  fs.writeFileSync(ours, JSON.stringify(content, null, 2) + '\n', 'utf-8');
  const records = countChangedRecords(preview.changes);
  return { status: 0, message: `${label}: merged ${records} changed record${records === 1 ? '' : 's'}.` };
}

const HELP = `Usage: canopytag merge-driver <base> <ours> <theirs> [<path> [<marker-size>]]

Git merge driver for canopytag/canopy.json and agent_manifest.json. Git runs it
with %O %A %B %P %L; register it with canopytag setup merge-driver. Writes the
merged document over <ours>.

Exit 0 when merged. Exit ${CONFLICT_EXIT} when records conflict: <ours> then holds
Git's line merge for review. That usually has conflict markers, but when the
line merge itself is clean (for example, the same ID added on two cards) it
has none, and the listed records still need fixing before git add. Any other
exit code means the driver failed; the command setup registers then runs
Git's line merge instead.`;

function run(): void {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h') || args.length < 3 || args.length > 5) {
    console.log(HELP);
    process.exitCode = args.includes('--help') || args.includes('-h') ? 0 : 2;
    return;
  }
  const [base, ours, theirs, displayPath, markerSize] = args;
  const size = Number(markerSize);
  const result = runMergeDriver(base, ours, theirs, displayPath ?? ours, Number.isInteger(size) && size > 0 ? size : undefined);
  console.error(result.message);
  process.exitCode = result.status;
}

const isDirectRun = process.argv[1]?.endsWith('merge-driver.ts') || process.argv[1]?.endsWith('merge-driver.js');
if (isDirectRun) run();
