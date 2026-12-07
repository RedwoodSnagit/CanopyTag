#!/usr/bin/env node
/** Bounded review of file-card comments and an explicit live comment inbox. */
import { parseArgs } from 'node:util';
import { readCanopy } from '../backend/lib/canopy.js';
import { listLiveComments, promoteLiveComment, submitLiveComment } from '../backend/lib/comment-inbox.js';
import { resolveAgentAuthor } from '../mcp/tools/writes.js';
import { camelToSnake } from '../shared/case-transform.js';
import type { Author, AuthorRole, AuthorSignature, Canopy, Comment, CommentType, Confidence } from '../shared/types.js';
import { CORE_OPTIONS, resolveCanopyPath, resolveRepoRoot } from './shared.js';

export const COMMENT_TYPES = ['finding', 'bug', 'improvement', 'note'] as const;
export const COMMENTS_DEFAULT_LIMIT = 15;
export const COMMENTS_MAX_LIMIT = 100;

export interface CommentsOptions {
  since?: string;
  author?: string;
  role?: AuthorRole;
  type?: CommentType;
  search?: string;
  file?: string;
  feature?: string;
  limit?: number;
}

export interface CommentRow extends Omit<Comment, 'createdAt'> {
  file: string;
  createdAt?: string;
  featureId?: string;
  chronology: 'known' | 'unknown';
}

export interface CommentsResult {
  comments: CommentRow[];
  total: number;
  omitted: number;
}

/** Require a real ISO calendar date and a zone on timestamps; never normalize bad dates. */
function timestamp(value: unknown, allowDay = false): bigint | undefined {
  if (typeof value !== 'string') return undefined;
  const day = value.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  if (!day) return undefined;
  const calendar = new Date(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) return undefined;
  if (allowDay && value === day) return BigInt(calendar.getTime()) * 1_000_000n;
  const match = value.match(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,9}))?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/);
  if (!match) return undefined;
  const wholeSecond = Date.parse(value.replace(/\.\d+(?=Z|[+-])/, ''));
  if (!Number.isFinite(wholeSecond)) return undefined;
  // Date.parse alone truncates fractions beyond milliseconds. Keep exact
  // nanoseconds internally so an inclusive since boundary cannot admit an
  // earlier comment. Raw source timestamps remain unchanged in the result.
  return BigInt(wholeSecond) * 1_000_000n + BigInt((match[1] ?? '').padEnd(9, '0'));
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function signature(author: Author | undefined): AuthorSignature | undefined {
  return typeof author === 'string' ? { role: author } : author;
}

export function buildComments(canopy: Canopy, options: CommentsOptions = {}): CommentsResult {
  const limit = options.limit ?? COMMENTS_DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > COMMENTS_MAX_LIMIT) {
    throw new Error(`Comment limit must be an integer between 1 and ${COMMENTS_MAX_LIMIT}.`);
  }
  if (options.role !== undefined && options.role !== 'human' && options.role !== 'agent') {
    throw new Error('Comment role must be human or agent.');
  }
  if (options.type !== undefined && !(COMMENT_TYPES as readonly string[]).includes(options.type)) {
    throw new Error(`Comment type must be ${COMMENT_TYPES.join(', ')}.`);
  }
  for (const key of ['author', 'search', 'file', 'feature'] as const) {
    if (options[key] !== undefined && !options[key]!.trim()) throw new Error(`Comment ${key} cannot be empty.`);
  }
  const since = options.since === undefined ? undefined : timestamp(options.since, true);
  if (options.since !== undefined && since === undefined) {
    throw new Error('Comment since must be a valid YYYY-MM-DD date or ISO timestamp with a zone.');
  }

  const rows: { row: CommentRow; time: bigint | undefined; position: number }[] = [];
  for (const [file, card] of Object.entries(canopy.files)) {
    if (options.file !== undefined && file !== options.file) continue;
    if (options.feature !== undefined && card.featureId?.toLowerCase() !== options.feature.toLowerCase()) continue;
    for (const [position, comment] of (card.comments ?? []).entries()) {
      const time = timestamp(comment.createdAt);
      if (since !== undefined && (time === undefined || time < since)) continue;
      const author = signature(comment.author);
      if (options.author !== undefined && author?.name?.toLowerCase() !== options.author.toLowerCase()) continue;
      if (options.role !== undefined && author?.role !== options.role) continue;
      // The web UI stores ordinary notes without a type field. Preserve that
      // absence in output while including those existing notes in this facet.
      if (options.type !== undefined && (comment.type ?? 'note') !== options.type) continue;
      if (options.search !== undefined && !comment.text.toLowerCase().includes(options.search.trim().toLowerCase())) continue;
      rows.push({
        row: { ...comment, file, ...(card.featureId ? { featureId: card.featureId } : {}), chronology: time === undefined ? 'unknown' : 'known' },
        time,
        position,
      });
    }
  }

  rows.sort((a, b) => {
    if (a.time !== b.time) {
      if (a.time === undefined) return 1;
      if (b.time === undefined) return -1;
      return a.time > b.time ? -1 : 1;
    }
    return compareText(a.row.file, b.row.file)
      || compareText(a.row.id ?? '', b.row.id ?? '')
      || a.position - b.position;
  });
  return { comments: rows.slice(0, limit).map(({ row }) => row), total: rows.length, omitted: Math.max(0, rows.length - limit) };
}

