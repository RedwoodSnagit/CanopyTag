import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseMetadataJson } from './metadata-json.js';
import { findProjectTaskDependencyCycles } from '../../shared/project-tasks.js';
import { TASK_DEPENDENCY_TYPES, type Task, type TaskDependency, type TaskDependencyType } from '../../shared/types.js';

const DOCUMENTS = ['canopy.json', 'agent_manifest.json', 'canopy_archive.json'] as const;
const DERIVED_FIELDS = ['last_modified_at', 'todo_id_high_water', 'comment_id_high_water'];

type Document = (typeof DOCUMENTS)[number];
type Json = null | boolean | number | string | Json[] | JsonObject;
type JsonObject = { [key: string]: Json };
type Value = Json | undefined;
type Snapshot = Partial<Record<Document, JsonObject>>;

interface Location {
  document: Document;
  path: string[];
}

export interface MetadataMergeChange extends Location {
  side: 'ours' | 'theirs' | 'both';
  kind: 'add' | 'edit' | 'delete';
}

export interface MetadataMergeConflict extends Location {
  kind: 'different-edits' | 'delete-edit' | 'array-order' | 'id-collision' | 'dangling-reference' | 'dependency-cycle';
  id?: string;
  locations?: Location[];
  relatedIds?: string[];
}

export interface MetadataMergePreview {
  changes: MetadataMergeChange[];
  conflicts: MetadataMergeConflict[];
  ignoredFields: string[];
}

interface GitMetadataMergePreview extends MetadataMergePreview {
  base: string;
  ours: string;
  theirs: string;
}

type EntryKey = (value: Json) => string | undefined;

interface ArrayPolicy {
  entryKey: EntryKey;
  exclusiveId?: boolean;
  unordered?: boolean;
  /** Rows without an ID are keyed by content (comments from before IDs). */
  legacyKeyed?: boolean;
}

function isObject(value: Value): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function get(object: Value, key: string): Value {
  return isObject(object) && Object.hasOwn(object, key) ? object[key] : undefined;
}

function stringField(value: Value, key: string): string | undefined {
  const field = get(value, key);
  return typeof field === 'string' && field.length > 0 ? field : undefined;
}

function idKey(value: Json): string | undefined {
  return stringField(value, 'id');
}

function legacyKey(value: Json): string {
  const canonical = JSON.stringify(value, (_key, child: Json) => isObject(child)
    ? Object.fromEntries(Object.entries(child).sort(([a], [b]) => a.localeCompare(b)))
    : child);
  return `legacy-${createHash('sha256').update(canonical).digest('hex').slice(0, 16)}`;
}

function archiveKey(value: Json): string | undefined {
  const kind = stringField(value, 'kind');
  const file = stringField(value, 'file_path');
  const project = stringField(value, 'project_id');
  const item = get(value, 'item');
  if (!kind || (!file && !project) || !isObject(item)) return undefined;
  return JSON.stringify([kind, file ? 'file' : 'project', file ?? project,
    stringField(item, 'id') ?? legacyKey(item), stringField(value, 'archived_at')]);
}

const ID_ROWS = { entryKey: idKey, exclusiveId: true };
const STRING_ROWS: ArrayPolicy = { entryKey: value => typeof value === 'string' ? value : undefined, unordered: true };

function tupleKey(...fields: string[]): EntryKey {
  return value => {
    const parts = fields.map(field => stringField(value, field));
    return parts.every(part => part !== undefined) ? JSON.stringify(parts) : undefined;
  };
}

function arrayPolicy({ document, path }: Location): ArrayPolicy | undefined {
  if (document === 'canopy_archive.json' && path.length === 1 && path[0] === 'items') {
    return { entryKey: archiveKey, exclusiveId: true };
  }
  if (document === 'agent_manifest.json' && path.length === 1 && path[0] === 'entries') return ID_ROWS;
  if (document !== 'canopy.json') return undefined;
  const [section, , collection, , field] = path;
  if (path.length === 3) {
    if (section === 'files') {
      if (collection === 'todos' || collection === 'lifecycle_marks') return ID_ROWS;
      if (collection === 'tags') return STRING_ROWS;
      if (collection === 'comments') {
        return { entryKey: value => isObject(value) ? idKey(value) ?? legacyKey(value) : undefined, exclusiveId: true, legacyKeyed: true };
      }
    }
    if (section === 'projects') {
      if (collection === 'todos' || collection === 'milestones') return ID_ROWS;
      if (collection === 'files' || collection === 'feature_ids') return STRING_ROWS;
    }
  }
  if (path.length === 5 && collection === 'todos' && (section === 'files' || section === 'projects')) {
    if (field === 'receipts') return ID_ROWS;
    if (field === 'tags' || field === 'owned_paths' || field === 'excluded_paths') return STRING_ROWS;
    if (field === 'dependencies') return { entryKey: tupleKey('type', 'task_id') };
    if (field === 'resources') return { entryKey: tupleKey('kind', 'role', 'ref') };
  }
  return undefined;
}

