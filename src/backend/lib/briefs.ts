import { z } from 'zod';
import { briefTooLongMessage, countBriefWords } from '../../shared/briefs.js';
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

export const briefSchema = z.string().trim().superRefine((value, ctx) => {
  const words = countBriefWords(value);
  if (words > BRIEF_MAX_WORDS) ctx.addIssue({ code: 'custom', message: briefTooLongMessage(words) });
});

/** MCP and CLI input fields; null or "" clears the brief, [] clears the checks. */
export const briefedInputSchema = {
  brief: briefSchema.nullable().optional()
    .describe(`Routing brief, ${BRIEF_MAX_WORDS} words or fewer, mostly links to the documents that hold the detail. null or "" clears.`),
  checks: z.array(checkSchema).optional()
    .describe('How work here is verified: {kind:"objective",run,pass,scope?} or {kind:"subjective",principles,audit,judge}. Replaces the list; [] clears.'),
};

export class BriefError extends Error {}

/** Normalized stored values: undefined clears the field. */
export function briefValue(brief: string | null | undefined): string | undefined {
  const value = brief?.trim();
  if (!value) return undefined;
  const words = countBriefWords(value);
  if (words > BRIEF_MAX_WORDS) throw new BriefError(briefTooLongMessage(words));
  return value;
}

export function checksValue(checks: readonly unknown[]): Check[] | undefined {
  const parsed = z.array(checkSchema).safeParse(checks);
  if (!parsed.success) throw new BriefError(`Invalid checks: ${parsed.error.issues.map(issue => `${issue.path.join('.')} ${issue.message}`).join('; ')}`);
  return parsed.data.length ? parsed.data.map(check => Object.fromEntries(
    Object.entries(check).filter(([, value]) => value !== undefined),
  ) as unknown as Check) : undefined;
}

/**
 * Parses the CLI form `objective|run|pass[|scope]` or
 * `subjective|principles|audit|judge`. Use --checks-json when a command
 * itself contains "|".
 */
export function parseCheckSpec(value: string): Check {
  const [kind, ...parts] = value.split('|').map(part => part.trim());
  if (kind === 'objective' && (parts.length === 2 || parts.length === 3)) {
    const [run, pass, scope] = parts;
    return checksValue([{ kind, run, pass, ...(scope ? { scope } : {}) }])![0];
  }
  if (kind === 'subjective' && parts.length === 3) {
    const [principles, audit, judge] = parts;
    return checksValue([{ kind, principles, audit, judge }])![0];
  }
  throw new BriefError(
    `Check must be objective|run|pass[|scope] or subjective|principles|audit|judge, not "${value}". `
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
  return specs?.map(parseCheckSpec);
}
