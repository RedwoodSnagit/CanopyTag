# CanopyTag

<p align="center">
  <img src="./src/frontend/assets/logo.png" alt="CanopyTag logo" width="80" />
</p>

<p align="center">
  <strong>A semantic map for codebases that agents and humans can actually use.</strong>
</p>

Coding agents are smart in 2026, but they still navigate most repositories the
hard way: search, open files, infer intent, repeat. They can brute-force their
way through a codebase, or a human can point them around, but neither path gives
them durable context they can reuse next session.

CanopyTag gives your repo that missing map.

It stores structured, repo-local context next to your code: file summaries,
authority levels, quality scores, file/project TODOs, comments, related files,
hot spots, tags, feature clusters, multi-file project execution packets, and
agent activity.
Humans can browse and maintain the file map in the web UI. Agents can query the
full context through the CLI or MCP before they burn tokens guessing which
files matter.

README.md and AGENTS.md can explain the basics. CanopyTag turns that context
into a queryable, per-file navigation layer: what is this file, how important is
it, what depends on it, how fresh is the knowledge, what needs work, and what
should I read next?

## What It Gives You

- A web UI with Explorer, sortable Tables, Projects, Graph, Analytics, and Activity views
- A CLI for orientation, search-result enrichment, TODOs, health and maintenance checks, and analytics
- An MCP server so agents can read and write repo context directly
- File relationships and feature clustering so agents can follow meaning, not just folders
- Project packets that connect multi-file intent, computed task readiness, typed dependencies/resources, milestones, retained evidence, linked files, and file backlinks without becoming a board
- Authority, quality, freshness, lifecycle, and attention signals so agents know what to trust
- Hot spots from recent reads, writes, and searches
- Local, expiring work claims so concurrent agents can see current editing intent
- A review feed for agent-authored metadata changes
- A Claude Code analytics hook for recent file/search heat
- A small forest-themed demo repo that shows the full workflow

## Why This Matters For Agents

Most agent navigation still starts with brute-force discovery:

```bash
rg -l "validateToken" src tests
```

That finds files, but it does not answer the questions that decide what happens
next:

- Which result is canonical?
- Which file is stale, experimental, or deprecated?
- Which doc explains the intent?
- Which test proves the behavior?
- Which related files should be read together?
- Which TODOs or review notes change the risk of the edit?

CanopyTag supports two complementary entry points: authored catalogue search
when you do not yet know the right file or vocabulary, and post-source-search
enrichment when `rg` has already found concrete candidates:

```bash
canopytag query --search "token validation"
canopytag context src/auth/middleware.ts src/auth/tokens.ts
canopytag query --feature auth --detail 4
canopytag context --project PRJ-001
```

Catalogue search is local, bounded, and limited to authored metadata: path,
title, summary, tags, feature name/description, open TODO text/tags, active
lifecycle reasons, and finding/bug comments (including legacy warning comments).
Results expose matched fields and terms. Relationship paths are deliberately
excluded from search text; use query detail levels or graph commands to traverse them. The source files remain
the truth.

## Current Release

CanopyTag's source repository is public. The application is prerelease and
currently installed from source; the package is not published to npm yet.

The project is designed to be local-first:

- No cloud service
- No auth
- No source-file modification
- Repo annotations live in `canopytag/canopy.json`
- Local-only activity, identity, MCP, and hook config should stay uncommitted

For the exact boundary between shared repo metadata and local-only operating
files, see [Repo-local data and public repo hygiene](./docs/repo-local-data.md).

## Quick Start

Requires Node.js 20.19+, 22.12+, or 24+ — the range supported by Vite and
Vitest. Node 18, 21, and 23 will not work.

```bash
git clone https://github.com/RedwoodSnagit/CanopyTag.git
cd CanopyTag
npm install
npm link
```

`npm link` makes the `canopytag` command available from other repos on the same
machine. If you do not want a global link, run commands from this checkout with
`node bin/canopytag.mjs <command>`.

On Windows, npm also creates a `canopytag.ps1` shim. If PowerShell execution
policy blocks that shim, use `canopytag.cmd <command>` or the direct Node form
above; both reach the same local CLI without changing execution policy.