function indexArray(values: Json[], keyOf: EntryKey): Map<string, Json> | undefined {
  const index = new Map<string, Json>();
  for (const value of values) {
    const key = keyOf(value);
    if (key === undefined || index.has(key)) return undefined;
    index.set(key, value);
  }
  return index;
}

function childOf(location: Location, key: string): Location {
  return { document: location.document, path: [...location.path, key] };
}

function orderRows(
  rows: Map<string, Json>, backbone: string[], baseRows: Map<string, Json>, branches: Map<string, Json>[],
  preference: string[],
): Json[] | undefined {
  const outgoing = new Map<string, Set<string>>([...rows.keys()].map(key => [key, new Set()]));
  const incoming = new Map([...rows.keys()].map(key => [key, 0]));
  function connect(left: string, right: string) {
    const links = outgoing.get(left)!;
    if (links.has(right)) return;
    links.add(right);
    incoming.set(right, incoming.get(right)! + 1);
  }
  for (let i = 1; i < backbone.length; i++) connect(backbone[i - 1], backbone[i]);
  for (const branch of branches) {
    const present = [...branch.keys()].filter(key => rows.has(key));
    for (let i = 1; i < present.length; i++) {
      const left = present[i - 1];
      const right = present[i];
      if (!baseRows.has(left) || !baseRows.has(right)) connect(left, right);
    }
  }
  // Among rows that may come next, take the one earliest in `preference`
  // (ours, then theirs), so each side's appended run stays together instead
  // of alternating row by row.
  const rank = new Map(preference.map((key, index) => [key, index]));
  const rankOf = (key: string) => rank.get(key) ?? Number.MAX_SAFE_INTEGER;
  const ready = [...incoming].filter(([, count]) => count === 0).map(([key]) => key);
  const ordered: Json[] = [];
  while (ready.length) {
    let best = 0;
    for (let i = 1; i < ready.length; i++) if (rankOf(ready[i]) < rankOf(ready[best])) best = i;
    const [key] = ready.splice(best, 1);
    ordered.push(rows.get(key)!);
    for (const next of outgoing.get(key)!) {
      const remaining = incoming.get(next)! - 1;
      incoming.set(next, remaining);
      if (!remaining) ready.push(next);
    }
  }
  return ordered.length === rows.size ? ordered : undefined;
}

