import fs from 'fs';
import path from 'path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { snakeToCamel, camelToSnake } from '../../shared/case-transform';
import type { Canopy, CanopySettings, CanopyArchive, ArchiveRetention } from '../../shared/types';
import { parseMetadataJson, readMetadataFile } from './metadata-json.js';
import { withFileLock } from './file-lock.js';

export function atomicWrite(filePath: string, content: string): void {
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, content, 'utf-8');
  fs.renameSync(tmp, filePath);
}

/**
 * Resolve the canopy directory for a repo.
 * CanopyTag uses the visible `canopytag/` directory for agent discoverability.
 */
export function resolveCanopyDir(repoRoot: string): string {
  return path.join(repoRoot, 'canopytag');
}

const EMPTY_CANOPY: Canopy = {
  version: 1,
  repoRoot: '',
  files: {},
  features: {},
  projects: {},
  scopeSets: {},
};

export function parseJsonFile(filePath: string): unknown {
  const text = fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '');
  return JSON.parse(text);
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function validateCanopyShape(obj: unknown): Canopy {
  if (!isPlainObject(obj)) {
    throw new Error('Invalid canopy.json: expected a JSON object');
  }
  if (typeof obj.version !== 'number') {
    throw new Error(
      `Invalid canopy.json: 'version' must be a number (got ${obj.version === undefined ? 'undefined' : typeof obj.version})`
    );
  }
  if (!isPlainObject(obj.files)) {
    const got = Array.isArray(obj.files) ? 'array' : obj.files === null ? 'null' : typeof obj.files;
    throw new Error(`Invalid canopy.json: 'files' must be an object (got ${got})`);
  }
  if (obj.features !== undefined && !isPlainObject(obj.features)) {
    const got = Array.isArray(obj.features) ? 'array' : obj.features === null ? 'null' : typeof obj.features;
    throw new Error(`Invalid canopy.json: 'features' must be an object (got ${got})`);
  }
  if (obj.projects !== undefined && !isPlainObject(obj.projects)) {
    const got = Array.isArray(obj.projects) ? 'array' : obj.projects === null ? 'null' : typeof obj.projects;
    throw new Error(`Invalid canopy.json: 'projects' must be an object (got ${got})`);
  }
  if (obj.scopeSets !== undefined && !isPlainObject(obj.scopeSets)) {
    const got = Array.isArray(obj.scopeSets) ? 'array' : obj.scopeSets === null ? 'null' : typeof obj.scopeSets;
    throw new Error(`Invalid canopy.json: 'scope_sets' must be an object (got ${got})`);
  }
  return {
    ...obj,
    features: obj.features ?? {},
    projects: obj.projects ?? {},
    scopeSets: obj.scopeSets ?? {},
  } as Canopy;
}

/** A canopy from JSON text, such as `git show <ref>:canopytag/canopy.json` prints it. */
export function parseCanopyText(text: string): Canopy {
  return validateCanopyShape(snakeToCamel(parseMetadataJson(text, 'canopy.json')));
}

export function readCanopy(filePath: string): Canopy {
  if (!fs.existsSync(filePath)) {
    return structuredClone(EMPTY_CANOPY);
  }
  const raw = readMetadataFile(filePath);
  return validateCanopyShape(snakeToCamel(raw));
}

/**
 * Writes the record. `last_modified_at` is dropped rather than refreshed: a
 * field that every write changes is a merge conflict between any two
 * branches. Git history says when the record changed.
 */
export function writeCanopy(filePath: string, canopy: Canopy): string {
  const { lastModifiedAt: _legacy, ...updated } = canopy;
  const snake = camelToSnake(updated);
  const content = JSON.stringify(snake, null, 2) + '\n';
  atomicWrite(filePath, content);
  return content;
}

