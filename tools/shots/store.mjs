import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync,
  unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { renderGallery } from './gallery.mjs';

const day = 86_400_000;
const digest = data => createHash('sha256').update(data).digest('hex');
const newId = () => randomBytes(8).toString('hex');
export const subjectName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

function git(cwd, ...args) {
  try {
    return execFileSync('git', ['--no-optional-locks', ...args], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    }).trim();
  } catch {
    return null;
  }
}

export function checkout(path) {
  if (!statSync(path).isDirectory()) throw new Error('Expected a directory for --repo');
  return realpathSync.native(git(path, 'rev-parse', '--show-toplevel') || path);
}

export function revision(root) {
  const head = git(root, 'rev-parse', '--verify', 'HEAD');
  if (!head) return null;
  const status = git(root, 'status', '--porcelain');
  return { head, dirty: status === null ? null : Boolean(status) };
}

function freshness(shot, current) {
  if (!shot.revision || !current) return 'Unknown';
  if (shot.revision.head !== current.head) return 'Revision changed';
  if (shot.revision.dirty === null || current.dirty === null) return 'Unknown';
  return shot.revision.dirty || current.dirty ? 'Uncommitted changes' : 'Same revision';
}

function expiresAt(item) {
  if (item.state === 'temporary') return Date.parse(item.created_at) + 2 * day;
  if (item.state === 'reviewed') return Date.parse(item.finished_at) + 14 * day;
  return null;
}

export function validateIndex(index) {
  const ids = new Set();
  const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
  if (index.version !== 2 || typeof index.project !== 'string' || folder(index.project) !== index.project
      || !Array.isArray(index.items)) throw new Error('Unsupported shots index');
  for (const item of index.items) {
    const states = item.kind === 'gallery' ? ['review', 'reviewed'] : ['temporary', 'review', 'reviewed', 'kept'];
    if (!['shot', 'gallery'].includes(item.kind) || !states.includes(item.state)
      || typeof item.id !== 'string' || !/^[a-f0-9]{16}$/.test(item.id) || ids.has(item.id)
      || typeof item.subject !== 'string' || !subjectName.test(item.subject)
      || (item.kind === 'shot' && typeof item.label !== 'string')
      || item.file !== reviewFile(item)
      || !validDate(item.created_at) || !/^[a-f0-9]{64}$/.test(item.sha256)
      || (item.state === 'kept' ? !item.reason?.trim() : item.reason !== undefined)
      || (item.state === 'reviewed' ? !validDate(item.finished_at) || item.finished_at < item.created_at
        : item.finished_at !== undefined)) {
      throw new Error('Invalid shots index. Check the local records before continuing.');
    }
    ids.add(item.id);
  }
}

// Keep common names intact. Escape Windows device names and invalid components.
function folder(value) {
  const name = value.replace(/[^a-zA-Z0-9 _.-]/g, '-').slice(0, 60).replace(/[. ]+$/, '');
  if (!name || !/^[a-zA-Z0-9_-]/.test(name) || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name))
    return 'Review-' + digest(value).slice(0, 12);
  if (name !== value) return name.slice(0, 47) + '-' + digest(value).slice(0, 12);
  return name;
}

export function reviewFile(item) {
  const gallery = item.kind === 'gallery';
  const label = gallery ? 'Gallery' : folder(item.label).slice(0, 32).trimEnd();
  return folder(item.subject) + '/' + label + '--shot-' + item.id + (gallery ? '.html' : '.png');
}

function directory(path, create) {
  let stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat && create) {
    try { mkdirSync(path, { mode: 0o700 }); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    stat = lstatSync(path);
  }
  if (!stat) return false;
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Refusing a linked shots directory');
  return true;
}