function mergeArray(
  base: Json[], ours: Json[], theirs: Json[], location: Location, preview: MetadataMergePreview,
): Json[] | undefined {
  const policy = arrayPolicy(location);
  if (!policy) return undefined;
  const legacyRows = (rows: Json[]) => rows.filter(row => isObject(row) && idKey(row) === undefined);
  if (policy.legacyKeyed && !isDeepStrictEqual(legacyRows(base), legacyRows(ours))
    && !isDeepStrictEqual(legacyRows(base), legacyRows(theirs)) && !isDeepStrictEqual(ours, theirs)) {
    // A comment without an ID is keyed by its content, so any edit to it,
    // or an ID backfilled on one side, reads as a delete plus an add. When
    // both sides changed those comments, let a person merge the list.
    preview.conflicts.push({ ...location, kind: 'different-edits' });
    return ours;
  }
  const baseRows = indexArray(base, policy.entryKey);
  const ourRows = indexArray(ours, policy.entryKey);
  const theirRows = indexArray(theirs, policy.entryKey);
  if (!baseRows || !ourRows || !theirRows) return undefined;

  // Only compare the relative order of records retained on both sides. Inserts
  // and removals do not by themselves reorder shared records.
  const retained = (key: string) => baseRows.has(key) && ourRows.has(key) && theirRows.has(key);
  const baseOrder = [...baseRows.keys()].filter(retained);
  const ourOrder = [...ourRows.keys()].filter(retained);
  const theirOrder = [...theirRows.keys()].filter(retained);
  const oursReordered = !policy.unordered && !isDeepStrictEqual(baseOrder, ourOrder);
  const theirsReordered = !policy.unordered && !isDeepStrictEqual(baseOrder, theirOrder);
  const first = theirsReordered && !oursReordered ? theirRows : ourRows;
  const keys = new Set([...first.keys(), ...ourRows.keys(), ...theirRows.keys(), ...baseRows.keys()]);
  const merged = new Map<string, Json>();
  for (const key of keys) {
    const ourRow = ourRows.get(key);
    const theirRow = theirRows.get(key);
    const sameRecordClaimed = policy.exclusiveId && isObject(ourRow) && isObject(theirRow) && !baseRows.has(key);
    const claimedId = sameRecordClaimed ? idKey(ourRow) ?? stringField(get(ourRow, 'item'), 'id') ?? key : undefined;
    const entry = mergeValue(baseRows.get(key), ourRow, theirRow, childOf(location, key), preview, claimedId);
    if (entry !== undefined) merged.set(key, entry);
  }
  if (policy.unordered) return [...merged.values()];
  const backbone = [...first.keys()].filter(key => baseRows.has(key) && merged.has(key));
  const ordered = orderRows(merged, backbone, baseRows, [ourRows, theirRows], [...keys]);
  if (!ordered || (oursReordered && theirsReordered && !isDeepStrictEqual(ourOrder, theirOrder))) {
    preview.conflicts.push({ ...location, kind: 'array-order' });
    return [...merged.values()];
  }
  if (oursReordered || theirsReordered) {
    preview.changes.push({ ...location, kind: 'edit', side: oursReordered && theirsReordered ? 'both' : oursReordered ? 'ours' : 'theirs' });
  }
  return ordered;
}

function mergeValue(
  base: Value, ours: Value, theirs: Value, location: Location, preview: MetadataMergePreview, recordId?: string,
): Value {
  if (isDeepStrictEqual(base, ours) && isDeepStrictEqual(base, theirs)) return base;
  if (recordId !== undefined && !isDeepStrictEqual(ours, theirs)) {
    preview.conflicts.push({ ...location, kind: 'id-collision', id: recordId });
    return ours;
  }

  if ((base === undefined || isObject(base)) && isObject(ours) && isObject(theirs)) {
    const keys = new Set([...Object.keys(ours), ...Object.keys(theirs), ...Object.keys(base ?? {})]);
    const merged: [string, Json][] = [];
    for (const key of keys) {
      const baseField = get(base, key);
      const ourField = get(ours, key);
      const theirField = get(theirs, key);
      const newProject = location.document === 'canopy.json' && location.path.length === 1 && location.path[0] === 'projects'
        && baseField === undefined && isObject(ourField) && isObject(theirField);
      const value = mergeValue(baseField, ourField, theirField, childOf(location, key), preview, newProject ? key : undefined);
      if (value !== undefined) merged.push([key, value]);
    }
    return Object.fromEntries(merged);
  }

  if ((base === undefined || Array.isArray(base)) && Array.isArray(ours) && Array.isArray(theirs)) {
    const merged = mergeArray(base ?? [], ours, theirs, location, preview);
    if (merged !== undefined) return merged;
  }

  const oursChanged = !isDeepStrictEqual(base, ours);
  const theirsChanged = !isDeepStrictEqual(base, theirs);
  if (oursChanged && theirsChanged && !isDeepStrictEqual(ours, theirs)) {
    preview.conflicts.push({ ...location, kind: ours === undefined || theirs === undefined ? 'delete-edit' : 'different-edits' });
    return ours;
  }
  const value = oursChanged ? ours : theirs;
  preview.changes.push({
    ...location,
    side: oursChanged && theirsChanged ? 'both' : oursChanged ? 'ours' : 'theirs',
    kind: base === undefined ? 'add' : value === undefined ? 'delete' : 'edit',
  });
  return value;
}

interface OwnedId {
  id: string;
  kind: string;
  records: Array<{ location: Location; value: Json; owner?: string }>;
}