Start the web UI:

```bash
npm run dev
```

Open:

- Frontend: http://localhost:5180
- Backend: http://localhost:3100

The backend binds to `127.0.0.1` by default because its local repository API
does not provide authentication. To expose it deliberately, start the backend
with `npm run dev:backend -- --host 0.0.0.0` or set `CANOPYTAG_HOST`. Use a
non-loopback host only on a trusted network; browser CORS is not authentication.

When run from the CanopyTag checkout, the app starts on the bundled demo repo.
Use `Switch Repo` in the header to point the UI at another local folder.

## Try The Demo

The bundled demo is `forest_repo_demo`, a tiny forest-ecosystem Python project.
The code is intentionally small; the interesting layer is the CanopyTag metadata
around it.

In the demo, try these views:

- `Explorer` for file summaries, scores, TODOs, comments, and freshness
- `Table` for sortable repo-wide metadata
- `Graph` for feature clusters and related-file navigation
- `Analytics` for recent agent/search heat
- `Activity` for agent-authored changes waiting for human review

The demo is meant to show that CanopyTag complements source reading. It gives
agents brief queryable context and gives humans a fast visual map of the repo.

## Use It On Your Repo

Initialize a target repo:

```bash
canopytag init --repo /path/to/your/repo
```

This creates:

```text
your-repo/
  canopytag/
    canopy.json
    agent_manifest.json
    settings.json
    tags.json
    profile.local.json  # local identity, git-ignored
  src/
  tests/
```

The visible `canopytag/` directory is intentional. Agents discover it more
reliably than hidden metadata folders, and CanopyTag treats it as the canonical
metadata location.

New `canopy.json` files keep `repo_root` blank by default. CanopyTag resolves
the active repo from `--repo`, `REPO_ROOT`, the current working directory, or the
web UI repo picker so shared metadata does not need to contain a local absolute
path.

Terminology note: **CanopyTag checkout** means this tool repository. **`canopytag/`
directory** means the metadata folder inside whatever repo you are annotating.
The shared name is deliberate: it makes the metadata folder obvious to agents,
while docs use "checkout" vs. "directory" to avoid ambiguity.

Point CLI commands at a repo with `--repo`:

```bash
canopytag stats --repo /path/to/your/repo
```

Or set `REPO_ROOT`:

```bash
export REPO_ROOT=/path/to/your/repo
canopytag stats
```

If you use npm scripts from the CanopyTag checkout, pass command arguments after
`--`:

```bash
npm run stats -- --repo /path/to/your/repo
```

## Agent Workflow

CanopyTag works best as a compact discovery and judgment layer around normal
source search.

```bash
rg -l "validateToken" src tests
canopytag context src/auth/middleware.ts src/auth/tokens.ts
```

The intended loop is:

1. Use `stats` to orient before diving in.
2. Use `query --search ...` for catalogue discovery when filenames or terminology are uncertain.
3. Use `rg -l` or similar tools to confirm real source hits.
4. Use `context` to enrich those hits with summaries, authority, warnings, and relationships.
5. Use `compare` when deciding which of several files should win a conflict.
6. Use `query --feature ... --detail 4` when the hits cluster around a feature.
7. Use `projects` or `context --project` when work spans files and the missing
   context is why they belong together.
8. Check `work` before editing shared paths, claim the paths you will change,
   and release the claim when finished or handed off.
9. Use the live comment inbox to share findings during linked-worktree work.
10. Promote reviewed findings into the map and review other agent edits in Activity.
11. Run `doctor` periodically or before committing shared metadata.

Active work and activity heat answer different questions. A work claim records
explicit current intent: who is editing which paths, why, and until when. The
heatmap records observed recent reads, writes, and searches. Claims do not alter
heat or attention scores, and heat never implies that a path is reserved.

## CLI Reference

For a shorter command flow, see the [CLI cheatsheet](./docs/cli-cheatsheet.md).

CLI and MCP query results label superseded files and disclose unresolved or
invalid lifecycle marks, including review-due/expired reasons and successor
paths. The display grows with detail and points to `context` when marks or
successors are omitted. These warnings do not change ranking, filtering or
apply `retrieval_treatment`; lifecycle editing and filters remain future work.

