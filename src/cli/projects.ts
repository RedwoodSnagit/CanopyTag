#!/usr/bin/env node
import { exactProjects } from '../shared/project-ids.js';
/**
 * canopytag projects — thin multi-file work/context umbrellas
 *
 * Projects connect intent, features, files, questions, and project-owned
 * TODOs. They are deliberately not boards, sprints, or nested task trees.
 */

import { parseArgs } from 'node:util';
import { readActiveWork, resolveActiveWorkPath } from '../backend/lib/active-work.js';
import { readAgentManifest, resolveAgentManifestPath } from '../backend/lib/agent-manifest.js';
import { readCanopy, withCanopyMetadataLock } from '../backend/lib/canopy.js';
import { countTaskReadiness, resolveProjectTaskReadiness } from '../shared/project-tasks.js';
import type { AgentManifest, Author, Canopy, Project, ProjectHealth, WorkClaim } from '../shared/types.js';
import { BRIEF_MAX_WORDS, normalizeAuthor, PROJECT_HEALTH } from '../shared/types.js';
import { checksFromFlags } from '../backend/lib/briefs.js';
import { briefedLines } from '../shared/briefs.js';
import { CORE_OPTIONS, resolveCanopyPath, resolveRepoRoot, truncate } from './shared.js';

export interface ProjectRow {
  id: string;
  name: string;
  status: Project['status'];
  owners: string;
  features: string;
  files: number;
  openTodos: number;
  readyTasks: number;
  blockedTasks: number;
  claimedTasks: number;
  milestones: number;
}

export const HEALTH_LABELS: Record<ProjectHealth, string> = {
  on_track: 'On track', at_risk: 'At risk', waiting_on_human: 'Waiting on a human',
};

export function formatAuthor(author: Author): string {
  const signature = normalizeAuthor(author);
  return signature.name ? `${signature.role}:${signature.name}` : signature.role;
}

function compactList(values: string[] | undefined, limit = 3): string {
  if (!values?.length) return '-';
  const shown = values.slice(0, limit).join(', ');
  return values.length > limit ? `${shown} +${values.length - limit}` : shown;
}

export function findProject(canopy: Canopy, ref: string): [string, Project] {
  const projects = Object.entries(canopy.projects ?? {});
  const exact = exactProjects(canopy, ref);
  if (exact.length > 1) throw new Error('Project reference is ambiguous: ' + ref);
  if (exact.length) return exact[0];

  const needle = ref.toLowerCase();
  const matches = projects.filter(([key, project]) =>
    key.toLowerCase().includes(needle) ||
    project.id.toLowerCase().includes(needle) ||
    project.name.toLowerCase().includes(needle)
  );
  if (matches.length === 0) throw new Error(`Project not found: ${ref}`);
  if (matches.length > 1) {
    throw new Error(`Project reference is ambiguous: ${ref} (${matches.map(([, p]) => p.id).join(', ')})`);
  }
  return matches[0];
}

export function collectProjects(
  canopy: Canopy,
  opts: { status?: Project['status']; all?: boolean } = {},
  claims: WorkClaim[] = [],
): ProjectRow[] {
  return Object.values(canopy.projects ?? {})
    .filter(project => opts.all || opts.status !== undefined || project.status !== 'done')
    .filter(project => !opts.status || project.status === opts.status)
    .map(project => {
      const readiness = countTaskReadiness(resolveProjectTaskReadiness(project, claims));
      return {
        id: project.id,
        name: project.name,
        status: project.status,
        owners: (project.owners ?? []).map(formatAuthor).join(', ') || '-',
        features: compactList(project.featureIds),
        files: project.files?.length ?? 0,
        openTodos: (project.todos ?? []).filter(todo => todo.status === 'open' || todo.status === 'in_progress').length,
        readyTasks: readiness.ready,
        blockedTasks: readiness.blocked,
        claimedTasks: readiness.claimed,
        milestones: project.milestones?.length ?? 0,
      };
    })
    .sort((a, b) => {
      const rank = { active: 0, paused: 1, done: 2 };
      return rank[a.status] - rank[b.status] || a.id.localeCompare(b.id);
    });
}