function collectIds(snapshot: Snapshot): Map<string, OwnedId> {
  const ids = new Map<string, OwnedId>();
  function index(kind: string, id: string, location: Location, value: Json, owner?: string) {
    const key = JSON.stringify([kind, id]);
    const existing = ids.get(key) ?? { id, kind, records: [] };
    existing.records.push({ location, value, owner });
    ids.set(key, existing);
  }
  function add(kind: string, id: string | undefined, location: Location, value: Json, owner?: string) {
    if (!id) return;
    index(kind, id, location, value, owner);
    // Aliases occupy their own record namespace but have no references of their own.
    const aliases = kind === 'todo' || kind === 'project' ? get(value, 'aliases') : undefined;
    if (Array.isArray(aliases)) for (const alias of aliases) {
      if (typeof alias === 'string') index(kind, alias, location, null, owner);
    }
  }

  const canopy = snapshot['canopy.json'];
  for (const section of ['files', 'projects']) {
    const owners = get(canopy, section);
    if (!isObject(owners)) continue;
    for (const [owner, card] of Object.entries(owners)) {
      if (section === 'projects') {
        add('project', stringField(card, 'id') ?? owner, { document: 'canopy.json', path: [section, owner] }, card, owner);
      }
      for (const [field, kind] of [['todos', 'todo'], ['comments', 'comment']]) {
        const rows = get(card, field);
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
          const id = idKey(row);
          if (id) add(kind, id, { document: 'canopy.json', path: [section, owner, field, id] }, row, owner);
        }
      }
    }
  }
  const items = get(snapshot['canopy_archive.json'], 'items');
  if (Array.isArray(items)) {
    for (const row of items) {
      const kind = stringField(row, 'kind');
      const key = archiveKey(row);
      const item = get(row, 'item');
      if (kind && key && isObject(item)) {
        const owner = stringField(row, 'file_path') ?? stringField(row, 'project_id');
        add(kind, idKey(item), { document: 'canopy_archive.json', path: ['items', key] }, item, owner);
      }
    }
  }
  const activity = get(snapshot['agent_manifest.json'], 'entries');
  if (Array.isArray(activity)) {
    for (const entry of activity) {
      const id = idKey(entry);
      if (id) add('activity', id, { document: 'agent_manifest.json', path: ['entries', id] }, entry);
    }
  }
  return ids;
}

const DEPENDENCY_TYPES = new Set<string>(TASK_DEPENDENCY_TYPES);

function validateTaskReferences(project: Json, location: Location, conflicts: MetadataMergeConflict[]) {
  const rows = get(project, 'todos');
  if (!Array.isArray(rows)) return;
  const milestones = get(project, 'milestones');
  const milestoneIds = new Set(Array.isArray(milestones) ? milestones.map(idKey) : []);
  const taskIds = new Set(rows.map(idKey));
  const tasks = rows.flatMap(row => {
    const id = idKey(row);
    if (!id) return [];
    const taskLocation = childOf(childOf(location, 'todos'), id);
    const milestoneId = stringField(row, 'milestone_id');
    if (milestoneId && !milestoneIds.has(milestoneId)) {
      conflicts.push({ ...childOf(taskLocation, 'milestone_id'), kind: 'dangling-reference', id: milestoneId });
    }
    const dependencies: TaskDependency[] = [];
    const source = get(row, 'dependencies');
    const seen = new Set<string>();
    for (const dependency of Array.isArray(source) ? source : []) {
      const taskId = stringField(dependency, 'task_id');
      const type = stringField(dependency, 'type');
      if (!taskId || !type || !DEPENDENCY_TYPES.has(type)) continue;
      const key = JSON.stringify([type, taskId]);
      const target = childOf(childOf(taskLocation, 'dependencies'), key);
      if (seen.has(key)) {
        conflicts.push({ ...target, kind: 'id-collision', id: taskId });
      } else if (!taskIds.has(taskId)) {
        conflicts.push({ ...target, kind: 'dangling-reference', id: taskId });
      } else if (taskId === id) {
        conflicts.push({ ...target, kind: 'dependency-cycle', relatedIds: [id] });
      } else {
        dependencies.push({ type: type as TaskDependencyType, taskId });
      }
      seen.add(key);
    }
    return [{ id, dependencies }];
  });
  // The shared checker consumes only task identity and blocking dependencies.
  for (const cycle of findProjectTaskDependencyCycles(tasks as Task[])) {
    conflicts.push({ ...childOf(location, 'todos'), kind: 'dependency-cycle', relatedIds: cycle });
  }
}

