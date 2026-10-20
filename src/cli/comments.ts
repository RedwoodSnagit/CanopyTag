#!/usr/bin/env node
/** Read-only, bounded review of existing file comments, newest known dates first. */
import { parseArgs } from 'node:util';
import { readCanopy } from '../backend/lib/canopy.js';
import type { Author, AuthorRole, AuthorSignature, Canopy, Comment, CommentType } from '../shared/types.js';
import { CORE_OPTIONS, resolveCanopyPath } from './shared.js';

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

function run(): void {
  try {
    const { values } = parseArgs({
      options: {
        ...CORE_OPTIONS,
        since: { type: 'string' }, author: { type: 'string' }, role: { type: 'string' },
        type: { type: 'string' }, search: { type: 'string' }, file: { type: 'string' },
        feature: { type: 'string', short: 'f' }, limit: { type: 'string', short: 'n' },
        format: { type: 'string' },
      },
      strict: true,
    });
    if (values.help) {
      console.log(`canopytag comments — read-only review of existing file-card comments

Options:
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
No comments are created, edited, marked reviewed or archived. Project comments
and archived comments are outside this card-comment view.`);
      return;
    }
    const format = values.format ?? 'text';
    if (format !== 'text' && format !== 'json') throw new Error('Comment format must be text or json.');
    if (values.limit !== undefined && !/^\d+$/.test(values.limit)) throw new Error('Comment limit must be an integer between 1 and 100.');
    const result = buildComments(readCanopy(resolveCanopyPath(values.repo)), {
      since: values.since, author: values.author, role: values.role as AuthorRole | undefined,
      type: values.type as CommentType | undefined, search: values.search, file: values.file,
      feature: values.feature, limit: values.limit === undefined ? undefined : Number(values.limit),
    });
    console.log(format === 'json' ? JSON.stringify(result, null, 2) : renderComments(result));
  } catch (error) {
    console.error(`Invalid comments query: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1]?.endsWith('comments.ts') || process.argv[1]?.endsWith('comments.js')) run();
