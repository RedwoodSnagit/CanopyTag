import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import type { Canopy, CanopyArchive, Todo } from '../../shared/types.js';
import { todoNames } from '../../shared/todo-ids.js';
import { atomicWrite } from './canopy.js';
import { withFileLock } from './file-lock.js';
import { resolveCoordinationDir } from './git-repo.js';
import { readMetadataFile } from './metadata-json.js';
import { createRecordId } from './record-id.js';

const counterSchema = z.object({
  version: z.literal(1),
  last: z.number().int().safe().nonnegative(),
  // Tickets above this initial legacy range may have been issued on other branches.
  initial: z.number().int().safe().nonnegative().optional(),
  // Replaying the migration in a sibling worktree must give the same task the same ticket.
  assigned: z.record(z.string(), z.object({ id: z.string().regex(/^T-[1-9]\d*$/), created: z.string() })),
}).strict();
export type Counter = z.infer<typeof counterSchema>;

export function numericTicket(id: string): number {
  const match = /^(?:RT|T)-(\d+)$/.exec(id);
  if (!match) return 0;
  const n = Number(match[1]);
  if (!Number.isSafeInteger(n)) throw new Error('Invalid TODO number: ' + id);
  return n;
}

export function nextTicket(counter: Counter): string {
  if (!Number.isSafeInteger(counter.last + 1)) throw new Error('TODO number range exhausted.');
  return 'T-' + ++counter.last;
}

export function ticketFloor(canopy: Canopy, todos: Todo[]): number {
  let last = canopy.todoIdHighWater ?? 0;
  if (!Number.isSafeInteger(last) || last < 0) throw new Error('Invalid todo_id_high_water.');
  for (const todo of todos) for (const name of todoNames(todo)) last = Math.max(last, numericTicket(name));
  return last;
}

/**
 * A Git common directory is shared by worktrees but is local to one clone.
 * New, standalone repositories can start issuing immediately. A clone with
 * remotes or existing tickets must explicitly become the issuer. A missing
 * or damaged store must never silently reset an existing sequence.
 */
export function ticketStore(canopyPath: string): string | undefined {
  const root = path.dirname(path.dirname(path.resolve(canopyPath)));
  if (!fs.existsSync(path.join(root, '.git'))) return undefined;
  return path.join(resolveCoordinationDir(root), 'canopytag-tickets.sqlite');
}

// Keep the previous path as a version guard. A JSON-only binary must never
// start a second sequence. The guard also holds the pre-upgrade snapshot.
function legacyPath(file: string) {
  return file.endsWith('.sqlite') ? file.slice(0, -7) + '.json' : file + '.json';
}

const guardSchema = z.object({ version: z.literal(2), database: z.string(), previous: counterSchema }).strict();

function legacyState(file: string) {
  const legacy = legacyPath(file);
  if (!fs.existsSync(legacy)) return undefined;
  const raw = readMetadataFile(legacy);
  if ((raw as { version?: number } | null)?.version === 2) return guardSchema.parse(raw);
  return counterSchema.parse(raw);
}

export function hasTicketIssuer(file: string): boolean {
  return fs.existsSync(legacyPath(file));
}

function checked(state: Counter): Counter {
  const reserved = new Set<string>();
  if ((state.initial ?? 0) > state.last) throw new Error('Invalid initial TODO range.');
  for (const row of Object.values(state.assigned)) {
    if (numericTicket(row.id) > state.last) throw new Error('TODO counter is behind its reservations.');
    if (reserved.has(row.id)) throw new Error('Duplicate TODO reservation: ' + row.id);
    reserved.add(row.id);
  }
  return state;
}

type Db = Database.Database;
type Header = { identity: string; last: number | null; initial: number | null };
const missing = 'Missing or mismatched TODO database. Restore the issuing clone’s SQLite counter before continuing.';

function header(db: Db): Header {
  const row = db.prepare('SELECT identity, last, initial FROM counter WHERE singleton = 1').get() as Header | undefined;
  if (!row) throw new Error(missing);
  return row;
}

function initialize(db: Db, file: string) {
  if (db.pragma('user_version', { simple: true }) !== 0) return;
  // Commit a durable database identity before sealing the legacy file. A
  // crash after sealing can retry the import only in this exact database.
  db.transaction(() => {
    if (db.pragma('user_version', { simple: true }) !== 0) return;
    if (legacyState(file)?.version === 2) throw new Error(missing);
    if (db.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get()) throw new Error('Unexpected TODO database.');
    db.exec(`
      CREATE TABLE counter (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1), identity TEXT NOT NULL,
        last INTEGER CHECK(last >= 0), initial INTEGER CHECK(initial >= 0 AND initial <= last)
      ) STRICT;
      INSERT INTO counter(singleton, identity) VALUES(1, lower(hex(randomblob(16))));
      CREATE TABLE reservations (
        original TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, created TEXT NOT NULL
      ) STRICT;
      PRAGMA user_version = 1;
    `);
  }).immediate();
}