export function renderComments(result: CommentsResult): string {
  if (result.total === 0) return 'No file comments match.';
  const lines = ['File-card comments — newest known dates first; unknown chronology last.'];
  for (const comment of result.comments) {
    const author = signature(comment.author);
    const attribution = author ? `${author.role}${author.name ? `:${author.name}` : ''}${author.session ? ` (session ${author.session})` : ''}` : 'author unknown';
    const date = comment.chronology === 'known' ? comment.createdAt : `chronology unknown${comment.createdAt ? ` (recorded: ${comment.createdAt})` : ''}`;
    const confidence = comment.confidence === undefined ? '' : `; confidence ${comment.confidence}/5`;
    lines.push(`${comment.file}#${comment.id ?? '(ID missing)'} [${comment.type ?? 'type unset'}; ${attribution}; ${date}${confidence}]`);
    if (comment.featureId) lines.push(`  Feature: ${comment.featureId}`);
    const text = comment.text.length <= 600 ? comment.text : `${comment.text.slice(0, 600)}… [text truncated; use JSON]`;
    lines.push(`  ${text.replace(/\r?\n/g, '\n  ')}`);
  }
  lines.push(`${result.comments.length} of ${result.total} matching file comments; ${result.omitted} omitted.`);
  if (result.omitted > 0) lines.push('Narrow --since/--author/--role/--type/--search/--file/--feature or increase --limit (maximum 100).');
  return lines.join('\n');
}

const LIVE_USAGE = {
  add: `canopytag comments add --live --file <path> --text <text> --agent-name <model>
    [--agent-session <id>] [--type finding|bug|improvement|note] [--confidence <1-5>]
    [--operation-id <key>]`,
  inbox: 'canopytag comments inbox [--file <path>] [--limit <1-100>]',
  promote: 'canopytag comments promote <artifact-id>',
};

const FORMAT_OPTION = { format: { type: 'string' as const } };
const LIMIT_OPTION = { limit: { type: 'string' as const, short: 'n' as const } };
const FILE_OPTION = { file: { type: 'string' as const } };

function parseFormat(value: string | undefined): 'text' | 'json' {
  if (value === undefined || value === 'text') return 'text';
  if (value === 'json') return value;
  throw new Error('Comment format must be text or json.');
}

function parseLimit(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) throw new Error('Comment limit must be an integer between 1 and 100.');
  return Number(value);
}

function printLiveResult(value: unknown, text: string, format: 'text' | 'json'): void {
  console.log(format === 'json' ? JSON.stringify(camelToSnake(value), null, 2) : text);
}

