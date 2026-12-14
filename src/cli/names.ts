import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';
import MiniSearch from 'minisearch';
import { focusPathText } from '../shared/catalogue-search.js';
import { CORE_OPTIONS, resolveRepoRoot } from './shared.js';

type Kind = 'file' | 'directory';
type Reason = 'path collision' | 'spelling variants' | 'same name' | 'joined words';
interface Entry {
  path: string;
  kind: Kind;
  words: string[];
  missingTokens: string[];
  hint: string;
}
interface Group {
  reason: Reason;
  words: string[];
  total: number;
  examples: Entry[];
}
interface Options {
  scope?: string;
  explain?: string;
  kind?: string;
  limit?: number;
  offset?: number;
}

const tokenize: (s: string) => string[] = MiniSearch.getDefault('tokenize');
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const fold = (word: string) => word.normalize('NFC').toLowerCase();
const leaf = (file: string) => file.slice(file.lastIndexOf('/') + 1);

// The extra acronym boundary is a diagnostic, not a promise of relevance.
// Preserve test/spec markers and version numbers. Only strip the final extension.
export function nameWords(name: string, kind: Kind): string[] {
  const ext = kind === 'file' ? path.posix.extname(name) : '';
  const stem = name.slice(0, name.length - ext.length).normalize('NFC');
  return fold(stem.replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2').replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2'))
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
}

function relative(raw: string): string {
  const value = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  if (value === '.') return '';
  if (!value || /^[a-z]:/i.test(value) || value.split('/').some((p) => !p || p === '..' || p === '.')) {
    throw new Error('Use a repository-relative path.');
  }
  return value;
}

function add(map: Map<string, Entry[]>, k: string, entry: Entry) {
  const list = map.get(k);
  if (list) list.push(entry);
  else map.set(k, [entry]);
}

function labelPeers(rows: Entry[]) {
  // Count every suffix once per path. No pairwise comparisons on common
  // names such as README. A root-level name may need the explicit ./ prefix.
  const counts = new Map<string, number>();
  const tails = rows.map((row) => {
    const segments = row.path.split('/');
    return segments.map((_, i) => segments.slice(-i - 1).join('/'));
  });
  for (const list of tails) for (const suffix of list) counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
  rows.forEach((r, i) => {
    r.hint = tails[i].find((s) => counts.get(s) === 1) ?? './' + r.path;
  });
}

const priority: Record<Reason, number> = {
  'path collision': 0,
  'spelling variants': 1,
  'joined words': 2,
  'same name': 3,
};

export function auditNames(paths: string[], options: Options = {}) {
  const scope = options.scope ? relative(options.scope) : '';
  const explain = options.explain ? relative(options.explain) : undefined;
  const { offset = 0, limit = 10, kind } = options;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    throw new Error('Use --limit 1–100 and a non-negative integer --offset.');
  }
  if (kind !== undefined && kind !== 'file' && kind !== 'directory')
    throw new Error('Use --kind file or directory.');
  if (explain !== undefined && !explain)
    throw new Error('Choose a tracked file or directory below the root.');
  const entries = new Map<string, Kind>();
  for (const p of paths) {
    if (scope && p !== scope && !p.startsWith(scope + '/')) continue;
    entries.set(p, 'file');
    let dir = p;
    while (dir.includes('/')) {
      dir = dir.slice(0, dir.lastIndexOf('/'));
      if (entries.has(dir) || dir.length < scope.length) break;
      entries.set(dir, 'directory');
    }
  }
  if (scope && !entries.size) throw new Error('No tracked paths in that scope.');
  const byWords = new Map<string, Entry[]>();
  const byPath = new Map<string, Entry[]>();
  const byName = new Map<string, Entry>();
  const counts = { file: 0, directory: 0 };
  for (const [p, type] of entries) {
    if (kind && type !== kind) continue;
    counts[type]++;
    const words = nameWords(leaf(p), type);
    const tokens = new Set(tokenize(focusPathText(p)).map(fold));
    const missingTokens = [...new Set(words.filter((w) => w.length > 1 && !tokens.has(w)))];
    const row = { path: p, kind: type, words, missingTokens, hint: leaf(p) };
    byName.set(p, row);
    add(byPath, fold(p), row);
    // A component and its stylesheet are normally a deliberate pair.
    // Keep comparisons within one extension so such pairs don't bury peers.
    const ext = type === 'file' ? fold(path.posix.extname(p)) : '';
    add(byWords, JSON.stringify([type, ext, words.length ? words : [fold(leaf(p))]]), row);
  }
  const target = explain === undefined ? undefined : byName.get(explain);
  if (explain !== undefined && !target) throw new Error('Path not found in this tracked scope and kind.');
  const findings: Group[] = [];
  const totals: Record<Reason, number> = {
    'path collision': 0,
    'spelling variants': 0,
    'same name': 0,
    'joined words': 0,
  };
  function emit(reason: Reason, rows: Entry[]) {
    if (target && !rows.includes(target)) return;
    totals[reason]++;
    const examples = rows.slice().sort((a, b) => compare(a.path, b.path));
    if (target) {
      examples.splice(examples.indexOf(target), 1);
      examples.unshift(target);
    }
    findings.push({ reason, words: examples[0].words, total: rows.length, examples: examples.slice(0, 4) });
  }
  for (const rows of byPath.values()) if (rows.length > 1) emit('path collision', rows);
  for (const rows of byWords.values()) {
    if (rows.length > 1) {
      labelPeers(rows);
      const spellings = new Set(
        rows.map((r) => {
          const name = leaf(r.path);
          return r.kind === 'file' ? name.slice(0, name.length - path.posix.extname(name).length) : name;
        }),
      );
      if (new Set(rows.map((r) => fold(r.path))).size > 1)
        emit(spellings.size > 1 ? 'spelling variants' : 'same name', rows);
    }
    for (const row of rows) if (row.missingTokens.length) emit('joined words', [row]);
  }
  findings.sort(
    (a, b) =>
      priority[a.reason] - priority[b.reason] ||
      compare(a.words.join(' '), b.words.join(' ')) ||
      compare(a.examples[0].path, b.examples[0].path),
  );
  const end = Math.min(offset + limit, findings.length);
  return {
    scope: scope || '.',
    counts,
    totals,
    target,
    total: findings.length,
    groups: findings.slice(offset, end),
    nextOffset: end < findings.length ? end : null,
  };
}