export function withCanopyMetadataLock<T>(canopyPath: string, operation: () => T): T {
  const parent = path.resolve(path.dirname(canopyPath));
  const directory = fs.existsSync(parent) ? fs.realpathSync.native(parent)
    : path.join(fs.realpathSync.native(path.dirname(parent)), path.basename(parent));
  const resolved = path.join(directory, path.basename(canopyPath));
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const hash = createHash('sha256').update(key).digest('hex');
  const lockPath = path.join(os.tmpdir(), `canopytag-metadata-${hash}.lock`);
  return withFileLock(lockPath, 'CanopyTag metadata is busy. Retry shortly.', operation);
}

function numericId(id: string | undefined, prefix: 'RT' | 'T' | 'RC'): number {
  if (!id?.startsWith(`${prefix}-`) || !/^\d+$/.test(id.slice(3))) return 0;
  const value = Number(id.slice(3));
  return Number.isSafeInteger(value) ? value : 0;
}

export function reserveTodoId(canopy: Canopy, id: string): void {
  const legacyNumber = numericId(id, 'RT') || numericId(id, 'T');
  if (legacyNumber) canopy.todoIdHighWater = Math.max(canopy.todoIdHighWater ?? 0, legacyNumber);
}

export function reserveCommentId(canopy: Canopy, id: string | undefined): void {
  const legacyNumber = numericId(id, 'RC');
  if (legacyNumber) canopy.commentIdHighWater = Math.max(canopy.commentIdHighWater ?? 0, legacyNumber);
}

// Preserve stable IDs for older comments that the web reader still encounters
// without a persisted ID. New comments use independently allocated IDs.
export function ensureCommentIds(canopy: Canopy, archive?: CanopyArchive): void {
  let max = canopy.commentIdHighWater ?? 0;
  for (const file of Object.values(canopy.files)) {
    for (const c of file.comments ?? []) {
      max = Math.max(max, numericId(c.id, 'RC'));
    }
  }
  for (const entry of archive?.items ?? []) {
    if (entry.kind === 'comment') max = Math.max(max, numericId(entry.item.id, 'RC'));
  }
  for (const file of Object.values(canopy.files)) {
    for (const c of file.comments ?? []) {
      if (!c.id) {
        c.id = `RC-${String(++max).padStart(3, '0')}`;
        reserveCommentId(canopy, c.id);
      }
    }
  }
}

// ---- Settings ----

const DEFAULT_SETTINGS: CanopySettings = { archiveRetention: '7d' };
const VALID_RETENTIONS = new Set<string>(['off', '1d', '7d', '30d']);

function glanceSettings(value: unknown): CanopySettings['glance'] | undefined {
  if (!isPlainObject(value)) return undefined;
  const glance: NonNullable<CanopySettings['glance']> = {};
  for (const key of ['since', 'claims', 'prs'] as const) {
    if (typeof value[key] === 'string' && (value[key] as string).trim()) glance[key] = (value[key] as string).trim();
  }
  return Object.keys(glance).length ? glance : undefined;
}