```bash
canopytag init --repo /path/to/repo       # initialize canopytag metadata

canopytag stats                          # orient: counts, authority, TODOs
canopytag stats --feature core           # scoped overview

canopytag ls                             # top files by authority
canopytag ls --all --tag api             # filter by tag
canopytag ls --sort attention            # files needing attention

canopytag query --feature core           # progressive feature exploration
canopytag query --feature core --detail 4
canopytag query --search "cache invalidation"  # authored catalogue discovery
canopytag query --search "cache" --tag backend # search + filters compose

canopytag context src/lib/api.ts         # compact file context
canopytag context hit1.ts hit2.md        # enrich grep hits
canopytag context --feature auth         # feature context
canopytag context --project PRJ-001      # multi-file project context

canopytag projects                       # active project contexts
canopytag projects PRJ-001               # intent/readiness/dependencies/resources/receipts
canopytag projects add --name "Token refresh" --agent-name "<model>"   # new project
canopytag projects update PRJ-001 --state "Ships before beta" --health on_track --agent-name "<model>"
canopytag status                         # per-project rollup: state, landed, in flight, needs a human, next
canopytag status PRJ-001 --prs prs.json --format markdown   # join gh pr list JSON via Tracks lines
canopytag status --glance --prs prs.json      # one screen: needs you, running, landed, projects, record health
canopytag query --project PRJ-001 --detail 3

canopytag compare docs/spec.md src/api.ts # authority, quality, review, trust order

canopytag todos                          # Canopy-native file/project TODOs by priority
canopytag todos --priority 2             # P1 and P2
canopytag todos --project PRJ-001        # project-owned TODOs only
canopytag todos --id RT-001              # exact owners and full text, including archived matches
canopytag todos --archive                # browse archived file and project TODOs
canopytag todos restore RT-001 --file src/lib/api.ts
canopytag todos add --project PRJ-001 --text "Retry on 401" --agent-name "<model>"
canopytag todos update RT-001 --project PRJ-001 --status in_progress --agent-name "<model>"
canopytag todos update RT-001 --project PRJ-001 --owner agent:codex --acceptance "Retries once" --agent-name "<model>"
canopytag todos update RT-001 --project PRJ-001 --pr 42 --agent-name "<model>"   # link a pull request
canopytag todo done RT-001 --receipt 42 --agent-name "<model>"                     # close with a receipt
canopytag todos from-pr --pr-json pr.json --agent-name "<model>"                    # apply Closes:/Tracks: lines
canopytag todos update RT-001 --brief "Read docs/auth.md first." --check "objective|npm test -- --run|exit 0" --agent-name "<model>"
canopytag comments --feature auth --type finding # recent comments in a feature
canopytag comments inbox                 # read findings shared by linked worktrees
canopytag merge --preview --theirs <ref> # inspect metadata reconciliation before a merge
canopytag setup merge-driver --dry-run   # opt-in: let Git merge metadata record by record

canopytag tags                           # browse tag usage
canopytag tags --health                  # soft tag hygiene report

canopytag health                         # authority/quality and lifecycle attention
canopytag doctor                         # deterministic metadata maintenance checks
canopytag work check src/auth            # inspect active claims overlapping a path
canopytag work claim --path src/auth --summary "Repair token refresh" --owner codex --session thread-123
canopytag work renew AW-... --ttl 2h --owner codex --session thread-123
canopytag work release AW-... --note "Tests passing; ready for review" --owner codex --session thread-123
canopytag analytics                      # recent agent/search heat
canopytag coverage                       # authored scopes + neutral repo inventory
canopytag coverage --scope production_candidate  # one scope's gaps/proposals
canopytag mcp --repo /path/to/repo       # write project-local MCP config
canopytag hook install                   # install Claude Code analytics hook
canopytag publish-check                  # private terms in unpushed commits/changes
```

Every command accepts `--help`. Most commands accept `--repo <path>`.

Use **Deferred** for TODOs you plan to revisit and **Dismissed** for work
you've decided to set aside. Dismissed file and project TODOs are hidden by
default. Use **Show dismissed** in the web UI or `canopytag todos --all` to
find and reopen them. They can also be archived and restored.

