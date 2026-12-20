import fs from 'node:fs';
import path from 'node:path';
import type { AgentManifest, Author, Canopy, CanopyArchive, Task, TodoRecord, TodoUpdateFields } from '../../shared/types.js';
import { todoNames } from '../../shared/todo-ids.js';
import { atomicWrite, readCanopy, readRepoArchive, withCanopyMetadataLock, writeArchive, writeCanopy } from './canopy.js';
import { readAgentManifest, writeAgentManifest } from './agent-manifest.js';
import { createRecordId } from './record-id.js';
import { todoRecords } from './todos.js';
import { hasTicketIssuer, nextTicket, numericTicket, readCounter, reserveTickets, ticketFloor, ticketStore, type Counter } from './todo-tickets.js';

interface Change {
  from: string;
  to: string;
  row: TodoRecord;
}

function creationTime(todo: Task): number {
  const time = Date.parse(todo.createdAt);
  return Number.isFinite(time) ? time : Infinity;
}

/** Validate the whole namespace before reserving anything. Never guess on a clash. */
function plan(canopy: Canopy, archive: CanopyArchive, counter: Counter): Change[] {
  const rows = todoRecords(canopy, archive);
  const names = new Set<string>();
  for (const { item } of rows) {
    if (item.aliases !== undefined && !Array.isArray(item.aliases)) throw new Error('Invalid aliases on ' + item.id);
    for (const name of todoNames(item)) {
      if (typeof name !== 'string' || !name.trim() || names.has(name)) {
        throw new Error('Missing or ambiguous TODO ID or alias: ' + name + '. Reconcile the owners before numbering.');
      }
      names.add(name);
    }
  }
  const previousLast = counter.last;
  const reserved = new Set(Object.values(counter.assigned).map(row => row.id));
  counter.last = Math.max(counter.last, ticketFloor(canopy, rows.map(r => r.item)));
  counter.initial ??= previousLast ? 0 : counter.last;
  const changes: Change[] = [];
  const pending = rows.filter(({ item }) => /^RT-(?:\d+|X[0-9A-F]{10})$/.test(item.id));
  pending.sort((a, b) => creationTime(a.item) - creationTime(b.item) ||
    (a.item.id < b.item.id ? -1 : 1));
  for (const row of pending) {
    const from = row.item.id;
    const previous = counter.assigned[from];
    const created = row.item.createdAt ?? '';
    if (previous && previous.created !== created) throw new Error('Conflicting reservation for ' + from);
    const n = numericTicket(from);
    const to = previous?.id ?? (n ? 'T-' + n : nextTicket(counter));
    if (names.has(to) || (!previous && (reserved.has(to) || (n > counter.initial && n <= previousLast)))) {
      throw new Error('Ticket ' + to + ' is already reserved. Reconcile ' + from + ' first.');
    }
    names.add(to);
    counter.assigned[from] = { id: to, created };
    changes.push({ from, to, row });
  }
  return changes;
}

function applyChanges(canopy: Canopy, archive: CanopyArchive, activity: AgentManifest, changes: Change[], author: Author) {
  const ids = new Map(changes.map(change => [change.from, change.to]));
  const rename = (task: Task) => {
    const next = ids.get(task.id);
    if (next) {
      task.aliases = [...(task.aliases ?? []), task.id];
      task.id = next;
    }
  };
  function edges(task: TodoUpdateFields) {
    for (const edge of task.dependencies ?? []) edge.taskId = ids.get(edge.taskId) ?? edge.taskId;
  }
  for (const { item } of todoRecords(canopy, archive)) {
    rename(item);
    edges(item);
  }
  // Keep structured undo snapshots usable. Never search-and-replace prose, receipts or human answers.
  for (const entry of activity.entries) {
    const undo = entry.undo;
    if (undo?.type === 'todo' || undo?.type === 'todo-update') {
      undo.todoId = ids.get(undo.todoId) ?? undo.todoId;
      if (undo.type === 'todo') {
        if (undo.todo) rename(undo.todo);
      } else {
        edges(undo.before);
        edges(undo.after);
      }
    }
    if (undo?.type === 'project-create') {
      for (const task of undo.project.todos ?? []) { rename(task); edges(task); }
    }
  }
  const groups = new Map<string, { file?: string; projectId?: string; pairs: string[] }>();
  for (const { from, to, row } of changes) {
    const key = row.filePath ? 'file:' + row.filePath : 'project:' + row.projectId;
    const group = groups.get(key) ?? { file: row.filePath, projectId: row.projectId, pairs: [] as string[] };
    group.pairs.push(from + ' → ' + to);
    groups.set(key, group);
  }
  const createdAt = new Date().toISOString();
  for (const { file, projectId, pairs } of groups.values()) {
    activity.entries.push({
      id: createRecordId('AM'), file, projectId, author, createdAt, kind: 'todo', status: 'pending',
      headline: 'Numbered TODOs · ' + pairs.join(', '), fields: ['todos.id', 'todos.aliases'],
      applied: true, canReject: false,
    });
  }
}

