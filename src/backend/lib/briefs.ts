import { z } from 'zod';
import { briefLengthWarning } from '../../shared/briefs.js';
import type { Check } from '../../shared/types.js';
import { BRIEF_MAX_WORDS } from '../../shared/types.js';

/** A role token such as owner or design-reviewer. A person's name is not a role. */
export const JUDGE_ROLE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const text = z.string().trim().min(1);

export const objectiveCheckSchema = z.object({
  kind: z.literal('objective'),
  run: text.describe('The command, as typed from the repository root. CanopyTag never runs it.'),
  pass: text.describe('What passing looks like, such as "exit 0, no failures"'),
  scope: text.optional().describe('Path, glob, or area the check covers; defaults to the record'),
  label: text.optional(),
}).strict();

export const subjectiveCheckSchema = z.object({
  kind: z.literal('subjective'),
  principles: text.describe('The document the work is judged against: a repo path (may carry #anchor) or URL'),
  audit: text.describe('The structure of the audit: a rubric or review-sheet path, or a short phrase'),
  judge: z.string().trim().regex(JUDGE_ROLE, 'judge must be a role token such as owner or design-reviewer, not a name')
    .describe('A role such as owner or design-reviewer, never a person'),
  label: text.optional(),
}).strict();

export const checkSchema = z.discriminatedUnion('kind', [objectiveCheckSchema, subjectiveCheckSchema]);

/** Length is a guide: a long brief is stored, and the write reports `briefWarnings`. */
export const briefSchema = z.string().trim();

/** MCP and CLI input fields; null or "" clears the brief, [] clears the checks. */
export const briefedInputSchema = {
  brief: briefSchema.nullable().optional()
    .describe(`Routing brief of about ${BRIEF_MAX_WORDS} words at most, mostly links to the documents that hold the detail. Longer is stored with a warning. null or "" clears.`),
  checks: z.array(checkSchema).optional()
    .describe('How work here is verified: {kind:"objective",run,pass,scope?} or {kind:"subjective",principles,audit,judge}. Replaces the list; [] clears.'),
};

export class BriefError extends Error {}

/** Normalized stored value: undefined clears the field. A long brief is never refused. */
export function briefValue(brief: string | null | undefined): string | undefined {
  return brief?.trim() || undefined;
}

/** Warning lines a write prints for the brief it stored: the same message doctor reports. */
export function briefWarnings(brief: string | null | undefined): string[] {
  const warning = briefLengthWarning(brief?.trim() || undefined);
  return warning ? [`Warning: ${warning}`] : [];
}

export function checksValue(checks: readonly unknown[]): Check[] | undefined {
  const parsed = z.array(checkSchema).safeParse(checks);
  if (!parsed.success) throw new BriefError(`Invalid checks: ${parsed.error.issues.map(issue => `${issue.path.join('.')} ${issue.message}`).join('; ')}`);
  const labels = parsed.data.map(check => check.label?.toLowerCase()).filter(Boolean);
  const twice = labels.find((label, index) => labels.indexOf(label) !== index);
  if (twice) throw new BriefError(`Two checks share the label "${twice}"; a label names one check.`);
  return parsed.data.length ? labelChecks(parsed.data.map(check => Object.fromEntries(
    Object.entries(check).filter(([, value]) => value !== undefined),
  ) as unknown as Check)) : undefined;
}

/**
 * Gives each check without a label one made from its content, such as
 * npm-test-run for `npm test -- --run`, so a validation receipt names the
 * check itself and keeps naming it when the list is reordered. The same
 * content gives the same label, so replacing the list keeps the labels.
 */
export function labelChecks(checks: readonly Check[]): Check[] {
  const taken = new Set(checks.flatMap(check => check.label ? [check.label.toLowerCase()] : []));
  return checks.map(check => {
    if (check.label) return check;
    const source = check.kind === 'objective' ? check.run : check.principles;
    const base = source.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
      .split('-').filter(Boolean).slice(0, 4).join('-').slice(0, 32).replace(/-+$/, '') || 'check';
    let label = base;
    for (let n = 2; taken.has(label); n++) label = `${base}-${n}`;
    taken.add(label);
    return { ...check, label };
  });
}

/**
 * Parses the CLI form `objective|run|pass[|scope]` or
 * `subjective|principles|audit|judge`. Use --checks-json when a command
 * itself contains "|".
 */
export function parseCheckSpec(value: string): Check {
  return checksValue([checkFromSpec(value)])![0];
}

/** One spec as a check object, labelled only if the spec names it. */
function checkFromSpec(value: string): Record<string, string | undefined> {
  const [head, ...parts] = value.split('|').map(part => part.trim());
  // "label: objective|..." names the check; validation receipts use the name.
  const named = /^(.+?)\s*:\s*(objective|subjective)$/.exec(head);
  const kind = named ? named[2] : head;
  const label = named ? { label: named[1] } : {};
  if (kind === 'objective' && (parts.length === 2 || parts.length === 3)) {
    const [run, pass, scope] = parts;
    return { kind, run, pass, ...(scope ? { scope } : {}), ...label };
  }
  if (kind === 'subjective' && parts.length === 3) {
    const [principles, audit, judge] = parts;
    return { kind, principles, audit, judge, ...label };
  }
  throw new BriefError(
    `Check must be [label:]objective|run|pass[|scope] or [label:]subjective|principles|audit|judge, not "${value}". `
    + 'Use --checks-json when a command contains "|".',
  );
}

export function parseChecksJson(value: string): Check[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new BriefError(`--checks-json is not JSON: ${(error as Error).message}`);
  }
  if (!Array.isArray(parsed)) throw new BriefError('--checks-json must be a JSON array of checks.');
  return checksValue(parsed) ?? [];
}

/** Combines --check and --checks-json; undefined when neither was given. */
export function checksFromFlags(specs: string[] | undefined, json: string | undefined): Check[] | undefined {
  if (specs?.length && json !== undefined) throw new BriefError('Use --check or --checks-json, not both.');
  if (json !== undefined) return parseChecksJson(json);
  // Label the list as a whole, so two checks with the same command differ.
  return specs === undefined ? undefined : checksValue(specs.map(checkFromSpec)) ?? [];
}