/** A reference issue and the full reference value it is about, for comparing issues across snapshots. */
const referenceValues = new WeakMap<MetadataMergeConflict, Json>();

function findReferenceConflicts(snapshot: Snapshot, ids: Map<string, OwnedId>): MetadataMergeConflict[] {
  const conflicts: MetadataMergeConflict[] = [];
  for (const { kind, records } of ids.values()) {
    if (kind !== 'todo') continue;
    for (const { location, value } of records) {
      const source = get(value, 'source_comment');
      if (!isObject(source)) continue;
      const id = stringField(source, 'comment_id');
      const file = stringField(source, 'file');
      const createdAt = stringField(source, 'created_at');
      const matches = ids.get(JSON.stringify(['comment', id]))?.records.filter(comment => {
        const date = stringField(comment.value, 'created_at');
        return comment.owner === file && date && (!createdAt || date === createdAt);
      });
      if (matches?.length !== 1) {
        const issue: MetadataMergeConflict = { ...childOf(location, 'source_comment'), kind: 'dangling-reference', id };
        referenceValues.set(issue, source);
        conflicts.push(issue);
      }
    }
  }

  const canopy = snapshot['canopy.json'];
  const features = get(canopy, 'features');
  const files = get(canopy, 'files');
  if (isObject(files)) {
    for (const [file, card] of Object.entries(files)) {
      const id = stringField(card, 'feature_id');
      if (id && get(features, id) === undefined) {
        conflicts.push({ document: 'canopy.json', path: ['files', file, 'feature_id'], kind: 'dangling-reference', id });
      }
    }
  }
  const projects = get(canopy, 'projects');
  if (isObject(projects)) {
    for (const [id, project] of Object.entries(projects)) {
      const location: Location = { document: 'canopy.json', path: ['projects', id] };
      validateTaskReferences(project, location, conflicts);
      const featuresUsed = get(project, 'feature_ids');
      for (const feature of Array.isArray(featuresUsed) ? featuresUsed : []) {
        if (typeof feature === 'string' && get(features, feature) === undefined) {
          conflicts.push({ ...childOf(location, 'feature_ids'), kind: 'dangling-reference', id: feature });
        }
      }
    }
  }
  return conflicts;
}

function withoutDerivedFields(document: JsonObject | undefined): JsonObject | undefined {
  return document && Object.fromEntries(Object.entries(document).filter(([key]) => !DERIVED_FIELDS.includes(key)));
}

/**
 * Restores the ID high-water counters as the largest on any side. The legacy
 * `last_modified_at` is left out of the result: CanopyTag no longer writes it.
 */