export function buildProjects(
  canopy: Canopy,
  opts: { status?: Project['status']; all?: boolean; limit?: number } = {},
  claims: WorkClaim[] = [],
): string {
  const rows = collectProjects(canopy, opts, claims);
  if (rows.length === 0) return 'No projects match.';

  const limit = opts.limit ?? 20;
  const shown = rows.slice(0, limit);
  const nameWidth = Math.min(36, Math.max(4, ...shown.map(row => row.name.length)));
  const lines = [
    `${'ID'.padEnd(9)}  ${'STATUS'.padEnd(7)}  ${'NAME'.padEnd(nameWidth)}  ${'FILES'.padStart(5)}  ${'OPEN'.padStart(4)}  ${'READY'.padStart(5)}  ${'BLOCK'.padStart(5)}  FEATURES`,
    '-'.repeat(9 + 2 + 7 + 2 + nameWidth + 2 + 5 + 2 + 4 + 2 + 5 + 2 + 5 + 2 + 8),
  ];
  for (const row of shown) {
    lines.push(
      `${row.id.padEnd(9)}  ${row.status.padEnd(7)}  ${truncate(row.name, nameWidth).padEnd(nameWidth)}  ${String(row.files).padStart(5)}  ${String(row.openTodos).padStart(4)}  ${String(row.readyTasks).padStart(5)}  ${String(row.blockedTasks).padStart(5)}  ${row.features}`
    );
  }
  if (rows.length > shown.length) lines.push(`\n... ${rows.length - shown.length} more. Use --limit ${rows.length} to see all.`);
  lines.push(`\n${rows.length} project${rows.length === 1 ? '' : 's'}`);
  return lines.join('\n');
}

export function buildProjectDetail(
  canopy: Canopy,
  ref: string,
  manifest?: AgentManifest,
  claims: WorkClaim[] = [],
): string {
  const [key, project] = findProject(canopy, ref);
  const taskReadiness = resolveProjectTaskReadiness(project, claims);
  const readinessByTask = new Map(taskReadiness.map(item => [item.taskId, item]));
  const readinessCounts = countTaskReadiness(taskReadiness);
  const lines = [
    `${project.id} — ${project.name}`,
    `Status: ${project.status}`,
  ];
  if (project.stateLine) {
    lines.push(`State: ${HEALTH_LABELS[project.stateLine.health] ?? project.stateLine.health}. ${project.stateLine.outcome} (${project.stateLine.updatedAt.slice(0, 10)})`);
  }
  if (project.description) lines.push(`Why: ${project.description}`);
  lines.push(...briefedLines(project, ''));
  if (project.owners?.length) lines.push(`Owners: ${project.owners.map(formatAuthor).join(', ')}`);
  if (project.featureIds?.length) lines.push(`Features: ${project.featureIds.join(', ')}`);
  if (project.createdAt) lines.push(`Created: ${project.createdAt} by ${formatAuthor(project.createdBy)}`);
  if (project.completedAt) lines.push(`Completed: ${project.completedAt}`);
  lines.push(`Readiness: ${readinessCounts.ready} ready, ${readinessCounts.blocked} blocked, ${readinessCounts.claimed} claimed`);

  lines.push('', `Files (${project.files?.length ?? 0})`);
  if (!project.files?.length) {
    lines.push('  - none');
  } else {
    for (const filePath of project.files) {
      const summary = canopy.files[filePath]?.summary;
      lines.push(`  - ${filePath}${summary ? ` — ${truncate(summary, 100)}` : ''}`);
    }
  }

  if (project.openQuestions?.length) {
    lines.push('', 'Open questions');
    for (const question of project.openQuestions) lines.push(`  - ${question}`);
  }

  if (project.milestones?.length) {
    lines.push('', `Milestones (${project.milestones.length})`);
    for (const milestone of project.milestones) {
      const timing = milestone.completedAt
        ? `completed ${milestone.completedAt}`
        : milestone.targetAt ? `target ${milestone.targetAt}` : 'open anchor';
      lines.push(`  - ${milestone.id} [${timing}] ${milestone.name}`);
      if (milestone.description) lines.push(`    ${milestone.description}`);
    }
  }

  lines.push('', `Project tasks / TODOs (${project.todos?.length ?? 0})`);
  const todos = project.todos ?? [];
  if (todos.length === 0) {
    lines.push('  - none');
  } else {
    for (const todo of todos) {
      const readiness = readinessByTask.get(todo.id);
      lines.push(`  - ${todo.id} P${todo.priority} [${readiness?.state ?? todo.status}] ${todo.text}`);
      if (todo.whyNow) lines.push(`    Why now: ${todo.whyNow}`);
      lines.push(...briefedLines(todo, '    '));
      if (todo.milestoneId) lines.push(`    Milestone: ${todo.milestoneId}`);
      if (todo.owners?.length) lines.push(`    Owners: ${todo.owners.map(formatAuthor).join(', ')}`);
      if (todo.reviewers?.length) lines.push(`    Reviewers: ${todo.reviewers.map(formatAuthor).join(', ')}`);
      if (todo.dependencies?.length) {
        lines.push(`    Dependencies: ${todo.dependencies.map(edge => `${edge.type} ${edge.taskId}${edge.reason ? ` (${edge.reason})` : ''}`).join('; ')}`);
      }
      if (todo.ownedPaths?.length) lines.push(`    Owned paths: ${todo.ownedPaths.join(', ')}`);
      if (todo.excludedPaths?.length) lines.push(`    Exclusions: ${todo.excludedPaths.join(', ')}`);
      if (todo.resources?.length) {
        lines.push('    Resources:');
        for (const resource of todo.resources) {
          lines.push(`      - ${resource.role} ${resource.kind}: ${resource.ref}${resource.label ? ` — ${resource.label}` : ''}`);
        }
      }
      if (todo.acceptance?.length) {
        lines.push('    Acceptance:');
        for (const criterion of todo.acceptance) lines.push(`      - ${criterion}`);
      }
      if (todo.openQuestions?.length) {
        lines.push('    Required decisions:');
        for (const question of todo.openQuestions) lines.push(`      - ${question}`);
      }
      const readinessBlockers = readiness?.blockers.filter(blocker => blocker.kind !== 'claim') ?? [];
      const activeClaims = readiness?.blockers.filter(blocker => blocker.kind === 'claim') ?? [];
      if (readinessBlockers.length) lines.push(`    Readiness blockers: ${readinessBlockers.map(blocker => blocker.message).join('; ')}`);
      if (activeClaims.length) lines.push(`    Active claims: ${activeClaims.map(blocker => blocker.message).join('; ')}`);
      if (todo.receipts?.length) {
        lines.push('    Receipts:');
        for (const receipt of todo.receipts) {
          lines.push(`      - ${receipt.id} ${receipt.kind}/${receipt.outcome} ${receipt.recordedAt} by ${formatAuthor(receipt.actor)} — ${receipt.summary}`);
          for (const resource of receipt.resources ?? []) lines.push(`        ${resource.role} ${resource.kind}: ${resource.ref}`);
          if (receipt.residualRisk) lines.push(`        Residual risk: ${receipt.residualRisk}`);
        }
      }
      if (todo.residualRisks?.length) lines.push(`    Residual risks: ${todo.residualRisks.join('; ')}`);
    }
  }

  const recent = manifest?.entries
    .filter(entry => entry.projectId === key || entry.projectId === project.id)
    .slice(-5)
    .reverse();
  if (recent?.length) {
    lines.push('', 'Recent project activity');
    for (const entry of recent) {
      lines.push(`  - ${entry.id} [${entry.status}] ${entry.headline ?? entry.kind ?? 'activity'}`);
    }
  }

  return lines.join('\n');
}

