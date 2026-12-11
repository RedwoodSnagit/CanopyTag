#!/usr/bin/env node

/**
 * Git merge driver for CanopyTag metadata. Git runs it as
 *
 *   canopytag merge-driver %O %A %B %P
 *
 * once `canopytag setup merge-driver` has registered it. It merges
 * canopy.json, agent_manifest.json and canopy_archive.json record by record,
 * with the same rules as `canopytag merge --preview`, and writes the result
 * over %A. Two branches that each add Activity entries or edit different
 * TODOs then merge without a conflict. When records truly conflict, it falls
 * back to Git's line merge so the file gets ordinary conflict markers, prints
 * what conflicted, and exits 1, which Git reports as a conflict.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { mergeMetadataDocument, metadataDocumentFor } from '../backend/lib/metadata-merge.js';

type JsonObject = Parameters<typeof mergeMetadataDocument>[1];

export interface MergeDriverResult {
  status: 0 | 1;
  message: string;
}

function readSide(file: string): JsonObject | undefined {
  const text = fs.readFileSync(file, 'utf-8').replace(/^﻿/, '');
  if (!text.trim()) return undefined;
  const parsed: unknown = JSON.parse(text);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('expected a JSON object');
  return parsed as JsonObject;
}

/** Git's own line merge, written over `ours`; true when it left no conflicts. */
function lineMerge(base: string, ours: string, theirs: string): boolean {
  try {
    execFileSync('git', ['merge-file', '-L', 'ours', '-L', 'base', '-L', 'theirs', ours, base, theirs], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function runMergeDriver(base: string, ours: string, theirs: string, displayPath = ours): MergeDriverResult {
  const label = `canopytag merge-driver: ${displayPath}`;
  const document = metadataDocumentFor(displayPath);
  const fallback = (reason: string): MergeDriverResult => lineMerge(base, ours, theirs)
    ? { status: 0, message: `${label}: ${reason}; Git's line merge applied cleanly.` }
    : { status: 1, message: `${label}: ${reason}; left Git's conflict markers.` };
  if (!document) return fallback('not a CanopyTag metadata file');

  let sides: Array<JsonObject | undefined>;
  try {
    sides = [base, ours, theirs].map(readSide);
  } catch (error) {
    return fallback(`could not read a side as JSON (${(error as Error).message})`);
  }
  const { content, preview } = mergeMetadataDocument(document, sides[0], sides[1], sides[2]);
  if (preview.conflicts.length) {
    const lines = preview.conflicts.slice(0, 10).map(conflict =>
      `  ${conflict.kind}${conflict.id ? ` ${conflict.id}` : ''} at ${conflict.path.join(' › ') || '(document)'}`);
    if (preview.conflicts.length > 10) lines.push(`  ${preview.conflicts.length - 10} more; run canopytag merge --preview`);
    const result = fallback(`${preview.conflicts.length} record conflict${preview.conflicts.length === 1 ? '' : 's'}`);
    return { status: 1, message: [result.message.replace(/; Git's line merge applied cleanly\.$/, '; left the line merge for review.'), ...lines].join('\n') };
  }
  if (content === undefined) return fallback('the file is deleted on one side');
  fs.writeFileSync(ours, JSON.stringify(content, null, 2) + '\n', 'utf-8');
  return { status: 0, message: `${label}: merged ${preview.changes.length} record change${preview.changes.length === 1 ? '' : 's'}.` };
}

function run(): void {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h') || args.length < 3 || args.length > 4) {
    console.log(`Usage: canopytag merge-driver <base> <ours> <theirs> [<path>]

Git merge driver for canopytag/canopy.json and agent_manifest.json. Git runs it
with %O %A %B %P; register it with canopytag setup merge-driver. Writes the
merged document over <ours>. Exit 0 when merged, 1 when records conflict
(the file then holds Git's conflict markers).`);
    process.exitCode = args.length >= 3 && args.length <= 4 ? 0 : 2;
    return;
  }
  const [base, ours, theirs, displayPath] = args;
  const result = runMergeDriver(base, ours, theirs, displayPath ?? ours);
  console.error(result.message);
  process.exitCode = result.status;
}

const isDirectRun = process.argv[1]?.endsWith('merge-driver.ts') || process.argv[1]?.endsWith('merge-driver.js');
if (isDirectRun) run();