function preserveDerivedFields(merged: JsonObject, sources: readonly (JsonObject | undefined)[]): void {
  for (const key of DERIVED_FIELDS.slice(1)) {
    const counters = sources.map(source => get(source, key))
      .filter((value): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
    if (counters.length) merged[key] = Math.max(...counters);
  }
}

function reconcile(base: Snapshot, ours: Snapshot, theirs: Snapshot): { preview: MetadataMergePreview; candidate: Snapshot } {
  const preview: MetadataMergePreview = { changes: [], conflicts: [], ignoredFields: [] };
  const merged: Snapshot = {};
  for (const document of DOCUMENTS) {
    const source = [base[document], ours[document], theirs[document]] as const;
    const inputs = document === 'canopy.json' ? source.map(withoutDerivedFields) : source;
    if (document === 'canopy.json') {
      preview.ignoredFields = DERIVED_FIELDS.filter(key =>
        !isDeepStrictEqual(get(source[0], key), get(source[1], key)) || !isDeepStrictEqual(get(source[0], key), get(source[2], key)));
    }
    const result = mergeValue(inputs[0], inputs[1], inputs[2], { document, path: [] }, preview);
    if (isObject(result)) {
      if (document === 'canopy.json') {
        // The equal/one-sided cases can return an input object. Copy it before
        // restoring derived fields so the comparison snapshots stay immutable.
        const candidate = { ...result };
        preserveDerivedFields(candidate, source);
        const keys = new Set([...Object.keys(source[1] ?? {}), ...Object.keys(source[2] ?? {}), ...Object.keys(candidate)]);
        merged[document] = Object.fromEntries([...keys].flatMap(key => Object.hasOwn(candidate, key) ? [[key, candidate[key]]] : []));
      } else {
        merged[document] = result;
      }
    }
  }

  const baseIds = collectIds(base);
  const mergedIds = collectIds(merged);
  const locationKeys = (records: OwnedId['records'] | undefined) => records?.map(record => JSON.stringify(record.location)).sort();
  for (const [key, { id, records }] of mergedIds) {
    if (records.length > 1 && !isDeepStrictEqual(locationKeys(baseIds.get(key)?.records), locationKeys(records))) {
      const locations = records.map(record => record.location);
      preview.conflicts.push({ ...locations[0], kind: 'id-collision', id, locations });
    }
  }
  if (!preview.conflicts.length) {
    // Blame the merge only for reference problems it made. A dangling
    // reference already on either side (an archived linked comment, whose
    // archive a one-document merge cannot see) is not new. The comparison
    // uses the whole reference, so a different target at the same TODO still
    // counts. A dependency cycle counts as pre-existing only in base:
    // combining two sides' edges is how a merge makes one.
    const issueKey = (issue: MetadataMergeConflict) => JSON.stringify([issue, referenceValues.get(issue) ?? null]);
    const preexisting = new Set([
      ...findReferenceConflicts(base, baseIds),
      ...[ours, theirs].flatMap(side => findReferenceConflicts(side, collectIds(side)))
        .filter(issue => issue.kind === 'dangling-reference'),
    ].map(issueKey));
    preview.conflicts.push(...findReferenceConflicts(merged, mergedIds).filter(issue => !preexisting.has(issueKey(issue))));
  }
  return { preview, candidate: merged };
}

/**
 * How many records a merge changed: Activity entries, TODOs, comments and
 * so on, plus top-level fields, rather than every field-level change.
 */
export function countChangedRecords(changes: MetadataMergeChange[]): number {
  const records = new Set(changes.map(change => {
    for (let depth = 1; depth < change.path.length; depth++) {
      if (arrayPolicy({ document: change.document, path: change.path.slice(0, depth) })) {
        return JSON.stringify([change.document, change.path.slice(0, depth + 1)]);
      }
    }
    return JSON.stringify([change.document, change.path]);
  }));
  return records.size;
}

export function previewMetadataMerge(base: Snapshot, ours: Snapshot, theirs: Snapshot): MetadataMergePreview {
  return reconcile(base, ours, theirs).preview;
}

export type MetadataDocument = Document;

/** The metadata document a path names, by file name, or undefined for any other file. */
export function metadataDocumentFor(filePath: string): MetadataDocument | undefined {
  const name = filePath.split(/[\\/]/).pop() ?? '';
  return DOCUMENTS.find(document => document === name);
}

/**
 * Three-way merge of one metadata document, as a Git merge driver sees it:
 * each side parsed, undefined where the file is absent. The same rules as
 * `merge --preview`; `content` is the merged document, set only when there
 * are no conflicts.
 */
export function mergeMetadataDocument(
  document: MetadataDocument, base: JsonObject | undefined, ours: JsonObject | undefined, theirs: JsonObject | undefined,
): { content?: JsonObject; preview: MetadataMergePreview } {
  const { preview, candidate } = reconcile({ [document]: base }, { [document]: ours }, { [document]: theirs });
  return { preview, ...(preview.conflicts.length ? {} : { content: candidate[document] }) };
}

function git(repoRoot: string, args: string[]): string {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot, encoding: 'utf8', timeout: 15_000, maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    });
  } catch (error) {
    const failure = error as Error & { stderr?: string };
    throw new Error(failure.stderr?.trim() || failure.message);
  }
}