function run(): void {
  const { values, positionals } = parseArgs({
    options: {
      ...CORE_OPTIONS,
      status: { type: 'string' },
      all: { type: 'boolean', short: 'a' },
      limit: { type: 'string', short: 'n' },
    },
    allowPositionals: true,
    strict: false,
  });

  if (values.help) {
    console.log(`canopytag projects [project] — list projects or show one project\n\nCreate one project: canopytag projects add --help\nNumber provisional projects: canopytag projects number --help\nUpdate one project or its state line: canopytag projects update <project> --help\nRoll projects up for a status update: canopytag status --help\n\nOptions:\n  -r, --repo <path>       Repo root (default: cwd)\n      --status <status>    active, paused, or done\n  -n, --limit <count>     Max list results (default: 20)\n  -a, --all               Include completed projects\n  -h, --help              Show this help`);
    return;
  }

  const status = values.status as Project['status'] | undefined;
  if (status && !['active', 'paused', 'done'].includes(status)) {
    console.error('Invalid status: must be active, paused, or done');
    process.exit(1);
  }
  const repoOption = values.repo as string | undefined;
  const repoRoot = resolveRepoRoot(repoOption);
  const canopy = readCanopy(resolveCanopyPath(repoOption));
  const claims = readActiveWork(resolveActiveWorkPath(repoRoot)).claims;
  try {
    console.log(positionals[0]
      ? buildProjectDetail(canopy, positionals[0], readAgentManifest(resolveAgentManifestPath(repoRoot)), claims)
      : buildProjects(canopy, {
          status,
          all: values.all as boolean | undefined,
          limit: parseInt(values.limit as string, 10) || undefined,
        }, claims));
  } catch (error: any) {
    console.error(error.message);
    process.exit(1);
  }
}