function display(value: string) {
  return /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
    ? JSON.stringify(value).replace(
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
        (ch) => '\\u{' + ch.codePointAt(0)!.toString(16) + '}',
      )
    : value;
}

export function formatNames(r: ReturnType<typeof auditNames>) {
  const lines = [r.counts.file + ' files, ' + r.counts.directory + ' directories · ' + r.total + ' findings'];
  if (!r.target) {
    lines.push(
      Object.entries(r.totals)
        .map(([label, n]) => n + ' ' + label)
        .join(' · '),
    );
  }
  if (r.target) {
    lines.push(
      display(r.target.path) + ' · ' + r.target.kind,
      '  Parsed words  ' + (r.target.words.join(' ') || '(none)'),
      '  Distinct suffix  ' + display(r.target.hint),
    );
  }
  for (const group of r.groups) {
    lines.push(group.reason + ' · ' + group.words.join(' ') + ' (' + group.total + ')');
    for (const entry of group.examples) {
      const missing = entry.missingTokens.length
        ? ' · no exact path token for ' + entry.missingTokens.join(', ')
        : '';
      const hint = group.total > 1 && entry.hint !== entry.path ? ' · ' + display(entry.hint) : '';
      lines.push('  ' + display(entry.path) + (entry.kind === 'directory' ? '/' : '') + hint + missing);
    }
    if (group.total > group.examples.length)
      lines.push('  … ' + (group.total - group.examples.length) + ' other paths');
  }
  if (r.nextOffset !== null) lines.push('Continue with --offset ' + r.nextOffset);
  return lines.join('\n');
}

export function trackedNames(repo: string) {
  const raw = execFileSync('git', ['ls-files', '-z', '--cached', '--full-name', '--', ':/'], {
    cwd: repo,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(raw).split('\0').filter(Boolean);
}

if (/[/\\]names\.[tj]s$/.test(process.argv[1] ?? '')) {
  try {
    const { values } = parseArgs({
      options: {
        ...CORE_OPTIONS,
        scope: { type: 'string' },
        explain: { type: 'string' },
        kind: { type: 'string' },
        limit: { type: 'string' },
        offset: { type: 'string' },
        json: { type: 'boolean' },
      },
    });
    if (values.help) {
      console.log(
        'canopytag names [--scope path] [--kind file|directory] [--explain path] [--limit N] [--offset N] [--json] [--repo path]\n' +
          'Audit Git-tracked names. Uses root-relative paths. Reads no file contents and makes no changes.',
      );
    } else {
      const report = auditNames(trackedNames(resolveRepoRoot(values.repo)), {
        ...values,
        limit: Number(values.limit ?? 10),
        offset: Number(values.offset ?? 0),
      });
      console.log(values.json ? JSON.stringify(report) : formatNames(report));
    }
  } catch (error: any) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