### Meaningful Coverage

Whole-repository annotation percentage is an inventory statistic, not a product
quality score. Repositories can declare small, authored `scope_sets` in
`canopytag/canopy.json` for purposes such as `production_candidate`,
`alpha_critical`, or `supported_research`:

```json
{
  "scope_sets": {
    "production_candidate": {
      "name": "Production candidate",
      "description": "Release-facing routes and canonical guidance",
      "members": [
        { "path": "src/server.ts", "kind": "file", "role": "entrypoint" },
        { "path": "docs", "kind": "directory", "role": "canonical_document" }
      ]
    }
  }
}
```

File members are covered by `files` cards; directory members are covered by
`directories` cards. Missing or wrong-kind subjects are reported separately
instead of calling an intentional directory a missing file. Supported member
roles are `component`, `entrypoint`, `canonical_document`, `test`, and
`resource`.

Optional generated candidates live outside authored truth in
`canopytag/generated/scope-membership.json`. The sidecar requires a provider,
artifact fingerprint, generation time, freshness deadline, and explicit
proposals. `coverage` and `canopytag_coverage` display fresh or stale proposals
but never add them to the authored denominator or promote them into
`canopy.json`.

## MCP Setup

CanopyTag exposes its read/write surface through MCP so compatible agents can
query and update repo context directly.

Preferred project-local setup:

```bash
canopytag mcp --repo /path/to/your/repo
```

This writes `/path/to/your/repo/.mcp.json` with a `canopytag` server entry that
points at this checkout and sets `REPO_ROOT` to the target repo.

The generated `.mcp.json` contains local absolute paths. Keep it uncommitted or
review it before sharing a public repo.

Preview the merged config:

```bash
canopytag mcp --repo /path/to/your/repo --print
```

Replace an existing `canopytag` MCP entry:

```bash
canopytag mcp --repo /path/to/your/repo --force
```

After changing MCP config, restart the client/session and verify registration:

```bash
claude mcp list
```

### Manual MCP Config

If you prefer to edit config yourself, add this to `.mcp.json` at the repo root
or to a client settings file that supports `mcpServers`:

```json
{
  "mcpServers": {
    "canopytag": {
      "command": "node",
      "args": [
        "/absolute/path/to/CanopyTag/node_modules/tsx/dist/cli.mjs",
        "/absolute/path/to/CanopyTag/src/mcp/server.ts"
      ],
      "env": {
        "REPO_ROOT": "/path/to/target/repo"
      }
    }
  }
}
```

### MCP Tools

| Tool | Purpose |
|------|---------|
| `canopytag_stats` | Repo counts, authority distribution, open TODOs |
| `canopytag_ls` | List annotated files by score, authority, or attention |
| `canopytag_query` | Bounded authored catalogue search and progressive relationship exploration |
| `canopytag_comments` | Read recent comments with author, type, text, file, and feature filters |
| `canopytag_submit_live_comment` | Stage an attributed, source-anchored comment in the shared inbox |
| `canopytag_comment_inbox` | Read staged comments and their applicability in the current checkout |
| `canopytag_promote_live_comment` | Record a selected inbox comment in the current checkout's map |
| `canopytag_context` | Compact context for files, features, or projects |
| `canopytag_compare` | Compare exact files by authority, quality, review, and trust order |
| `canopytag_todos` | List TODOs, look up exact IDs, browse archives, and find linked follow-ups |
| `canopytag_projects` | List project contexts with ready/blocked/claimed task counts |
| `canopytag_project` | Inspect one project's tasks, dependencies, milestones, resources, receipts, files, and activity |
| `canopytag_status` | Roll projects up for a status update: state line, landed, in flight, needs a human, next ready |
| `canopytag_health` | Authority/quality mismatches and lifecycle attention |
| `canopytag_doctor` | Broken paths, ID collisions, review drift, orphans, portability, and pending review |
| `canopytag_tags` | Browse tag usage and run soft tag hygiene checks |
| `canopytag_manifest` | Inspect the agent activity/review feed |
| `canopytag_fan_in` | Reverse relationship graph |
| `canopytag_fan_out` | Forward relationship graph |
| `canopytag_coverage` | Authored scope coverage, generated non-counting proposals, neutral repo inventory, and orphans |
| `canopytag_annotate` | Update file metadata |
| `canopytag_add_comment` | Add observations, even on locked files |
| `canopytag_add_todo` | Create a TODO with an optional link to its source comment |
| `canopytag_update_todo` | Edit a TODO, its project execution packet (owners, acceptance, dependencies, paths, resources), receipts, or linked pull requests through Activity-reviewed writes |
| `canopytag_restore_todo` | Reopen an archived TODO in its original file or project |
| `canopytag_add_project` | Create a reviewable project context |
| `canopytag_update_project` | Replace selected project fields through reviewed writes |
| `canopytag_rename_tag` | Consolidate duplicate tags |
| `canopytag_stage_suggestion` | Add sidecar-only suggestions or manual stale notes |
| `canopytag_active_work` | Query local active work by path or owner |
| `canopytag_claim_work` | Claim files/directories with an expiring advisory lease |
| `canopytag_renew_work` | Renew an owned work claim |
| `canopytag_release_work` | Release or hand off a work claim |