/** Parses `human`, `agent`, or `role:name` into a project owner. */
export function parseOwner(value: string): Author {
  const [role, ...rest] = value.split(':');
  const name = rest.join(':').trim();
  if (role !== 'human' && role !== 'agent') {
    throw new Error(`Owner must be human, agent, human:<name> or agent:<name>, not "${value}".`);
  }
  return name ? { role, name } : role;
}

async function runAdd(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...CORE_OPTIONS,
      name: { type: 'string' },
      id: { type: 'string' },
      description: { type: 'string' },
      status: { type: 'string' },
      owner: { type: 'string', multiple: true },
      feature: { type: 'string', multiple: true },
      file: { type: 'string', multiple: true },
      question: { type: 'string', multiple: true },
      'agent-name': { type: 'string' },
      'agent-session': { type: 'string' },
    },
  });
  if (values.help) {
    console.log(`Usage: canopytag projects add --name <name> [options]

  --name <name>               Project name (required, unique)
  --id <PRJ-nnn>              Explicit ID; generated when omitted
  --description <text>        Why this work exists and what outcome it advances
  --status <status>           active (default), paused, or done
  --owner <role[:name]>       human, agent, human:<name> or agent:<name> (repeatable)
  --feature <id>              Feature ID (repeatable)
  --file <path>               Repo-relative file the project involves (repeatable)
  --question <text>           Open question (repeatable)
  --agent-name <name>         Model identity (or CANOPYTAG_AGENT_NAME)
  --agent-session <id>        Optional session identifier
  --repo, -r <path>           Target repo (or REPO_ROOT)

Add the project's work with: canopytag todos add --project <id> --text <text>`);
    return;
  }

  if (positionals.length) throw new Error('projects add takes no positional arguments. Pass the name with --name.');
  const name = values.name;
  if (!name?.trim()) throw new Error('Provide --name.');
  const status = values.status as Project['status'] | undefined;
  if (status && !['active', 'paused', 'done'].includes(status)) {
    throw new Error('Invalid status: must be active, paused, or done');
  }
  const agentName = values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME;
  if (!agentName?.trim()) throw new Error('Provide --agent-name or set CANOPYTAG_AGENT_NAME.');

  const owners = values.owner?.map(parseOwner);
  const { handleAddProject } = await import('../mcp/tools/writes.js');
  const canopyPath = resolveCanopyPath(values.repo);
  console.log(withCanopyMetadataLock(canopyPath, () => handleAddProject(canopyPath, {
    id: values.id,
    name,
    description: values.description,
    status,
    owners,
    feature_ids: values.feature,
    files: values.file,
    open_questions: values.question,
    agent_name: agentName,
    agent_session: values['agent-session'],
  })));
}

