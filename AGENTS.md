# CanopyTag Agent Guide

This file is for coding agents working in the CanopyTag checkout. It is a
compact operating guide, not a historical handoff log.

## First Read

- `README.md` - public overview, install, demo, CLI, MCP, and concepts
- `docs/cli-cheatsheet.md` - short command flow for agents
- `docs/repo-local-data.md` - shared metadata vs local-only files
- `docs/roadmap.md` - current roadmap and future ideas
- `canopytag/canopy.json` - CanopyTag dogfooding metadata for this repo

## Screenshot reviews

Use the shared [Shots and Playwright library](tools/shots/README.md) at
`~/Projects/Screenshots/Reviews/<project>/<subject>/`. Keep review files
out of Git. Never create a hidden screenshot store. Use `shots list` or
`npm run shots -- list` from the owning checkout and keep selected evidence
with the task before cleanup. See [storage and retention](docs/repo-local-data.md#local-screenshots).

## Terminology

- **CanopyTag checkout** means this app/tool repository.
- **`canopytag/` directory** means the metadata folder inside a repo being
  annotated.
- The shared name is deliberate: visible `canopytag/` folders are easier for
  agents to discover than hidden metadata folders.
- A **repo** owns its source and shared local metadata. A **workspace** is an
  explicitly configured set of repo roots for cross-repo queries; native
  multi-repo workspace queries remain roadmap work. **Family** is informal
  shorthand for related repos, not a native CanopyTag entity.
- A **feature** is a curated, durable capability or coherent subsystem with a
  clear boundary. Its lightweight card may include a canonical file and owners;
  each file currently has one primary `feature_id`. **Tags** are many-to-many
  labels that can cross feature boundaries. Do not treat these as nested
  family/feature/tag levels or infer adoption from a metadata link.

## Local Commands

```bash
npm install
npm run dev
npm run build
npm test -- --run
npm run test:e2e
```

`npm run test:e2e` is optional and requires Playwright browser dependencies.

## Public branches

- Keep `main` as the reviewed source install. Integrate changes on `develop`.
  Both branches are public. Keep local experiments and consumer data private.
- Fetch before reviewing. Check outgoing work against the destination branch
  with `node bin/canopytag.mjs publish-check --base origin/develop` before
  pushing to `develop`. Inspect the diff and the authored records yourself.
- For promotion, run `npm run check:release` on a clean candidate with a
  current `origin/main`, local private terms and Playwright Chromium. Review
  the package listing and verify the checkout is still clean. The command
  checks the full range from `origin/main` even when `develop` is up to date
  with its own upstream. Keep the output local because hits include excerpts.
- Advance `main` to the tested commit by fast-forward. If the histories
  diverge, reconcile them on `develop` and repeat the checks. Keep releases
  and any package publication separate.

## Architecture

```text
src/
  frontend/          React + Vite + TypeScript UI
  backend/           Fastify routes and filesystem libraries
  cli/               Agent-facing command builders and dispatch targets
  mcp/               Stdio MCP server and tool registration
  shared/            Types and case conversion utilities
canopytag/           Dogfood metadata for this checkout
demo/                forest_repo_demo target repo
docs/                Public design notes and roadmap
hooks/               Claude Code analytics hook
```

## Product Boundaries

- Not an IDE: CanopyTag does not show or edit source code.
- Not a task board: the thin project layer links intent, files, features, and
  project-owned TODOs and supports typed task dependencies, resources,
  readiness, and graph views. It does not add sprints, due dates, or a full
  project-management lifecycle.
- Not a parser: graph views visualize metadata relationships, not import graphs.
- Not a source-search replacement: use bounded catalogue search when filenames
  or terminology are uncertain, then confirm candidates with `rg` and source.
- Local-first: shared annotations live in `canopytag/canopy.json`; local-only
  identity, analytics, MCP, and hook config stay ignored or explicitly reviewed.

## Data Conventions

- On disk, JSON uses `snake_case`.
- TypeScript uses `camelCase`.
- Path-like keys are not case-transformed.
- Repos use the visible `canopytag/` metadata directory.
- New `canopy.json` files should keep `repo_root` blank; use runtime repo
  selection (`--repo`, `REPO_ROOT`, cwd, or the web UI) instead of committed
  local absolute paths.
- Never commit `profile.local.json` or local `.analytics.json` files.
- Never commit `.active_work.json`; it is expiring local coordination, not
  persistent project status.
- `canopy.json` no longer carries `last_modified_at`. To let Git merge the
  metadata files record by record, a person opts in once per clone with
  `canopytag setup merge-driver`; agents do not run it unasked.
- Review `.mcp.json` and `.claude/settings.json` before committing; generated
  versions may contain local absolute paths.
- The unauthenticated web backend binds to `127.0.0.1` by default. A
  non-loopback `--host` or `CANOPYTAG_HOST` value is an explicit exposure
  decision and should be used only on a trusted network.

## Agent Workflow

Start broad, then narrow:

```bash
canopytag stats --repo /path/to/repo
canopytag query --search "concept in ordinary language"
rg -l "keyword" src tests
canopytag context path/from/search.ts another/path.md
canopytag compare path/from/search.ts another/path.md
canopytag query --feature feature-id --detail 4
canopytag projects
canopytag status
canopytag context --project PRJ-001
canopytag work check path/to/edit
canopytag work claim --path path/to/edit --summary "Bounded purpose" --owner codex --session thread-id
```

Use:

- `stats` to orient
- `query --search` to discover annotated candidates from authored metadata
- `context` to enrich known paths
- `compare` to decide which of several files should win a conflict
- `query` with feature, tag, or relation filters to explore a neighborhood
- `projects` or `context --project` when work spans files and the missing
  question is why those files belong together
- `todos`, `health`, `doctor`, and `analytics` before wrapping up when the task
  touched shared CanopyTag metadata
- `work check` before editing shared paths; claim bounded paths and release the
  claim on completion or handoff
- When source reveals a concrete issue or useful unresolved question, leave a
  narrow, attributed comment on the real file. State the observation or
  suggested correction; a comment is not approval, a score, or a release
  decision.
- During linked-worktree work, use `comments add --live` or
  `canopytag_submit_live_comment` to share a finding. Promote it explicitly in
  the checkout that will carry the reviewed record.
- Work on this checkout is planned as projects and TODOs in
  `canopytag/canopy.json` (`canopytag projects`). Commits and pull requests
  that advance a TODO carry `Tracks: <TODO-id> · <PRJ-id>`, and a pull request
  that finishes one adds `Closes: <TODO-id>`. Record the TODO's lane and
  acceptance with `todos update --owner/--acceptance`. The pull request that
  does the work closes its own TODO: once it has a number, run
  `canopytag todo done <TODO-id> --receipt "#N"` on its branch and push, so the
  TODO flips when the pull request merges. `todos from-pr` is for auditing and
  repairing pull requests that merged without doing this.
  `canopytag status` gives the rollup for a status update; keep the project's
  state line current with `projects update --state --health`.

## MCP And Hooks

Preferred MCP setup for a target repo:

```bash
canopytag mcp --repo /path/to/repo
```

Claude Code analytics hook setup from the target repo:

```bash
canopytag hook install
```

The hook records reads, edits, writes, grep/glob, Bash `rg`/`ripgrep`, and
CanopyTag query heat. Query strings are intentionally not stored.

Active-work claims are a separate local signal. They describe declared editing
intent and expiry; they do not change the heatmap or persistent TODO state.

## Scoring And Trust

Quality scores are 1-5 for validity, clarity, completeness, and stability.

Authority is hierarchy:

1. Idea
2. Blueprint
3. Guideline
4. Specification
5. Standard

When two entries conflict, prefer the higher-authority source. Lower-authority
files can still be useful, but they should not override higher-authority files
without human judgment.

Freshness is separate from lifecycle status. The current operational labels are
`Fresh`, `Review Drift`, and `Unknown`. Manual `Stale` remains a future/pending
concept.

Metadata edits do not advance `lastReviewed` or change `lastReviewedBy`.
The web UI's **Mark annotations reviewed** action records an explicit annotation
accuracy review. It does not approve quality scores, validate runtime behavior,
or establish product adoption. Preserve existing review dates when doing
classification-only maintenance.

Optional lifecycle marks are read-only trust modifiers for temporary,
provisional, superseded, condensation, and review-needed context. `context`,
`compare`, `health`, and `query` surface active warnings. Until explicit write and
promotion workflows exist, agents should stage proposed lifecycle changes in
`agent_manifest.json` rather than editing them through a write tool.

## When You Change The Repo

- Keep README, `docs/cli-cheatsheet.md`, and `docs/roadmap.md` aligned with new
  CLI/MCP surfaces.
- Add or update `canopytag/canopy.json` entries for important new files.
- Keep package hygiene in mind: local screenshots, profiles, analytics, output,
  active-work state, workspace scratch data, and tests are excluded from npm
  artifacts.
- Run `npm run build` and `npm test -- --run` for code changes.
- Run `npm pack --dry-run --json` when changing packaging or root files.
- Run `canopytag publish-check` before pushing. This repository is public, and
  private names reach it more often through authored metadata (comments,
  findings, receipts) than through code.