export interface NumberOptions { apply?: boolean; issuer?: boolean; agentName?: string }

/** Run once on the integration checkout, then again after importing provisional tasks. */
export function numberTodos(canopyPath: string, options: NumberOptions = {}) {
  return withCanopyMetadataLock(canopyPath, () => {
    const store = ticketStore(canopyPath);
    if (!store || !fs.existsSync(canopyPath)) throw new Error('Numbering requires a Git root with canopytag/canopy.json.');
    const canopy = readCanopy(canopyPath);
    const archive = readRepoArchive(canopyPath);
    const dir = path.dirname(canopyPath);
    const activityPath = path.join(dir, 'agent_manifest.json');
    const activity = readAgentManifest(activityPath);
    const needsIssuer = !hasTicketIssuer(store);
    if (options.apply && !options.agentName?.trim()) throw new Error('Provide --agent-name for the Activity record.');
    if (options.apply && needsIssuer && !options.issuer) {
      throw new Error('No local issuer. Use --issuer --apply only on the checkout responsible for numbering.');
    }
    const prepare = (state: Counter) => plan(canopy, archive, state);
    const changes = options.apply ? reserveTickets(store, prepare) : prepare(readCounter(store));
    let backup: string | undefined;
    if (options.apply && changes.length) {
      const archiveBefore = JSON.stringify(archive);
      applyChanges(canopy, archive, activity, changes, { role: 'agent', name: options.agentName!.trim() });
      backup = saveNumbering(store, canopyPath, canopy, activity,
        archiveBefore !== JSON.stringify(archive) ? archive : undefined);
    }
    return { changes: changes.map(({ from, to }) => ({ from, to })), backup, needsIssuer };
  });
}

/** Save the map and its related documents together, restoring the originals on write failure. */
export function saveNumbering(store: string, canopyPath: string, canopy: Canopy, activity: AgentManifest, archive?: CanopyArchive) {
  const dir = path.dirname(canopyPath);
  const activityPath = path.join(dir, 'agent_manifest.json');
  const archivePath = path.join(dir, 'canopy_archive.json');
  const files = [canopyPath, activityPath];
  if (archive) files.push(archivePath);
  // Leave an exact, local recovery copy even if the process is interrupted between writes.
  const backup = fs.mkdtempSync(path.join(path.dirname(store), 'canopytag-numbering-'));
  const saved = new Map<string, string>();
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const bytes = fs.readFileSync(file, 'utf8');
    saved.set(file, bytes);
    fs.writeFileSync(path.join(backup, path.basename(file)), bytes);
  }
  try {
    writeCanopy(canopyPath, canopy);
    if (archive) writeArchive(archivePath, archive);
    writeAgentManifest(activityPath, activity);
  } catch (error) {
    // The failed write may have left its target untouched and blocked its
    // temporary path. Restore only changed targets, and try every document.
    const failures: unknown[] = [error];
    for (const file of files) {
      try {
        const previous = saved.get(file);
        const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
        if (previous === current) continue;
        if (previous === undefined) fs.unlinkSync(file);
        else atomicWrite(file, previous);
      } catch (failure) {
        failures.push(failure);
      }
    }
    const message = failures.length > 1 ? 'Numbering and automatic recovery failed. ' : 'Numbering failed. ';
    throw new AggregateError(failures, message + 'Original records saved at ' + backup);
  }
  return backup;
}