async function runUpdate(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...CORE_OPTIONS,
      state: { type: 'string' },
      health: { type: 'string' },
      'clear-state': { type: 'boolean' },
      brief: { type: 'string' },
      'clear-brief': { type: 'boolean' },
      check: { type: 'string', multiple: true },
      'checks-json': { type: 'string' },
      'clear-checks': { type: 'boolean' },
      name: { type: 'string' },
      description: { type: 'string' },
      status: { type: 'string' },
      owner: { type: 'string', multiple: true },
      feature: { type: 'string', multiple: true },
      file: { type: 'string', multiple: true },
      question: { type: 'string', multiple: true },
      'agent-name': { type: 'string' },
      'agent-session': { type: 'string' },
    },
  });
  if (values.help) {
    console.log(`Usage: canopytag projects update <project> [options]

  --state <outcome>           The outcome the project is driving at, in one line
  --health <health>           ${PROJECT_HEALTH.join(', ')}
  --clear-state               Remove the state line
  --name <name>               Rename the project
  --description <text>        Why this work exists
  --status <status>           active, paused, or done
  --owner <role[:name]>       Replace owners (repeatable)
  --feature <id>              Replace feature IDs (repeatable)
  --file <path>               Replace files (repeatable)
  --question <text>           Replace open questions (repeatable)
  --brief <text>              Routing brief, mostly links (about ${BRIEF_MAX_WORDS} words; longer warns)
  --clear-brief               Remove the brief
  --check <spec>              Replace checks (repeatable): [label:]objective|run|pass[|scope]
                              or subjective|principles|audit|judge (judge is a role)
  --checks-json <json>        Replace checks with a JSON array (when a command contains "|")
  --clear-checks              Remove the checks
  --agent-name <name>         Model identity (or CANOPYTAG_AGENT_NAME)
  --agent-session <id>        Optional session identifier
  --repo, -r <path>           Target repo (or REPO_ROOT)

The state line leads canopytag status. --state or --health alone keeps the
other part; every write refreshes its date, so restating it records a check.`);
    return;
  }

  if (positionals.length !== 1) throw new Error('Provide one project ID or name. See canopytag projects update --help.');
  if (values['clear-state'] && (values.state !== undefined || values.health !== undefined)) {
    throw new Error('Use --state/--health or --clear-state, not both.');
  }
  if (values['clear-brief'] && values.brief !== undefined) throw new Error('Use --brief or --clear-brief, not both.');
  if (values['clear-checks'] && (values.check || values['checks-json'] !== undefined)) {
    throw new Error('Use --check/--checks-json or --clear-checks, not both.');
  }
  const checks = values['clear-checks'] ? [] : checksFromFlags(values.check, values['checks-json']);
  const status = values.status as Project['status'] | undefined;
  if (status && !['active', 'paused', 'done'].includes(status)) {
    throw new Error('Invalid status: must be active, paused, or done');
  }
  if (values.health !== undefined && !(PROJECT_HEALTH as readonly string[]).includes(values.health)) {
    throw new Error(`Health must be one of ${PROJECT_HEALTH.join(', ')}, not "${values.health}".`);
  }
  const agentName = values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME;
  if (!agentName?.trim()) throw new Error('Provide --agent-name or set CANOPYTAG_AGENT_NAME.');

  const stateLine = values['clear-state'] ? null
    : values.state !== undefined || values.health !== undefined
      ? { outcome: values.state, health: values.health as ProjectHealth | undefined }
      : undefined;
  const { handleUpdateProject } = await import('../mcp/tools/writes.js');
  const canopyPath = resolveCanopyPath(values.repo);
  console.log(withCanopyMetadataLock(canopyPath, () => handleUpdateProject(canopyPath, {
    project: positionals[0],
    state_line: stateLine,
    name: values.name,
    description: values.description,
    status,
    owners: values.owner?.map(parseOwner),
    feature_ids: values.feature,
    files: values.file,
    open_questions: values.question,
    brief: values['clear-brief'] ? null : values.brief,
    checks,
    agent_name: agentName,
    agent_session: values['agent-session'],
  })));
}

async function runNumber(args: string[]) {
  const { values } = parseArgs({ args, options: {
    ...CORE_OPTIONS, 'reserve-through': { type: 'string' }, apply: { type: 'boolean' }, issuer: { type: 'boolean' }, 'agent-name': { type: 'string' },
  } });
  if (values.help) {
    console.log('Usage: canopytag projects number [--repo <root>] [--reserve-through N] [--apply --agent-name <name> [--issuer]]\n'
      + 'Preview provisional projects. Reserve numbers through N for unmerged projects. Choose --issuer once on the single numbering clone. Applying keeps old IDs as aliases.');
    return;
  }
  const { numberProjects } = await import('../backend/lib/project-numbering.js');
  const result = numberProjects(resolveCanopyPath(values.repo), {
    reserveThrough: values['reserve-through'] === undefined ? undefined : Number(values['reserve-through']),
    apply: values.apply, issuer: values.issuer, agentName: values['agent-name'] ?? process.env.CANOPYTAG_AGENT_NAME,
  });
  const lines = [(values.apply ? 'Applied' : 'Preview') + ' · ' + result.changes.length + (result.changes.length === 1 ? ' project' : ' projects')];
  for (const change of result.changes) lines.push(change.from + ' -> ' + change.to);
  if (result.backup) lines.push('Local backup: ' + result.backup);
  if (result.needsIssuer && !values.apply) lines.push('Select this clone with --issuer --apply only if it will issue all final numbers.');
  console.log(lines.join('\n'));
}

const isDirectRun = process.argv[1]?.endsWith('projects.ts') || process.argv[1]?.endsWith('projects.js');
if (isDirectRun) {
  const sub = process.argv[2] === 'number' ? runNumber : process.argv[2] === 'add' ? runAdd : process.argv[2] === 'update' ? runUpdate : undefined;
  if (sub) {
    sub(process.argv.slice(3)).catch(error => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
  } else {
    run();
  }
}