export function readSettings(settingsPath: string): CanopySettings {
  try {
    if (fs.existsSync(settingsPath)) {
      const raw = parseJsonFile(settingsPath);
      const parsed = snakeToCamel(raw) as Record<string, unknown>;
      return {
        archiveRetention: VALID_RETENTIONS.has(parsed.archiveRetention as string)
          ? (parsed.archiveRetention as ArchiveRetention)
          : DEFAULT_SETTINGS.archiveRetention,
        analyticsEnabled: typeof parsed.analyticsEnabled === 'boolean'
          ? parsed.analyticsEnabled
          : undefined,
        ...(glanceSettings(parsed.glance) ? { glance: glanceSettings(parsed.glance) } : {}),
      };
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_SETTINGS };
}

export function writeSettings(settingsPath: string, settings: CanopySettings): void {
  const validated: CanopySettings = {
    archiveRetention: VALID_RETENTIONS.has(settings.archiveRetention)
      ? settings.archiveRetention
      : DEFAULT_SETTINGS.archiveRetention,
  };
  if (typeof settings.analyticsEnabled === 'boolean') {
    validated.analyticsEnabled = settings.analyticsEnabled;
  }
  // Keep the CLI's glance defaults: the web UI does not edit them, and a
  // settings save must not drop them.
  const stored = () => {
    try {
      return fs.existsSync(settingsPath) ? readSettings(settingsPath).glance : undefined;
    } catch {
      return undefined;
    }
  };
  const glance = glanceSettings(settings.glance) ?? stored();
  if (glance) validated.glance = glance;
  atomicWrite(settingsPath, JSON.stringify(camelToSnake(validated), null, 2) + '\n');
}

// ---- Archive ----

export function readArchive(archivePath: string): CanopyArchive {
  if (!fs.existsSync(archivePath)) return { version: 1, items: [] };
  const archive = snakeToCamel(readMetadataFile(archivePath));
  if (!isPlainObject(archive) || !Array.isArray(archive.items)) {
    throw new Error('Invalid canopy_archive.json: expected an items array.');
  }
  return archive as unknown as CanopyArchive;
}

export function readRepoArchive(canopyPath: string): CanopyArchive {
  return readArchive(path.join(path.dirname(canopyPath), 'canopy_archive.json'));
}

export function writeArchive(archivePath: string, archive: CanopyArchive): void {
  atomicWrite(archivePath, JSON.stringify(camelToSnake(archive), null, 2) + '\n');
}

export function writeCanopyAndSidecar(canopyPath: string, canopy: Canopy, writeSidecar: () => void): void {
  const original = fs.existsSync(canopyPath) ? fs.readFileSync(canopyPath, 'utf-8') : undefined;
  const written = writeCanopy(canopyPath, canopy);
  try {
    writeSidecar();
  } catch (error) {
    if (fs.readFileSync(canopyPath, 'utf-8') !== written) {
      throw new Error('Sidecar could not be saved and metadata changed during the update.', { cause: error });
    }
    if (original === undefined) fs.unlinkSync(canopyPath);
    else atomicWrite(canopyPath, original);
    throw error;
  }
}

export function saveCanopyWithArchiveSweep(
  canopyPath: string, canopy: Canopy, archivePath: string, archive: CanopyArchive, retention: ArchiveRetention,
): void {
  if (runArchiveSweep(canopy, archive, retention).swept) {
    writeCanopyAndSidecar(canopyPath, canopy, () => writeArchive(archivePath, archive));
  } else {
    writeCanopy(canopyPath, canopy);
  }
}

export function loadCanopyForWeb(canopyPath: string, retention?: ArchiveRetention): Canopy {
  const canopy = readCanopy(canopyPath);
  const needsCommentIds = Object.values(canopy.files).some(file => file.comments?.some(comment => !comment.id));
  if (!retention && !needsCommentIds) return canopy;
  const archivePath = path.join(path.dirname(canopyPath), 'canopy_archive.json');
  const archive = readArchive(archivePath);
  if (needsCommentIds) ensureCommentIds(canopy, archive);
  if (retention && runArchiveSweep(canopy, archive, retention).swept) {
    writeCanopyAndSidecar(canopyPath, canopy, () => writeArchive(archivePath, archive));
  }
  return canopy;
}

export function runArchiveSweep(
  canopy: Canopy,
  archive: CanopyArchive,
  retention: ArchiveRetention,
): { canopy: Canopy; archive: CanopyArchive; swept: number } {
  if (retention === 'off') return { canopy, archive, swept: 0 };

  const retentionMs: Record<string, number> = { '1d': 86400000, '7d': 604800000, '30d': 2592000000 };
  const cutoff = Date.now() - retentionMs[retention];
  let swept = 0;

  for (const [filePath, file] of Object.entries(canopy.files)) {
    if (!file.todos?.length) continue;
    const keep: typeof file.todos = [];
    for (const todo of file.todos) {
      if (todo.status === 'done') {
        const doneTime = new Date(todo.completedAt ?? todo.createdAt).getTime();
        if (doneTime < cutoff) {
          reserveTodoId(canopy, todo.id);
          archive.items.push({
            archivedAt: new Date().toISOString(),
            filePath,
            kind: 'todo',
            item: todo,
          });
          swept++;
          continue;
        }
      }
      keep.push(todo);
    }
    file.todos = keep;
  }

  return { canopy, archive, swept };
}