// Plain files beside managed reviews are never cleanup candidates. Index paths
// must match the canonical name derived from validated metadata and a random ID.
export function openStore(root, home = homedir()) {
  const projects = join(home, 'Projects');
  const base = join(projects, 'Screenshots');
  const reviews = join(base, 'Reviews');
  const records = join(base, 'Records');
  const key = digest(root).slice(0, 24);
  const dir = join(records, key);
  let project = folder(basename(root));
  const indexPath = join(dir, 'index.json');
  const file = item => join(reviews, project, reviewFile(item));
  function reviewDirectory(item, create) {
    const parent = join(reviews, project);
    return directory(reviews, create) && directory(parent, create)
      && directory(join(parent, folder(item.subject)), create);
  }

  function readVerified(item) {
    if (!reviewDirectory(item, false)) throw new Error('Missing review directory');
    const path = file(item);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Linked or non-regular file');
    const bytes = readFileSync(path);
    if (digest(bytes) !== item.sha256) throw new Error('Content changed');
    return bytes;
  }

  // Serialize the short local read/modify/write cycle. Browser capture happens
  // outside this lock. Never break another session's lock based on its age.
  function transaction(write, run, create = false) {
    // Never create or write the old store, even on an empty list or cleanup.
    if (lstatSync(join(home, '.canopytag', 'shots', key, 'index.json'), { throwIfNoEntry: false }))
      throw new Error('Old Shots collection found. Reconcile it before using this checkout. See the migration guide.');
    for (const path of [projects, base, records, dir]) {
      if (!directory(path, create)) return run([]);
    }
    const lock = join(dir, 'write.lock');
    try {
      mkdirSync(lock);
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error(`Shots store busy. Retry or check ${lock}`);
      throw error;
    }
    try {
      let index = { version: 2, project, items: [] };
      const stat = lstatSync(indexPath, { throwIfNoEntry: false });
      if (stat) {
        if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unsafe shots index');
        const source = readFileSync(indexPath, 'utf8');
        index = JSON.parse(source);
        validateIndex(index);
        // A migrated checkout can have a readable display name instead of its UUID.
        project = index.project;
        if (source !== JSON.stringify(index, null, 2) + '\n') throw new Error('Unexpected edits to shots index');
      }
      const result = run(index.items);
      if (write && (stat || create)) {
        validateIndex(index);
        const temp = join(dir, newId() + '.tmp');
        writeFileSync(temp, JSON.stringify(index, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        renameSync(temp, indexPath);
      }
      return result;
    } finally {
      rmdirSync(lock);
    }
  }

  function save(items, fields, bytes) {
    const item = {
      ...fields, id: newId(), sha256: digest(bytes), created_at: new Date().toISOString(),
    };
    item.file = reviewFile(item);
    validateIndex({ version: 2, project, items: [item] });
    reviewDirectory(item, true);
    writeFileSync(file(item), bytes, { flag: 'wx', mode: 0o600 });
    items.push(item);
    return describe(item);
  }

  function describe(item, current) {
    const expiry = expiresAt(item);
    return {
      ...item, path: file(item), expires_at: expiry === null ? null : new Date(expiry).toISOString(),
      ...(item.kind === 'shot' && current !== undefined ? { freshness: freshness(item, current) } : {}),
    };
  }

  return {
    dir, base, get project() { return project; },
    capture({ subject, label, note, review, revision, source, png }) {
      if (png.length < 33 || png.toString('hex', 0, 16) !== '89504e470d0a1a0a0000000d49484452'
        || !png.readUInt32BE(16) || !png.readUInt32BE(20)
        || png.toString('hex', png.length - 12) !== '0000000049454e44ae426082') {
        throw new Error('Expected a PNG screenshot');
      }
      return transaction(true, items => save(items, {
        kind: 'shot', subject, label, note, source, revision,
        width: png.readUInt32BE(16), height: png.readUInt32BE(20),
        state: review ? 'review' : 'temporary',
      }, png), true);
    },

    list(subject) {
      const current = revision(root);
      return transaction(false, items => items.filter(i => !subject || i.subject === subject)
        .map(i => describe(i, current)));
    },

    gallery(subject) {
      const current = revision(root);
      return transaction(true, items => {
        const shots = items.filter(i => i.kind === 'shot' && i.subject === subject);
        if (!shots.length) throw new Error(`No captures for ${subject}`);
        const cards = shots.map(shot => {
          if (shot.state !== 'kept') {
            shot.state = 'review';
            delete shot.finished_at;
          }
          return { ...describe(shot, current), data: readVerified(shot).toString('base64') };
        });
        return save(items, { kind: 'gallery', subject, state: 'review' }, renderGallery(subject, cards));
      });
    },

    finish(subject) {
      return transaction(true, items => {
        const open = items.filter(i => i.subject === subject && i.state === 'review');
        if (!open.length) throw new Error(`No open review for ${subject}`);
        const now = new Date().toISOString();
        for (const item of open) {
          item.state = 'reviewed';
          item.finished_at = now;
        }
        return open.map(i => describe(i));
      });
    },

    keep(id, reason) {
      return transaction(true, items => {
        const item = items.find(i => i.kind === 'shot' && i.id === id);
        if (!item) throw new Error(`Unknown shot ${id}`);
        readVerified(item);
        item.state = 'kept';
        item.reason = reason;
        delete item.finished_at;
        return describe(item);
      });
    },

    clean(apply, subject) {
      return transaction(apply, items => {
        const candidates = [];
        const skipped = [];
        const now = Date.now();
        for (const item of items) {
          const expiry = expiresAt(item);
          if ((subject && item.subject !== subject) || expiry === null || expiry > now) continue;
          try {
            const bytes = readVerified(item);
            if (apply) unlinkSync(file(item));
            candidates.push({ ...describe(item), bytes: bytes.length });
          } catch (error) {
            skipped.push({ id: item.id, error: error.message });
          }
        }
        if (apply) {
          const removed = new Set(candidates.map(i => i.id));
          for (let i = items.length - 1; i >= 0; i--) {
            if (removed.has(items[i].id)) items.splice(i, 1);
          }
        }
        return { applied: apply, candidates, skipped };
      });
    },
  };
}
