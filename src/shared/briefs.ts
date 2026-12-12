import type { ActionReceipt, Briefed, Check } from './types.js';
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
  return `Brief is ${words} words, over the ${BRIEF_MAX_WORDS}-word guide; move the detail into a document and link to it.`;
}

/** The warning write commands print and doctor reports, or undefined when the brief is within the guide. */
export function briefLengthWarning(brief: string | undefined): string | undefined {
  if (!brief) return undefined;
  const words = countBriefWords(brief);
  return words > BRIEF_MAX_WORDS ? briefTooLongMessage(words) : undefined;
}

/** One display line per check: `obj  <run> -> <pass>  [scope]` or `subj <principles> · audit: … · judge: …`. */
export function formatCheck(check: Check): string {
  const label = check.label ? `${check.label}: ` : '';
  if (check.kind === 'objective') {
    return `obj   ${label}${check.run} -> ${check.pass}${check.scope ? `  [${check.scope}]` : ''}`;
  }
  return `subj  ${label}${check.principles} · audit: ${check.audit} · judge: ${check.judge}`;
}

/**
 * Evidence recorded for one check: the pull requests of validation receipts
 * that name it, or "recorded" for a receipt without one. Empty when none.
 */
export function checkEvidence(check: Check, index: number, receipts: readonly ActionReceipt[] | undefined): string[] {
  // A number names a check only while the check has no label; labelling a
  // list rewrites numbered receipts to the label (pinNumberedReceipts).
  const names = new Set([check.label ? check.label.toLowerCase() : String(index + 1)]);
  const evidence = (receipts ?? []).filter(receipt => receipt.check !== undefined && names.has(receipt.check.toLowerCase()))
    .map(receipt => receipt.resources?.find(resource => resource.kind === 'pull_request')?.ref ?? 'recorded');
  return [...new Set(evidence)];
}

/** Brief and checks as indented lines, for record detail views. A check with validation receipts names them. */
export function briefedLines(
  record: Briefed & { receipts?: ActionReceipt[] }, indent = '  ', options: { checks?: boolean } = {},
): string[] {
  const lines: string[] = [];
  if (record.brief) lines.push(`${indent}Brief: ${record.brief.replace(/\s+/g, ' ').trim()}`);
  if (options.checks !== false && record.checks?.length) {
    lines.push(`${indent}Checks (${record.checks.length}):`);
    record.checks.forEach((check, index) => {
      const evidence = checkEvidence(check, index, record.receipts);
      lines.push(`${indent}  ${formatCheck(check)}${evidence.length ? `  [validated: ${evidence.join(', ')}]` : ''}`);
    });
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
