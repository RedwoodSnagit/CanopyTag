import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { display, fold, nameWords, relative, type Kind } from './name-parts.js';

type Priority = 'high' | 'medium' | 'low';
type Action = 'verify name' | 'clarify' | 'compare copies' | 'combine lookup' | 'split' | 'link';
interface Finding {
  action: Action;
  priority: Priority;
  paths: string[];
  totalPaths: number;
  evidence: string;
  check: string;
}
interface Options {
  scope?: string;
  explain?: string;
  kind?: string;
  local?: string[];
  action?: string;
  limit?: number;
  offset?: number;
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const leaf = (s: string) => path.posix.basename(s);
const weight = { high: 0, medium: 1, low: 2 };
const actions: Action[] = ['verify name', 'clarify', 'compare copies', 'combine lookup', 'split', 'link'];
const reviewQuestion = 'Predict the contents from the name and parent. Check the current consumer. Would a reader search for these words?';

function addPeer(groups: Map<string, string[]>, key: string, name: string) {
  const entries = groups.get(key);
  if (entries) entries.push(name);
  else groups.set(key, [name]);
}

function nodeType(file: string) {
  const s = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!s) return 'missing';
  if (s.isSymbolicLink()) return 'link';
  return s.isDirectory() ? 'directory' : s.isFile() ? 'file' : 'other';
}

// Only enumerate the named folder. Probe two marker paths per direct child directory.
// Never read a .git pointer, walk into a junction or run Git in a discovered checkout.
function survey(root: string, folder: string) {
  let dir = path.resolve(root);
  for (const step of ['', ...(folder ? folder.split('/') : [])]) {
    if (step) dir = path.join(dir, step);
    if (nodeType(dir) !== 'directory') throw new Error('Expected an existing, unlinked directory: ' + display(folder || '.'));
  }
  const children = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => compare(a.name, b.name));
  const folders: string[] = [], checkouts: string[] = [], links: string[] = [], files: string[] = [];
  const withoutGuide: string[] = [];
  for (const item of children) {
    if (fold(item.name) === '.git') continue;
    const key = folder ? folder + '/' + item.name : item.name;
    if (item.isSymbolicLink()) links.push(key);
    else if (item.isFile()) files.push(key);
    else if (item.isDirectory()) {
      const child = path.join(dir, item.name);
      const marker = nodeType(path.join(child, '.git'));
      if (marker === 'file' || marker === 'directory') checkouts.push(key);
      else {
        folders.push(key);
        if (nodeType(path.join(child, 'README.md')) !== 'file') withoutGuide.push(key);
      }
    }
  }
  return { path: folder || '.', folders, checkouts, links, files, withoutGuide };
}

const emptyBlobs = new Set(['sha1', 'sha256'].map(algorithm =>
  createHash(algorithm).update('blob 0\0').digest('hex')));

