import type { Briefed, Check } from './types.js';
import { BRIEF_MAX_WORDS } from './types.js';

const MARKDOWN_LINK = /\[([^\]]*)\]\(([^)\s]+)\)/g;

/**
 * Words in a brief, counted so that pointers are cheap and prose is not: a
 * markdown link counts only its text, and a path, URL, or command with no
 * spaces is one word. Tokens with no letter or digit (`-`, `·`) count as zero.
 */
export function countBriefWords(brief: string): number {
  return brief.replace(MARKDOWN_LINK, '$1').split(/\s+/).filter(token => /[\p{L}\p{N}]/u.test(token)).length;
}

/** Markdown link targets in a brief, in order. */
export function briefLinkTargets(brief: string): string[] {
  return [...brief.matchAll(MARKDOWN_LINK)].map(match => match[2]);
}

/** True when the brief names a path, URL, or markdown link: something to route to. */
export function briefHasPointer(brief: string): boolean {
  if (briefLinkTargets(brief).length) return true;
  return brief.split(/\s+/).some(token => {
    const bare = token.replace(/^[`'"(<]+|[`'")>.,;:]+$/g, '');
    return /^https?:\/\//i.test(bare) || /[\w-]\/[\w.-]/.test(bare) || /^[\w.-]+\.[a-z0-9]{1,5}(#[\w-]+)?$/i.test(bare);
  });
}

export function briefTooLongMessage(words: number): string {
  return `Brief is ${words} words; keep it to ${BRIEF_MAX_WORDS} and link to the document that holds the detail.`;
}

/** One display line per check: `obj  <run> -> <pass>  [scope]` or `subj <principles> · audit: … · judge: …`. */
export function formatCheck(check: Check): string {
  const label = check.label ? `${check.label}: ` : '';
  if (check.kind === 'objective') {
    return `obj   ${label}${check.run} -> ${check.pass}${check.scope ? `  [${check.scope}]` : ''}`;
  }
  return `subj  ${label}${check.principles} · audit: ${check.audit} · judge: ${check.judge}`;
}

/** Brief and checks as indented lines, for record detail views. */
export function briefedLines(record: Briefed, indent = '  ', options: { checks?: boolean } = {}): string[] {
  const lines: string[] = [];
  if (record.brief) lines.push(`${indent}Brief: ${record.brief.replace(/\s+/g, ' ').trim()}`);
  if (options.checks !== false && record.checks?.length) {
    lines.push(`${indent}Checks (${record.checks.length}):`);
    for (const check of record.checks) lines.push(`${indent}  ${formatCheck(check)}`);
  }
  return lines;
}

/** A short marker for list rows: ` [brief · 2 checks]`, or '' when neither is set. */
export function briefedMarker(record: Briefed): string {
  const parts = [
    record.brief ? 'brief' : '',
    record.checks?.length ? `${record.checks.length} check${record.checks.length === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  return parts.length ? ` [${parts.join(' · ')}]` : '';
}