function readGitSnapshot(repoRoot: string, commit: string): Snapshot {
  const paths = DOCUMENTS.map(name => `canopytag/${name}`);
  const snapshot: Snapshot = {};
  const entries = git(repoRoot, ['ls-tree', '--full-tree', '-z', commit, '--', ...paths]);
  for (const entry of entries.split('\0').filter(Boolean)) {
    const [identity, file] = entry.split('\t');
    const [, type, blob] = identity.split(' ');
    const document = DOCUMENTS.find(name => file === `canopytag/${name}`);
    if (!document) continue;
    if (type !== 'blob') throw new Error(`${file} at ${commit} must be a JSON file.`);
    const raw = git(repoRoot, ['cat-file', 'blob', blob]);
    try {
      const parsed = parseMetadataJson(raw, document) as Value;
      if (!isObject(parsed)) throw new Error('Expected a JSON object.');
      if (document === 'canopy.json' && (typeof parsed.version !== 'number' || !isObject(parsed.files))) {
        throw new Error('Expected a numeric version and a files object.');
      }
      if (document === 'agent_manifest.json' && parsed.entries !== undefined && !Array.isArray(parsed.entries)) {
        throw new Error('Expected an entries array.');
      }
      if (document === 'canopy_archive.json' && !Array.isArray(parsed.items)) throw new Error('Expected an items array.');
      snapshot[document] = parsed;
    } catch (error) {
      throw new Error(`Invalid ${file} at ${commit}: ${(error as Error).message}`);
    }
  }
  return snapshot;
}

export function previewGitMetadataMerge(
  repoRoot: string, refs: { ours: string; theirs: string; base?: string },
): { preview: GitMetadataMergePreview; candidate: Snapshot } {
  const resolveCommit = (ref: string) => git(repoRoot, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim();
  const ours = resolveCommit(refs.ours);
  const theirs = resolveCommit(refs.theirs);
  let base: string;
  if (refs.base !== undefined) {
    base = resolveCommit(refs.base);
    for (const [side, commit] of [['ours', ours], ['theirs', theirs]]) {
      try {
        git(repoRoot, ['merge-base', '--is-ancestor', base, commit]);
      } catch (error) {
        throw new Error(`The specified base must be a common ancestor. Could not verify it against ${side}: ${(error as Error).message}`);
      }
    }
  } else {
    let bases: string[];
    try {
      bases = git(repoRoot, ['merge-base', '--all', ours, theirs]).trim().split(/\s+/);
    } catch (error) {
      throw new Error(`Could not determine a merge base for ${refs.ours} and ${refs.theirs}: ${(error as Error).message}`);
    }
    if (bases.length !== 1) throw new Error('Multiple merge bases found. Choose the comparison base with --base.');
    [base] = bases;
  }
  const snapshots = new Map([...new Set([base, ours, theirs])].map(commit => [commit, readGitSnapshot(repoRoot, commit)]));
  const result = reconcile(snapshots.get(base)!, snapshots.get(ours)!, snapshots.get(theirs)!);
  return { preview: { base, ours, theirs, ...result.preview }, candidate: result.candidate };
}

export function writeMetadataMergeCandidate(
  repoRoot: string, outputDirectory: string, result: ReturnType<typeof previewGitMetadataMerge>,
): { directory: string; files: Document[]; absent: Document[] } {
  if (result.preview.conflicts.length) throw new Error('Resolve the metadata conflicts before exporting a merge candidate.');
  const output = path.resolve(outputDirectory);
  const directory = path.join(fs.realpathSync.native(path.dirname(output)), path.basename(output));
  const gitDirectories = git(repoRoot, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']).trim().split(/\r?\n/);
  for (const gitDirectory of gitDirectories) {
    const relative = path.relative(fs.realpathSync.native(gitDirectory), directory);
    if (relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
      throw new Error('The output directory must be outside Git’s internal directories.');
    }
  }

  fs.mkdirSync(directory);
  const files: Document[] = [];
  try {
    for (const document of DOCUMENTS) {
      const content = result.candidate[document];
      if (content === undefined) continue;
      const file = path.join(directory, document);
      const descriptor = fs.openSync(file, 'wx');
      files.push(document);
      try {
        fs.writeFileSync(descriptor, JSON.stringify(content, null, 2) + '\n', 'utf8');
      } finally {
        fs.closeSync(descriptor);
      }
    }
  } catch (error) {
    for (const document of files) fs.unlinkSync(path.join(directory, document));
    fs.rmdirSync(directory);
    throw error;
  }
  return { directory, files, absent: DOCUMENTS.filter(document => !files.includes(document)) };
}