function tracked(repo: string, scope: string) {
  const raw = execFileSync('git', ['ls-files', '--stage', '-z', '--full-name', '--', ':/'], {
    cwd: repo, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const files = new Map<string, string>();
  for (const row of new TextDecoder('utf8', { fatal: true }).decode(raw).split('\0')) {
    if (!row) continue;
    const tab = row.indexOf('\t');
    const file = row.slice(tab + 1);
    if (scope && file !== scope && !file.startsWith(scope + '/')) continue;
    const [mode, oid, stage] = row.slice(0, tab).split(' ');
    if (tab < 0 || stage !== '0' || /^0+$/.test(oid))
      throw new Error('Resolve incomplete or unmerged index entries before comparing copies.');
    files.set(file, mode + ' ' + oid);
  }
  if (scope && !files.size) throw new Error('No tracked paths in that scope.');
  return files;
}

export function reviewNames(repo: string, options: Options = {}) {
  const { scope, kind, local, limit = 10, offset = 0 } = options;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0)
    throw new Error('Use --limit 1–100 and a non-negative integer --offset.');
  if (options.action !== undefined && !actions.some(a => a === options.action))
    throw new Error('Use --action with one of ' + actions.join(', ') + '.');
  if (kind !== undefined && kind !== 'directory' && kind !== 'file') throw new Error('Use --kind file or directory.');
  if (local && (scope !== undefined || local.length < 1 || local.length > 32))
    throw new Error('Choose 1–32 --local paths instead of --scope.');
  const target = options.explain === undefined ? undefined : relative(options.explain) || '.';
  const entries = new Map<string, Kind>();
  const findings: Finding[] = [];
  const summaries: { path: string; directories: number; gitMarkers: number; links: number; files: number; withoutGuide: number }[] = [];
  const add = (action: Action, priority: Priority, paths: string[], evidence: string, check: string) => {
    if (options.action !== undefined && action !== options.action) return;
    if (target && !paths.includes(target)) return;
    const candidates = paths.filter(p => !kind || entries.get(p) === kind);
    if (!candidates.length) return;
    const first = target || candidates[0];
    findings.push({ action, priority, paths: [first, ...paths.filter(p => p !== first).slice(0, 3)],
      totalPaths: paths.length, evidence, check });
  };

  if (local) {
    const checkoutRoots: string[] = [];
    const roots = [...new Set(local.map(relative))].sort(compare);
    for (const folder of roots) {
      if (folder.split('/').some(p => /^\.git[ .]*$/i.test(p) || p.includes(':')))
        throw new Error('Select a working directory outside Git internals.');
      const row = survey(repo, folder);
      const { path: dir, folders, links, files, withoutGuide, checkouts } = row;
      summaries.push({ path: dir, directories: folders.length, gitMarkers: checkouts.length,
        links: links.length, files: files.length, withoutGuide: withoutGuide.length });
      entries.set(dir, 'directory');
      for (const p of [...folders, ...checkouts]) entries.set(p, 'directory');
      for (const p of files) entries.set(p, 'file');
      if (checkouts.length) checkoutRoots.push(dir);
      if (/\b(checkouts?|worktrees?)\b/.test(nameWords(leaf(dir), 'directory').join(' ')) &&
          !checkouts.length && folders.length + files.length > 0)
        add('verify name', 'high', [dir], 'The name suggests checkouts. No immediate child has a Git marker.',
          'Check the registry for nested copies or linked locations before labeling this as data.');
      if (checkouts.length && (folders.length || links.length))
        add('split', 'high', [dir, ...folders, ...links], 'Git markers: ' + checkouts.length +
          '. Other folders: ' + folders.length + '. Links: ' + links.length + '.',
          'Separate checkout lookup from data and dependency review. A folder may itself hold nested checkouts.');
      if (folders.length >= 4 && withoutGuide.length && withoutGuide.length <= folders.length / 2)
        add('link', 'medium', [dir, ...withoutGuide], withoutGuide.length + ' of ' + folders.length +
          ' ordinary child folders lack README.md while most siblings have one.',
          'Try finding the evidence by subject. An existing parent guide may already suffice.');
      if (folders.length >= 12 && files.length && !checkouts.length)
        add('split', 'low', [dir], folders.length + ' ordinary folders share a level with ' + files.length + ' files.',
          'Sample two reader questions. Separate different owners or retention rules only if the same label obscures them.');
    }
    if (checkoutRoots.length > 1)
      add('combine lookup', 'high', checkoutRoots, 'Multiple selected roots contain immediate Git markers.',
        'Compare owner registries and live consumers. Share one lookup route even when all branches must stay separate.');
  } else {
    const prefix = scope === undefined ? '' : relative(scope);
    const files = tracked(repo, prefix);
    const shapes = new Map<string, { hash: ReturnType<typeof createHash>; size: number }>();
    const blobs = new Map<string, string[]>();
    const copies = new Map<string, string[]>();
    const labels = new Map<string, string[]>();
    for (const [file, identity] of files) {
      entries.set(file, 'file');
      // Do not count symlink targets, gitlinks, or the empty blob as duplicate work.
      if (identity.startsWith('100') && !emptyBlobs.has(identity.split(' ')[1]))
        addPeer(blobs, identity, file);
      // Feed each ancestor a sequence of relative paths and index identities.
      // NUL cannot occur in a Git pathname. No blobs are opened.
      let dir = file;
      while (dir.includes('/')) {
        dir = dir.slice(0, dir.lastIndexOf('/'));
        if (dir.length < prefix.length) break;
        entries.set(dir, 'directory');
        let shape = shapes.get(dir);
        if (!shape) {
          shape = { hash: createHash('sha256'), size: 0 };
          shapes.set(dir, shape);
        }
        shape.hash.update(file.slice(dir.length + 1)).update('\0').update(identity).update('\0');
        shape.size++;
      }
    }
    const signatures = new Map<string, string>();
    for (const [dir, shape] of shapes) {
      const signature = shape.hash.digest('hex');
      signatures.set(dir, signature);
      if (shape.size >= 2) addPeer(copies, signature, dir);
      const words = nameWords(leaf(dir), 'directory');
      if (words.length) addPeer(labels, words.join(' '), dir);
    }
    const matchedDirs = new Set<string>();
    for (const group of copies.values()) {
      if (group.length > 1) for (const dir of group) matchedDirs.add(dir);
    }
    const covered = (p: string) => matchedDirs.has(path.posix.dirname(p));
    for (const group of blobs.values()) {
      if (group.length < 2 || (!target && kind !== 'file' && group.every(covered))) continue;
      add('compare copies', 'medium', group, 'Same indexed file mode and nonempty blob ID.',
        'Find the writer and consumers. Templates, test cases or distribution copies may be deliberate.');
    }
    for (const group of copies.values()) {
      if (group.length < 2 || (!target && group.every(covered))) continue;
      add('compare copies', 'high', group, 'Each subtree has ' + shapes.get(group[0])!.size +
        ' identical indexed paths, modes and object IDs relative to its root.',
        'Confirm one maintained purpose. Fixtures, frozen baselines and vendored copies may need independent histories.');
    }
    for (const group of labels.values()) {
      if (group.length < 2 || new Set(group.map(p => signatures.get(p))).size === 1) continue;
      add('link', 'low', group, 'Same directory words, different indexed trees.',
        'Compare responsibilities. If distinct, show the parent or a link by purpose instead of merging.');
    }
  }

  const counts = { file: 0, directory: 0 };
  if (target && (!entries.has(target) || (kind && kind !== entries.get(target))))
    throw new Error('Path not found in the selected review scope and kind.');
  const codes = new Map<string, string[]>();
  for (const [name, type] of entries) {
    if (kind && type !== kind) continue;
    counts[type]++;
    if (name === '.') continue;
    const words = nameWords(leaf(name), type);
    // Restrict the shorthand heuristic to Latin codes. A short word alone
    // is a poor proxy for meaning in many writing systems.
    const stem = type === 'file' ? path.posix.parse(name).name : leaf(name);
    if (/^\d{4}[-_]\d{2}[-_]\d{2}$/.test(stem) || /^v\d+$/i.test(stem)) continue;
    if (words.length === 1 && /^(?:[a-z]\d*|[a-z]{2,4}\d+|\d+)$/.test(words[0]))
      addPeer(codes, path.posix.dirname(name), name);
    else if (words.length && words.every(w => /^(misc|stuff|other|new|final|temp|local|v?\d+)$/.test(w)))
      add('clarify', 'low', [name], 'The label conveys a grouping, location or version without a subject.',
        'Can the parent alone predict the work? A temporary tool location may already have the right name.');
  }
  for (const group of codes.values())
    add('clarify', 'medium', group, 'These labels give only a short code or number.',
      'Look for a domain convention or fixed tool path. Otherwise expose the subject in the name or nearest guide.');
  findings.sort((a, b) => weight[a.priority] - weight[b.priority] ||
    compare(a.action, b.action) || compare(a.paths[0], b.paths[0]));
  const totals = Object.fromEntries(actions.map(action => [action, findings.filter(f => f.action === action).length]));
  const end = Math.min(offset + limit, findings.length);
  return {
    source: local ? 'local' : 'index', scope: local ? summaries : scope || '.',
    limits: local
      ? 'Private, shallow names and markers only. Links are counted, never followed. Confirm ownership with Git.'
      : 'Index only. Working edits, untracked files and the purpose of each copy remain unverified.',
    question: reviewQuestion, counts,
    target: target ? { path: target, kind: entries.get(target), words: nameWords(leaf(target), entries.get(target)!) } : null,
    totals, total: findings.length, findings: findings.slice(offset, end),
    nextOffset: end < findings.length ? end : null,
  };
}

function counted(n: number, noun: string) {
  return n + ' ' + noun + (n === 1 ? '' : 's');
}

export function formatReview(result: ReturnType<typeof reviewNames>) {
  const lines = [counted(result.total, 'review candidate') + ' · priority applies to investigation only', result.limits, result.question];
  if (result.total) lines.push(Object.entries(result.totals).filter(([, count]) => count)
    .map(([action, count]) => action + ' ' + count).join(' · '));
  if (Array.isArray(result.scope)) {
    for (const s of result.scope)
      lines.push(display(s.path) + ' · ' + [counted(s.gitMarkers, 'Git marker'), counted(s.directories, 'other folder'),
        counted(s.links, 'link'), counted(s.files, 'file')].join(', '));
  }
  if (result.target) lines.push('Selected ' + display(result.target.path) + ' · ' + result.target.kind);
  for (const f of result.findings) {
    const extra = f.totalPaths - f.paths.length;
    lines.push('[' + f.priority + '] ' + f.action + ' · ' + f.paths.map(display).join(' · ') +
      (extra ? ' · +' + extra : ''), '  ' + f.evidence, '  ' + f.check);
  }
  if (result.nextOffset !== null) lines.push('Continue with --offset ' + result.nextOffset);
  return lines.join('\n');
}
