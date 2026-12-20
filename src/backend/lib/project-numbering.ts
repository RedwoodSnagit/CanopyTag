import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import type { Canopy, Project } from '../../shared/types.js';
import { projectResolver } from '../../shared/project-ids.js';
import { readCanopy, readRepoArchive, withCanopyMetadataLock } from './canopy.js';
import { readAgentManifest, resolveAgentManifestPathFromCanopyPath } from './agent-manifest.js';
import { createRecordId, PROJECT_ID } from './record-id.js';
import { hasTicketIssuer, readCounter, reserveTickets, ticketStore } from './todo-tickets.js';
import { saveNumbering, type NumberOptions } from './todo-numbering.js';
import { todoRecords } from './todos.js';

type Change = { from: string; to: string };
type Reservation = { original: string; number: number; created: string };
const provisional = /^PRJ-X[0-9A-F]{10}$/;
const format = (n: number) => 'PRJ-' + String(n).padStart(3, '0');

function numeric(id: string): number {
  const match = /^PRJ-(\d+)$/.exec(id);
  if (!match) return 0;
  const n = Number(match[1]);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error('Invalid project number: ' + id);
  return n;
}

// Separate sequence, same issuing clone and transaction as TODOs. Old clients
// can keep issuing TODOs and provisional projects without touching these tables.
function sequence(db: Database.Database | undefined, canopy: Canopy, through = 0) {
  projectResolver(canopy);
  if (!Number.isSafeInteger(through) || through < 0) throw new Error('Invalid project reservation floor.');
  const tables = db?.prepare("SELECT count(*) FROM sqlite_master WHERE name IN ('project_counter','project_reservations')").pluck().get() ?? 0;
  if (tables !== 0 && tables !== 2) throw new Error('Incomplete project counter. Restore the issuing database.');
  const exists = tables === 2;
  const last = exists ? db!.prepare('SELECT last FROM project_counter WHERE singleton = 1').pluck().get() as number : 0;
  if (!Number.isSafeInteger(last) || last < 0) throw new Error('Invalid project counter.');
  let high = Math.max(last, through);
  const rows = exists ? db!.prepare('SELECT original, number, created FROM project_reservations').all() as Reservation[] : [];
  const reserved = new Map(rows.map(row => [row.original, row]));
  const owners = new Map<number, Project>();
  for (const [key, p] of Object.entries(canopy.projects ?? {})) {
    if (key !== p.id) throw new Error('Reconcile project key and ID before numbering: ' + key);
    for (const id of [key, ...(p.aliases ?? [])]) {
      const n = numeric(id);
      if (!n) continue;
      if (owners.has(n)) throw new Error('Duplicate project number: ' + id);
      owners.set(n, p);
      high = Math.max(high, n);
    }
  }
  for (const row of rows) {
    const owner = owners.get(row.number);
    if (!Number.isSafeInteger(row.number) || row.number <= 0 || row.number > last ||
        (owner && (!owner.aliases?.includes(row.original) || (owner.createdAt ?? '') !== row.created))) {
      throw new Error('Conflicting project reservation: ' + row.original);
    }
  }
  const added: Reservation[] = [];
  function next() {
    if (!Number.isSafeInteger(high + 1)) throw new Error('Project number range exhausted.');
    return ++high;
  }
  return {
    issue(explicit?: string) {
      if (!explicit) return format(next());
      const n = numeric(explicit);
      if (n && n <= high) throw new Error('Project number already reserved: ' + explicit);
      if (reserved.has(explicit)) throw new Error('Project ID already reserved: ' + explicit);
      high = Math.max(n, high);
      return explicit;
    },
    plan(): Change[] {
      const pending = Object.values(canopy.projects ?? {}).filter(p => provisional.test(p.id));
      const time = (p: Project) => Number.isFinite(Date.parse(p.createdAt)) ? Date.parse(p.createdAt) : Infinity;
      pending.sort((a, b) => time(a) - time(b) || a.id.localeCompare(b.id));
      return pending.map(p => {
        const prior = reserved.get(p.id);
        const created = p.createdAt ?? '';
        if (prior && (prior.created !== created || owners.has(prior.number))) {
          throw new Error('Conflicting project reservation: ' + p.id);
        }
        const number = prior?.number ?? next();
        if (!prior) added.push({ original: p.id, number, created });
        return { from: p.id, to: format(number) };
      });
    },
    save() {
      if (!db) throw new Error('No project issuer.');
      db.exec('CREATE TABLE IF NOT EXISTS project_counter (singleton INTEGER PRIMARY KEY CHECK(singleton=1), last INTEGER NOT NULL CHECK(last>=0)) STRICT;'
        + 'CREATE TABLE IF NOT EXISTS project_reservations (original TEXT PRIMARY KEY, number INTEGER UNIQUE NOT NULL, created TEXT NOT NULL) STRICT;');
      db.prepare('INSERT OR REPLACE INTO project_counter VALUES (1, ?)').run(high);
      const insert = db.prepare('INSERT INTO project_reservations VALUES (@original, @number, @created)');
      for (const row of added) insert.run(row);
    },
  };
}