Agents write directly to `canopy.json` by default. `agent_manifest.json` acts as
the companion activity/review feed so humans can later agree, fix, or reject
agent-authored changes. Staged suggestions wait for a reviewer to preview and
apply or dismiss them in Activity. Humans can also create and edit tasks in
Projects, browse and reopen archived TODOs, and create linked follow-ups from
findings in Explorer.

### Active Work Coordination

`canopytag work` is a deliberately small coordination layer, not a new task
manager or orchestrator. It stores advisory claims in the git-ignored
`canopytag/.active_work.json` sidecar. Claims may cover files or directories,
default to exclusive, expire after four hours, and can link to a file or project
TODO by ID. A claim linked to a project TODO marks that task claimed in
`projects` and `status`, whatever paths it covers:

```bash
canopytag work check src/auth
canopytag work claim --path src/auth --summary "Repair token refresh" \
  --owner codex --session thread-123 --ttl 2h --todo-id AUTH-014 \
  --todo-file src/auth/token.ts
canopytag work release AW-... --owner codex --session thread-123 \
  --note "Implementation and focused tests complete"
```

To share claims across linked worktrees, release any checkout-local claims and
run `git config --local canopytag.sharedWork true` in the target repository.
All its linked worktrees then use one Git-local claims store.

Use an `in_progress` TODO, draft/experimental status, or lifecycle mark when the
repository itself is unfinished. Use active work only for the ephemeral fact
that a particular worker is editing paths now. Claims do not block Git writes,
complete linked TODOs, call a model, or upload repository data. Expiry prevents
abandoned claims from becoming permanent locks; `--force` is an explicit escape
hatch after reviewing a stale or abandoned claim.

Mutation commands require an explicit owner unless `CANOPYTAG_AGENT_NAME` or
`MCP_CLIENT_NAME` is set; a session is strongly recommended for concurrent
agents. Expired claims cannot be renewed: create a new claim so overlaps are
checked again. End a planned directory path with `/` to give it directory scope.
Released and expired history is retained locally for seven days, capped at 500
records.

For managed checkouts with read-only Git internals, set
`CANOPYTAG_COORDINATION_DIR` to the same absolute writable directory in each
session. Linked worktrees then share claims and the live inbox there.

### Live Findings And Merge Preview

