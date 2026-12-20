#!/usr/bin/env node

/**
 * canopytag CLI dispatcher
 *
 * Routes `canopytag <command> [args]` to the appropriate handler.
 * Uses tsx to execute TypeScript source directly — no build step required.
 *
 * Usage:
 *   canopytag stats [options]
 *   canopytag ls [options]
 *   canopytag query [options]
 *   canopytag focus <question> [--stdin]
 *   canopytag context <file> [options]
 *   canopytag assess <file> [--todo <id>]
 *   canopytag compare <file...> [options]
 *   canopytag tags [options]
 *   canopytag todos [options]
 *   canopytag todo done <id> --receipt <ref>   # alias of todos
 *   canopytag comments [options]
 *   canopytag merge --preview --theirs <ref> [options]
 *   canopytag projects [project] [options]
 *   canopytag status [project] [options]   # rollup for a status update
 *   canopytag health [options]
 *   canopytag doctor [options]
 *   canopytag work <subcommand> [options]
 *   canopytag analytics [options]
 *   canopytag mcp [options]          # write project-local .mcp.json
 *   canopytag serve [options]        # start the backend JSON API (not the web UI)
 *   canopytag hook install           # install analytics hook
 *   canopytag publish-check [options] # scan unpushed work for private terms
 */

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const require = createRequire(import.meta.url);
const cliDir = join(__dirname, '..', 'src', 'cli');

const COMMANDS = {
  init:      join(cliDir, 'init.ts'),
  stats:     join(cliDir, 'stats.ts'),
  ls:        join(cliDir, 'ls.ts'),
  query:     join(cliDir, 'query.ts'),
  focus:     join(cliDir, 'focus.ts'),
  names:     join(cliDir, 'names.ts'),
  context:   join(cliDir, 'context.ts'),
  assess:    join(cliDir, 'assess.ts'),
  compare:   join(cliDir, 'compare.ts'),
  tags:      join(cliDir, 'tags.ts'),
  todos:     join(cliDir, 'todos.ts'),
  todo:      join(cliDir, 'todos.ts'),   // alias: canopytag todo done <id>
  comments:  join(cliDir, 'comments.ts'),
  merge:     join(cliDir, 'merge.ts'),
  integration: join(cliDir, 'integration.ts'),
  'merge-driver': join(cliDir, 'merge-driver.ts'),
  setup:     join(cliDir, 'setup.ts'),
  projects:  join(cliDir, 'projects.ts'),
  status:    join(cliDir, 'status.ts'),
  health:    join(cliDir, 'health.ts'),
  doctor:    join(cliDir, 'doctor.ts'),
  work:      join(cliDir, 'work.ts'),
  analytics: join(cliDir, 'analytics.ts'),
  mcp:       join(cliDir, 'mcp.ts'),
  coverage:  join(cliDir, 'coverage.ts'),
  hook:      join(cliDir, 'hook.ts'),
  'publish-check': join(cliDir, 'publish-check.ts'),
  serve:     join(__dirname, '..', 'src', 'backend', 'server.ts'),
};

const HELP = `canopytag — annotate, review, and navigate any codebase

Commands:
  init        Initialize a repo for annotation (canopytag/canopy.json)
  stats       Overview: file counts, authority distribution, open TODOs
  ls          List annotated files by authority, open work or review date
  query       Authored catalogue search and relationship exploration
  focus       Rank a short page from the catalogue or piped grep paths
  names       Audit tracked file and directory names for ambiguity and search gaps
  context     Compact context block for files or features
  assess      Read decisions, evidence, scope and next checks for a file or task
  compare     Compare authority, review status and lifecycle
  tags        Browse tags and report tag hygiene
  todos       List, create, update, or close file and project TODOs (alias: todo)
  comments    Review existing file comments newest-first with bounded filters
  merge       Preview a three-way merge of committed CanopyTag records
  integration Inspect local branches, worktrees and possible merge conflicts
  setup       Opt-in repo setup: setup merge-driver registers the metadata merge driver
  projects    List, inspect, create, or update multi-file work contexts
  status      Per-project rollup: state line, landed, in flight, needs a human, next
  health      Find recorded holds, risks and evidence gaps
  doctor      Deterministic metadata and maintenance checks
  work        Claim, query, renew, and release local active work
  coverage    Authored scope coverage, neutral repo inventory, and orphans
  analytics   Inspect agent activity heatmap
  mcp         Write or preview a project-local .mcp.json entry
  serve       Start the backend JSON API (does not serve the web UI)
  hook        Install/manage the analytics hook
  publish-check  Scan unpushed commits and changes for private terms

Run \`canopytag <command> --help\` for command-specific options.
Global: --repo <path> or REPO_ROOT env to target a specific repo. --version prints the version.

Opening the web UI (humans):
  From a CanopyTag checkout, run \`npm run dev\` and open http://localhost:5180
  This starts the Vite frontend and the backend API together.

  \`canopytag serve\` starts only the API on http://127.0.0.1:3100 — opening that
  port in a browser returns JSON, not the interface. Use it when you want the API
  alone, or are already running the frontend yourself.
`;

const command = process.argv[2];

if (command === '--version' || command === '-v') {
  const { version } = require('../package.json');
  const commit = spawnSync('git', ['-C', join(__dirname, '..'), 'rev-parse', '--short', 'HEAD'], { encoding: 'utf-8' });
  const sha = commit.status === 0 ? commit.stdout.trim() : '';
  process.stdout.write(`canopytag ${version}${sha ? ` (${sha})` : ''}\n`);
  process.exit(0);
}

if (!command || command === '--help' || command === '-h') {
  process.stdout.write(HELP);
  process.exit(0);
}

const target = COMMANDS[command];

if (!target) {
  process.stderr.write(`Unknown command: ${command}\n\nRun \`canopytag --help\` for available commands.\n`);
  process.exit(1);
}

// Forward remaining args to the target script via tsx
const forwardArgs = process.argv.slice(3);

// Use tsx's JS entrypoint directly through Node so the wrapper stays shell-free
// on Windows and Unix alike.
const tsxCli = require.resolve('tsx/cli');

const result = spawnSync(process.execPath, [tsxCli, target, ...forwardArgs], {
  stdio: 'inherit',
  env: process.env,
});

process.exit(result.status ?? 1);