export function issueProject(canopyPath: string, canopy: Canopy, explicit?: string): string {
  const resolve = projectResolver(canopy);
  if (explicit && !PROJECT_ID.test(explicit)) throw new Error('Use a PRJ-001-style ID or a generated CanopyTag project ID.');
  if (explicit && Object.hasOwn(canopy.projects ?? {}, resolve(explicit))) throw new Error('Project already exists: ' + explicit);
  const fallback = () => explicit ?? createRecordId('PRJ');
  try {
    const file = ticketStore(canopyPath);
    if (!file) return fallback();
    if (!hasTicketIssuer(file)) {
      const root = path.dirname(path.dirname(path.resolve(canopyPath)));
      if (Object.keys(canopy.projects ?? {}).some(id => numeric(id)) ||
          todoRecords(canopy, readRepoArchive(canopyPath)).some(({ item }) => /^T-\d+$/.test(item.id)) ||
          execFileSync('git', ['-C', root, 'remote'], { encoding: 'utf8' }).trim()) return fallback();
    }
    return reserveTickets(file, (_, db) => {
      const counter = sequence(db, canopy);
      const id = counter.issue(explicit);
      counter.save();
      return id;
    });
  } catch (error) {
    if (!explicit && ['EACCES', 'EPERM', 'EROFS', 'SQLITE_READONLY', 'SQLITE_READONLY_DIRECTORY'].includes((error as NodeJS.ErrnoException).code ?? '')) return fallback();
    throw error;
  }
}

function preview(file: string, canopy: Canopy, through?: number) {
  readCounter(file); // Validate the existing issuer guard without upgrading it.
  if (!fs.existsSync(file)) return sequence(undefined, canopy, through).plan();
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    return db.transaction(() => sequence(db, canopy, through).plan())();
  } finally {
    db.close();
  }
}

export function numberProjects(canopyPath: string, options: NumberOptions & { reserveThrough?: number } = {}) {
  return withCanopyMetadataLock(canopyPath, () => {
    const store = ticketStore(canopyPath);
    if (!store || !fs.existsSync(canopyPath)) throw new Error('Numbering requires a Git root with canopytag/canopy.json.');
    const canopy = readCanopy(canopyPath);
    const archive = readRepoArchive(canopyPath);
    const activity = readAgentManifest(resolveAgentManifestPathFromCanopyPath(canopyPath));
    const needsIssuer = !hasTicketIssuer(store);
    if (options.apply && !options.agentName?.trim()) throw new Error('Provide --agent-name for the Activity record.');
    if (options.apply && needsIssuer && !options.issuer) throw new Error('No local issuer. Select one clone with --issuer --apply.');
    const changes = options.apply ? reserveTickets(store, (_, db) => {
      const counter = sequence(db, canopy, options.reserveThrough);
      const result = counter.plan();
      counter.save();
      return result;
    }) : preview(store, canopy, options.reserveThrough);
    let backup: string | undefined;
    if (options.apply && changes.length) {
      const ids = new Map(changes.map(c => [c.from, c.to]));
      function rename(project: Project) {
        const id = ids.get(project.id);
        if (id) {
          project.aliases = [...(project.aliases ?? []), project.id];
          project.id = id;
        }
      }
      canopy.projects = Object.fromEntries(Object.values(canopy.projects!).map(p => {
        rename(p);
        return [p.id, p];
      }));
      const canonical = (id: string) => ids.get(id) ?? id;
      let archiveChanged = false;
      for (const row of archive.items) {
        if (row.kind === 'todo' && row.projectId && ids.has(row.projectId)) {
          row.projectId = canonical(row.projectId);
          archiveChanged = true;
        }
      }
      for (const entry of activity.entries) {
        if (entry.projectId) entry.projectId = canonical(entry.projectId);
        const undo = entry.undo;
        if (undo?.type === 'project-update' || undo?.type === 'project-create') {
          undo.projectId = canonical(undo.projectId);
          if (undo.type === 'project-create') rename(undo.project);
        }
      }
      for (const { from, to } of changes) activity.entries.push({
        id: createRecordId('AM'), projectId: to, createdAt: new Date().toISOString(),
        author: { role: 'agent', name: options.agentName!.trim() }, kind: 'project-update', status: 'pending',
        headline: 'Numbered project ' + from + ' → ' + to, fields: ['id', 'aliases'], applied: true, canReject: false,
      });
      backup = saveNumbering(store, canopyPath, canopy, activity, archiveChanged ? archive : undefined);
    }
    return { changes, backup, needsIssuer };
  });
}