Use the live inbox to share observations across linked worktrees without
rewriting the reviewed map. Pick a checkout for promotion after reviewing the
comment against its source. Existing code branches that already carry metadata
can use the three-way merge preview to find which changes can be combined,
and `canopytag setup merge-driver` (opt-in) lets Git merge the metadata files
record by record. See the [workflow and command examples](./docs/cli-cheatsheet.md#share-findings-and-preview-metadata-merges).

## Claude Code Analytics Hook

MCP support is general. The built-in analytics hook is Claude Code-specific.

From the target repo:

```bash
canopytag hook install
```

This merges a `PostToolUse` hook into `.claude/settings.json`. The hook records
Claude `Read`, `Edit`, `Write`, `Grep`, `Glob`, and Bash `rg`/`ripgrep` events
to `canopytag/.analytics.json`.

CanopyTag automatically adds a local ignore rule for `.analytics.json` and its
temporary siblings before writing. Query analytics are best-effort and never
make a retrieval command fail.

Search query strings are not stored. When tool output includes result paths,
CanopyTag records those files as search hits so they contribute to heat without
counting as opened files.

The generated `.claude/settings.json` hook entry may contain a local absolute
path. Keep it uncommitted or review it before sharing a public repo.

## Review And Attribution

Human UI writes use `canopytag/profile.local.json`. CanopyTag creates it from
`CANOPYTAG_AUTHOR_NAME`, Git `user.name`, or the OS username, and keeps it
git-ignored so cloned repos do not inherit another person's name.

MCP write tools accept optional `agent_name` and `agent_session` parameters. If
omitted, the server uses `CANOPYTAG_AGENT_NAME` and `CANOPYTAG_AGENT_SESSION`,
then falls back to a generic agent signature.

Active-work mutations are stricter because identity controls claim ownership:
they require `agent_name`, `CANOPYTAG_AGENT_NAME`, or `MCP_CLIENT_NAME`. Supply a
per-task `agent_session` whenever multiple agents may use the same name.

Agent-authored changes stay useful immediately. Human review is a confidence
layer, not a gate. The Activity view lets humans agree, request a fix, or reject
recent agent work.

## What Gets Annotated

Each file entry in `canopy.json` can include:

| Field | Meaning |
|-------|---------|
| `summary` | What the file does and why it matters |
| `validity`, `clarity`, `completeness`, `stability` | Quality scores from 1 to 5 |
| `authority_level` | Trust hierarchy from idea to standard |
| `status` | Active, draft, experimental, deprecated, superseded, or archived |
| `tags` | Filterable labels |
| `feature_id` | Feature or conceptual group |
| `todos` | Work items with priority, tags, difficulty, and author |
| `comments` | Human and agent observations with type and confidence |
| `related_files` | Typed file relationships with closeness from 1 to 5 |
| `lifecycle_marks` | Temporary, provisional, superseded, condensation, and review-needed trust modifiers |
| `io_metadata` | Inputs and outputs for scripts and entrypoints |

## Repos, Workspaces, Features, And Tags

A repo is the source boundary: its files and shared CanopyTag annotations live
with that repo, in its own `canopytag/canopy.json`. A workspace is a planned
operator configuration that selects an explicit set of repo roots for queries;
the current CLI and MCP operate on one selected repo at a time. Multi-repo
workspace queries are still on the roadmap. “Family” is informal shorthand for
related repos, not a CanopyTag entity or a public metadata object.

A feature is a curated, durable capability or coherent subsystem within one
repo. Its description should make its boundary clear. The lightweight feature
card can optionally name a canonical starting file and owners; detailed truth
stays on file entries. Each file currently has one primary `feature_id`.

Tags are labels for subjects that can cut across features, such as a language,
concern or platform. They can appear on many files and feature
cards. Features, tags, and repo relationships do not form a nested
family-to-feature-to-tag taxonomy. File connections carry an optional typed
relation and closeness to describe how two files relate. A metadata link or
feature assignment does not by itself establish adoption, ownership, or release
status; use recorded evidence and the responsible repo's decision.

For example, `authentication` can be a feature with a canonical starting page;
`security` can tag both authentication and audit-log files. A feature earns its
card through a useful boundary and entry point; a shared subject can stay a tag.

Projects, features, directories, and TODOs may also carry a `brief` and
`checks`. A brief is about 100 words at most and mostly links: it routes an
agent to the documents that hold the detail instead of restating them. A
longer brief is kept and warned about, never refused. Checks say how
work there is verified: objective checks name a command and what passing looks
like; subjective checks name the principles document, the audit structure, and
the role that judges. A receipt can name the check it is evidence for
(`--validates`). CanopyTag never executes a check's command. See
[the cheatsheet](docs/cli-cheatsheet.md#route-with-briefs-and-say-how-work-is-checked).

## Scoring Conventions

Quality dimensions use 1 to 5:

| Dimension | Question |
|-----------|----------|
| Validity | Does this match reality? Has it been tested or verified? |
| Clarity | Can humans and agents parse the intent without confusion? |
| Completeness | How much of the intended work is done? |
| Stability | How settled is this design? Will it change soon? |

Authority is hierarchy, not just quality:

| Level | Meaning |
|-------|---------|
| 1 - Idea | Exploratory notes, non-normative |
| 2 - Blueprint | Coherent design or in-work implementation |
| 3 - Guideline | Recommended practice for a declared scope |
| 4 - Specification | Requirements or contracts for a declared scope |
| 5 - Standard | The governing source for a declared scope |

Check that both sources apply to the decision and are current for that scope.
If they conflict, prefer the higher-authority source. The web selector shows
the names of the levels. CLI output can also show their ordinal positions.

Freshness is separate from status. A specification can govern an experiment;
declared authority does not establish implementation, product adoption or
release readiness.

Metadata edits preserve the existing annotation review date and reviewer.
Use **Mark annotations reviewed** in the file details only after checking that
the annotations still describe the file accurately. The web API records this
explicit assertion with `POST /api/file/meta` and
`{ "path": "src/module.ts", "reviewAnnotations": true }`. Score approval remains
a separate action; neither action validates runtime behavior. A file must
already have a CanopyTag card before its annotation review can be recorded.

The derived date comparison remains:

| Label | Meaning |
|-------|---------|
| `Fresh` | Reviewed and no drift signal detected |
| `Review Drift` | This file or a close related file changed after review |
| `Unknown` | No recorded review date, or no Git modification evidence to verify it |

`Stale` is currently a documented/manual concept. There is not yet a separate
persisted stale override editor, so UI, CLI, and MCP currently emit `Fresh`,
`Review Drift`, and `Unknown`.

Lifecycle marks are separate from freshness, status, and authority. The first
read-only slice preserves optional marks in `canopy.json`, derives open, due,
expired, or resolved state at read time, and surfaces active warnings in
`context`, `compare`, and `health`. Direct mark writes, filters, promotion, and
UI editing are not implemented yet.

## Honest Scope

CanopyTag is most useful when its annotations are maintained by humans, agents,
or both. The metadata is deliberately explicit: it gets more valuable as the repo
is revisited, corrected, and connected over time.

- Use catalogue search for discovery; use source search, your editor, and code reading for source truth.
- Use CanopyTag to order that work: importance, trust, freshness, TODOs,
  relationships, hot spots, and feature clusters.
- CanopyTag does not show or edit source code; it is the map beside the code.
- Projects and TODOs are repo context, not a full project-management system:
  typed dependency readiness is supported, but there are no boards, sprints,
  required due dates, notifications, scheduling, or autonomous dispatch.
- Graph views visualize CanopyTag relationships, not language import graphs.
- Annotations travel with the repo; local-only files should stay uncommitted or
  be explicitly reviewed before sharing.

## Development

Useful commands:

```bash
npm run dev          # Vite frontend + Fastify backend
npm run build        # TypeScript + production frontend build
npm test -- --run    # Vitest suite
npm run test:e2e     # Optional Playwright smoke tests
```

Architecture at a glance:

- Frontend: React, Vite, TypeScript, Zustand, TanStack Table, react-arborist
- Backend: Fastify file-system API
- CLI: TypeScript scripts dispatched through `bin/canopytag.mjs`
- MCP: Stdio server reusing CLI builders
- Styling: Tailwind CSS, OKLCH forest palette, Manrope UI font, Plus Jakarta Sans wordmark
- Data: `canopytag/canopy.json` per target repo

CanopyTag respects `.gitignore` and `.ctagignore` when building the tree.
Common directories such as `node_modules`, `.git`, `__pycache__`, and `.venv`
are always excluded.

## More Reading

- [CanopyTag vs ripgrep](./docs/canopytag-vs-ripgrep.md)
- [CLI cheatsheet](./docs/cli-cheatsheet.md)
- [Repo-local data and public repo hygiene](./docs/repo-local-data.md)
- [Roadmap](./docs/roadmap.md)
- [Agent analytics design](./docs/design/agent-analytics.md)
- [Agent guide](./AGENTS.md)