function load(db: Db | undefined, file: string): Counter {
  const legacy = legacyState(file);
  const version = db?.pragma('user_version', { simple: true }) ?? 0;
  if (version !== 0 && version !== 1) throw new Error('Unknown TODO database version.');
  const row = db && version === 1 ? header(db) : undefined;
  if (legacy?.version !== 2) {
    if (row && row.last !== null) throw new Error(missing);
    return checked(legacy ?? { version: 1, last: 0, assigned: {} });
  }
  if (!db || !row || row.identity !== legacy.database) throw new Error(missing);
  if (row.last === null) return checked(legacy.previous);
  const entries = db.prepare('SELECT original, id, created FROM reservations').all() as
    { original: string; id: string; created: string }[];
  const assigned = Object.fromEntries(entries.map(({ original, id, created }) => [original, { id, created }]));
  return checked(counterSchema.parse({ version: 1, last: row.last, initial: row.initial ?? undefined, assigned }));
}

export function readCounter(file: string): Counter {
  if (!fs.existsSync(file)) return load(undefined, file);
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    return db.transaction(() => load(db, file))();
  } finally {
    db.close();
  }
}

/** Return a ticket only after SQLite has committed it. Metadata writes may leave gaps. */
export function reserveTickets<T>(file: string, fn: (counter: Counter, db: Db) => T): T {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const existing = fs.existsSync(file) || legacyState(file)?.version === 2;
  if (existing && !fs.existsSync(file)) throw new Error(missing);
  const db = new Database(file, { timeout: 5000, fileMustExist: existing });
  try {
    initialize(db, file);
    return db.transaction(() => {
      const row = header(db);
      const reserve = () => {
        const state = load(db, file);
        const original = row.last === null ? structuredClone(state) : undefined;
        const known = new Set(row.last === null ? [] : Object.keys(state.assigned));
        const result = fn(state, db);
        checked(state);
        if (row.last !== null && state.last < row.last) throw new Error('Cannot rewind the TODO counter.');
        db.prepare('UPDATE counter SET last = ?, initial = ? WHERE singleton = 1').run(state.last, state.initial ?? null);
        const insert = db.prepare('INSERT INTO reservations(original, id, created) VALUES (?, ?, ?)');
        for (const [key, value] of Object.entries(state.assigned)) {
          if (!known.has(key)) insert.run(key, value.id, value.created);
        }
        if (original) {
          atomicWrite(legacyPath(file), JSON.stringify({ version: 2, database: row.identity, previous: original }, null, 2) + '\n');
        }
        return result;
      };
      // SQLite already serializes new clients. Only the one-time handoff
      // also waits for an old JSON writer to finish, before reading its data.
      return row.last === null
        ? withFileLock(legacyPath(file) + '.lock', 'Previous TODO writer busy. Retry shortly.', reserve)
        : reserve();
    }).immediate();
  } finally {
    db.close();
  }
}

export function issueTicket(canopyPath: string | undefined, canopy: Canopy, archive: CanopyArchive): string {
  const provisional = () => createRecordId('RT');
  if (!canopyPath) return provisional();
  const owners = [...Object.values(canopy.files), ...Object.values(canopy.projects ?? {})];
  const todos = owners.flatMap(owner => owner.todos ?? []);
  for (const row of archive.items) if (row.kind === 'todo') todos.push(row.item);
  const floor = ticketFloor(canopy, todos);
  try {
    const file = ticketStore(canopyPath);
    if (!file) return provisional();
    if (!hasTicketIssuer(file)) {
      const root = path.dirname(path.dirname(path.resolve(canopyPath)));
      if (todos.some(todo => /^T-\d+$/.test(todo.id)) ||
          execFileSync('git', ['-C', root, 'remote'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()) {
        return provisional();
      }
    }
    return reserveTickets(file, counter => {
      counter.initial ??= counter.last ? 0 : floor;
      counter.last = Math.max(counter.last, floor);
      return nextTicket(counter);
    });
  } catch (error) {
    // Read-only Git internals can still produce a mergeable, provisional TODO.
    if (['EACCES', 'EPERM', 'EROFS', 'SQLITE_READONLY', 'SQLITE_READONLY_DIRECTORY'].includes((error as NodeJS.ErrnoException).code ?? '')) return provisional();
    throw error;
  }
}