function runLive(command: keyof typeof LIVE_USAGE, args: string[]): void {
  const options = { ...CORE_OPTIONS, ...FORMAT_OPTION };
  if (command === 'add') {
    const { values } = parseArgs({ args, options: {
      ...options, ...FILE_OPTION,
      live: { type: 'boolean' }, text: { type: 'string' },
      'agent-name': { type: 'string' }, 'agent-session': { type: 'string' },
      type: { type: 'string' }, confidence: { type: 'string' }, 'operation-id': { type: 'string' },
    } });
    if (values.help) {
      console.log(`${LIVE_USAGE.add}\n\nSubmits an attributed comment to the local inbox shared by linked Git worktrees.\n--operation-id allows a safe retry. Also accepts --repo and --format text|json.`);
      return;
    }
    if (!values.live || !values.file || !values.text) throw new Error('Comment add requires --live, --file and --text.');
    const format = parseFormat(values.format);
    const agentName = values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME;
    if (!agentName?.trim()) throw new Error('Provide --agent-name or set CANOPYTAG_AGENT_NAME.');
    if (values.type !== undefined && !(COMMENT_TYPES as readonly string[]).includes(values.type)) {
      throw new Error(`Comment type must be ${COMMENT_TYPES.join(', ')}.`);
    }
    if (values.confidence !== undefined && !/^[1-5]$/.test(values.confidence)) {
      throw new Error('Confidence must be an integer from 1 to 5.');
    }
    const comment = submitLiveComment(resolveRepoRoot(values.repo), {
      path: values.file, text: values.text, author: resolveAgentAuthor({
        agent_name: agentName, agent_session: values['agent-session'],
      }),
      type: values.type as CommentType | undefined,
      confidence: values.confidence === undefined ? undefined : Number(values.confidence) as Confidence,
      operationId: values['operation-id'],
    });
    printLiveResult(comment, `Submitted ${comment.id} for ${comment.path} to the live inbox.`, format);
    return;
  }

  if (command === 'inbox') {
    const { values } = parseArgs({ args, options: { ...options, ...FILE_OPTION, ...LIMIT_OPTION } });
    if (values.help) {
      console.log(`${LIVE_USAGE.inbox}\n\nLists live comments with their promotion status and source applicability in this checkout.\nAlso accepts --repo and --format text|json.`);
      return;
    }
    const format = parseFormat(values.format);
    const comments = listLiveComments(resolveRepoRoot(values.repo), { path: values.file, limit: parseLimit(values.limit) });
    const lines = comments.map(comment => {
      const author = signature(comment.author);
      const attribution = author?.name ?? author?.role ?? 'author unknown';
      const summary = comment.text.length <= 600 ? comment.text : `${comment.text.slice(0, 600)}… [use JSON for full text]`;
      return `${comment.id} ${comment.path} [${comment.promotionStatus}, ${comment.applicability}, ${attribution}, ${comment.createdAt}]\n  ${summary.replace(/\r?\n/g, '\n  ')}`;
    });
    printLiveResult({ comments }, lines.length ? lines.join('\n') : 'No live comments match.', format);
    return;
  }

  const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
  if (values.help) {
    console.log(`${LIVE_USAGE.promote}\n\nPromotes a reviewed inbox artifact into tracked file-card comments.\nAlso accepts --repo and --format text|json.`);
    return;
  }
  if (positionals.length !== 1) throw new Error('Comment promote requires one artifact ID.');
  const format = parseFormat(values.format);
  const result = promoteLiveComment(resolveRepoRoot(values.repo), positionals[0]);
  printLiveResult(result, result.alreadyPromoted
    ? `${positionals[0]} was already promoted as ${result.comment.id}.`
    : `Promoted ${positionals[0]} as ${result.comment.id}.`, format);
}

function run(args: string[]): void {
  const [command, ...rest] = args;
  const liveCommand = command === 'add' || command === 'inbox' || command === 'promote';
  try {
    if (liveCommand) {
      runLive(command, rest);
      return;
    }
    const { values } = parseArgs({
      args,
      options: {
        ...CORE_OPTIONS,
        since: { type: 'string' }, author: { type: 'string' }, role: { type: 'string' },
        type: { type: 'string' }, search: { type: 'string' }, ...FILE_OPTION,
        feature: { type: 'string', short: 'f' }, ...LIMIT_OPTION, ...FORMAT_OPTION,
      },
      strict: true,
    });
    if (values.help) {
      console.log(`canopytag comments — review file-card comments and use the live inbox

Live inbox commands:
  ${LIVE_USAGE.add}
  ${LIVE_USAGE.inbox}
  ${LIVE_USAGE.promote}
  Each accepts --repo, --format and --help.

File-card query options:
  -r, --repo <path>       Target repository (default: cwd or REPO_ROOT)
      --since <date>      Inclusive UTC day or ISO timestamp with Z/offset; up to 9 fraction digits
      --author <name>     Exact author name, case-insensitive
      --role <role>       human or agent; includes legacy role-only attribution
      --type <type>       finding, bug, improvement or note (includes omitted native note type)
      --search <text>     Case-insensitive substring of comment text only
      --file <path>       Exact repository-relative card key (file or directory)
  -f, --feature <id>      Exact feature ID, case-insensitive
  -n, --limit <1-100>     Maximum comments (default: 15)
      --format <format>   text (default) or json; JSON retains full text
  -h, --help              Show help

Newest known timestamps first; unknown/invalid legacy timestamps last unless --since.
Reads comments on canopy.files cards, whose keys may also identify directories.
Project comments and archived comments are outside this card-comment view.`);
      return;
    }
    const format = parseFormat(values.format);
    const limit = parseLimit(values.limit);
    const result = buildComments(readCanopy(resolveCanopyPath(values.repo)), {
      since: values.since, author: values.author, role: values.role as AuthorRole | undefined,
      type: values.type as CommentType | undefined, search: values.search, file: values.file,
      feature: values.feature, limit,
    });
    console.log(format === 'json' ? JSON.stringify(result, null, 2) : renderComments(result));
  } catch (error) {
    const prefix = liveCommand ? 'Live comments' : 'Invalid comments query';
    console.error(`${prefix}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1]?.endsWith('comments.ts') || process.argv[1]?.endsWith('comments.js')) run(process.argv.slice(2));
