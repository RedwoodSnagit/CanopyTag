# CanopyTag Roadmap

This is the public roadmap and idea backlog. It keeps the useful parts of the
old internal TODO log without preserving every historical session note.

## Current Status

CanopyTag is prerelease but usable from source.

Working now:

- Web UI with Explorer, Table, Projects, Graph, Analytics, and Activity views
- Visible per-repo `canopytag/` metadata folder
- CLI: `init`, `stats`, `ls`, `query`, `context`, `compare`, `projects`, `todos`,
  `comments`, `merge`, `health`, `doctor`, `work`, `analytics`, `coverage`, `mcp`, `hook`,
  `publish-check`, and `status`
- CLI creation of projects and file or project TODOs (`projects add`,
  `todos add`), with the same lock, attribution and Activity entries as the
  MCP tools, so agents without the MCP server can plan work
- `publish-check`: scans each unpushed commit, its message and uncommitted
  changes for terms from a local, Git-ignored list before a push
- Project TODO execution packets are writable through `todos update` and
  `canopytag_update_todo`: owner and reviewer lanes, why-now, acceptance,
  dependencies, milestone, owned and excluded paths, resources and residual
  risks, validated against the project before the write
- Optional `brief` and `checks` on projects, features, directories, and TODOs:
  a brief of about 100 words (a guide that warns, never a limit) routes to the
  documents that hold the detail; checks say how work is verified (objective:
  command and pass condition; subjective: principles, audit structure, judging
  role), and validation receipts name the check they are evidence for. Written through
  `todos update`, `projects update`, their MCP tools, and the web API; shown in
  `context`, `projects`, and `todos`; validated by `doctor`
- Pull request links: a `Tracks: <TODO-id> · <PRJ-id>` line in PR bodies and
  commits, `todos update --pr` receipts, and linked PRs in `todos --id`
- Closing by command: `todo done <id> --receipt <pr|summary>` marks a TODO
  done with a receipt, and `todos from-pr` applies a pull request's `Closes:`
  lines (finishes: done on merge) and `Tracks:` lines (works on: an
  `implements` receipt, status untouched) from its text, so any Git host
  works. File and project TODOs follow one rule; a done TODO is reported, not
  written to
- `status`: a read-only per-project rollup (CLI and `canopytag_status`) that
  leads with a hand-written state line (`projects update --state --health`)
  and generates landed, in flight, needs a human and next ready lists from
  TODOs, receipts, local claims and an optional `gh pr list` export; the
  `decision`, `idea` and `held` tags keep non-ready work out of next
- `status --glance`: one screen across projects (needs you, running, landed,
  projects, and a record-health line, with `--audit` for each gap) that joins
  pull request text, `work claim` claims and an optional JSONL claim log
- Read-only recent-comments lookup in CLI/MCP with date, author, role, type,
  text, file, and feature filters. It preserves existing comment identity and
  attribution and adds no resolution state; comments remain attributed findings,
  questions, or observations rather than approval or scoring.
- Local bounded catalogue search across authored CanopyTag metadata, with field
  boosts, prefix matching, conservative typo tolerance, composable filters, and
  visible match evidence in CLI/MCP query results
- MCP read/write tools for agent integration
- File and project TODO updates via `canopytag todos update` and
  `canopytag_update_todo`, located by TODO ID when it is unique, with attribution, a current-status check, and
  guarded Activity rejection. Dismissed TODOs are excluded from active lists and can be reopened or archived.
- Exact TODO lookup, durable TODO IDs, archive browsing and reopening, and
  source-comment links for follow-up TODOs
- Project task creation, status edits, and completion receipts in the UI.
  CLI and MCP updates can append receipts with agent attribution.
- Activity preview, guarded application, and dismissal for staged suggestions
- Shared local locking for web and agent metadata mutations
- Backward-compatible project execution packets: existing project TODOs may add
  typed dependencies/resources, real milestones, owned/excluded paths,
  acceptance criteria, attribution, and retained action receipts
- Deterministic ready/blocked/claimed task projection across CLI, MCP, HTTP, and
  the Projects tab; active claims remain local and expiring, and linked or
  unannotated files retain backlinks
- Bounded Project graph mode with milestone swimlanes, directed task ordering,
  selected-task resources/evidence, browser-local saved card positions, and an
  explicit no-provider structural-overlay state
- Evidence-led RT-017 comparison of agent-native, PM, catalogue, and canvas
  patterns: the native packet remains authoritative; external adapters require
  separate export, privacy, API, backup, attribution, review, and undo evidence
- Named authored scope sets with file/directory-aware CLI/MCP coverage,
  non-counting provenance-bearing generated proposals, neutral whole-repository
  inventory, and deterministic scope-member doctor checks
- Agent activity/review feed in `agent_manifest.json`
- Read-only `doctor` checks for objective maintenance hazards, with bounded
  text/JSON output and optional strict exit behavior
- Read-only lifecycle marks with due/expired derivation and warnings in
  `context`, `compare`, and `health`; bounded CLI/MCP query disclosure labels
  superseded files and retains successor routing without changing selection
  or ranking
- Local human profile in ignored `profile.local.json`
- Claude Code analytics hook for read/edit/search heat, with automatic wildcard
  ignore protection and fail-open query tracking
- Local, expiring advisory work claims with file/directory overlap checks, file
  and project TODO links (a linked project TODO reads as claimed), CLI/MCP
  check-in, renewal, and release
- `forest_repo_demo` bundled demo repo
- CanopyTag dogfooding metadata in this repo's `canopytag/canopy.json`

## Before A Public Release

- Decide whether `package.json` should remain `"private": true` or prepare npm
  publishing metadata.
- Add a small screenshot or GIF to the README once the preferred visual is
  settled.
- Keep package dry-runs clean: no local screenshots, profiles, analytics,
  active-work state, workspaces, or test outputs.
- Keep public-repo hygiene clear: shared `canopytag/` metadata should be
  reviewable, while `.mcp.json`, `.claude/settings.json`, profiles, analytics,
  active-work state, and local paths stay uncommitted or explicitly reviewed.
- Validate setup on a clean machine: clone, `npm install`, `npm link`,
  `npm run dev`, `canopytag init`, `canopytag mcp`, and `canopytag compare`.
- Keep `AGENTS.md`, README, and CLI cheatsheet aligned with current commands.
- Keep repo-local metadata discoverable for agents: visible `canopytag/`, clear
  `AGENTS.md` guidance, and one-command MCP setup.

## Near-Term Product Work

- Dogfood authored production scopes in larger downstream repositories only
  when that work is already in scope; CanopyTag's self-hosted
  `production_candidate` manifest is the reference contract.
- Treat the completed [project-pattern comparison](./design/project-pattern-comparison.md)
  as a gate: do not add a task-system, PM, catalogue, or canvas adapter until a
  separate packet proves its one-way mapping, export/restore path, privacy/API
  boundary, attribution, review, and undo behavior.
- Dogfood active-work claims in real concurrent sessions. Keep them separate
  from heat and persistent TODO state; add Beads/task-system adapters only if a
  repeated durable coordination workflow justifies them.
- Pilot the opt-in shared claims store, live comment inbox, record-aware
  merge preview, and the opt-in metadata merge driver (`setup merge-driver`;
  `last_modified_at` is no longer written) across linked worktrees. Per-entry
  Activity files are a later step if the driver is not enough. Improve review and promotion from
  actual merge cases. Evaluate an explicit exchange format for disconnected
  clones after the local pilot.
- Add a persisted manual `Stale` override/editor if the freshness workflow needs
  a human-confirmed stale state beyond `Review Drift`.
- Complete the staged [document lifecycle marks](./design/document-lifecycle-marks.md)
  workflow with filters, reviewed writes/promotion, and UI support. The first
  read-only warning slice and bounded query disclosure are implemented;
  `retrieval_treatment` remains descriptive metadata rather than an enforced
  retrieval policy.
- Replace the one-graph-fits-all assumption with bounded views: project
  dependency flow, production surface, task resources/evidence, focused
  structural overlay, and accountability. Learn from card/group/canvas tools,
  dependency-aware agent trackers, human PM systems, and software catalogues
  without making any one of them an automatic dependency.
- Improve Activity review ergonomics for high-speed human review of agent writes.
- Add saved table filters if real workflows repeat often enough.
- Keep score/authority education clear in the UI so authority is understood as
  conflict precedence, not just a documentation label.
- Consider explicit `gotchas` or surprise annotations only if comments and tags
  do not cover expectation mismatches well enough.

## Agent Navigation Ideas

Current measured priority order:

1. Treat the existing 23-query benchmark as consumed. Build a development set,
   then have an independent evaluator freeze and retain a separate holdout
   outside the public repo and outside the ranking implementer's tuning context.
   Record its hash, evaluator, category/count manifest, and evaluated commit;
   publish or rotate the holdout after its one-shot use.
2. Make reviewed tag aliases and canonical vocabulary participate in query
   normalization, while preserving the raw query and explaining expansions.
3. Improve multi-concept scoring and add explicit abstention or denial-evidence
   behavior instead of always filling the result limit.
4. Test bounded relationship-assisted reranking only after lexical changes have
   an ablation result; keep hops, closeness, relation types, and provenance
   visible.
5. Participate in a shared, provider-neutral interop envelope owned by the
   future router/Cartographer boundary. CanopyTag should emit authored semantic
   evidence; it should not quietly become the orchestrator for generated,
   exact-symbol, or optional semantic providers.

The calibrated 94-card catalogue reached 45.2% nDCG@10, 48.3% MRR@10, and
47.7% recall@10 on the consumed benchmark. It represented 51 of 54 judged
paths, so ranking and result composition now matter more than indiscriminate
card growth. An 8-9/10 claim requires a blind task benchmark showing lower
discovery cost and fewer wrong-file reads without a correctness regression.

- Derive recommended reading order from relation types before adding a new field.
  A likely sequence is canon/spec docs, blueprints, implementation, tests, then
  changelogs or update notes.
- Consider explicit `reading_order` only if relation-derived order is not enough.
- Explore target scores separately from current quality scores if score inflation
  or aspiration-vs-reality confusion persists.
- Use `canopytag compare` as the basic trust arbiter before inventing a heavier
  scoring system.
- Benchmark and tune the implemented catalogue ranking against real navigation
  tasks. Consider embeddings or semantic expansion only if measured misses
  remain after authored terminology and field weighting are improved.
- Build successor development queries for terminology absent from older
  annotations, and let an independent evaluator retain a hidden holdout. Test
  ephemeral query nodes and generated candidate edges without mutating authored
  relationships.
- If embeddings earn their place, build them from small CanopyTag cards, open
  work/review items, and opted-in document sections; keep the local index and
  inferred clusters replaceable, fingerprinted, and non-authoritative. See the
  [Cartographer integration design](./design/canopy-cartographer-integration.md).

## Analytics And Benchmarking

- Keep query/context/compare telemetry lightweight and private.
- Evaluate active-work usefulness by avoided overlap, abandoned-claim rate, and
  claim/release friction. Do not inflate attention heat merely because a path
  was claimed.
- Improve analytics only where it changes human or agent decisions.
- Build a repeatable benchmark that compares agent navigation with and without
  CanopyTag metadata: files read, wrong turns, time-to-answer, and correctness.
- Use the demo repo for deterministic smoke and regression tests, not for an
  8-9/10 quality claim. Evaluate public/general-tool tasks separately from
  private project tasks so neither corpus leaks into the other's tuning loop.

## Multi-Repo And Ecosystem

- Design workspace-level config that selects an explicit set of target repo
  roots, then let CLI/MCP queries span those roots with repo-qualified results.
- Current commands select one repo at a time. “Family” is human shorthand for
  related repos, not a native CanopyTag entity or metadata hierarchy.
- Keep each repo's own `canopytag/` as source of truth; avoid a central metadata
  store unless a real workflow forces it.

## Structural Data And Cartography

CanopyTag answers "what does this mean?" Structural tools answer "what depends
on what?" They should stay complementary.

See [CanopyCartographer integration](./design/canopy-cartographer-integration.md)
for the proposed Canopy Suite split: CanopyTag remains the crafted semantic
truth layer, while CanopyCartographer becomes the generated map layer that emits
sidecar artifacts, adapter output, semantic recall, rankings, and suggestions.

Possible paths:

- Keep CanopyTag knowledge-only and accept structural data from optional tools.
- Add import/test/dependency ingestion as an optional plugin or command.
- Keep richer cartography outside the core until usage proves it belongs inside.
- Read generated cartography sidecars from a standalone CanopyCartographer
  rather than merging generated structure directly into `canopy.json`.

The key principle: CanopyTag should accept useful dependency information without
becoming a language-specific parser.

## Design Principles To Preserve

- Agent-readable output is a first-class feature.
- Compact summaries should supplement source reading, not replace it.
- Authority is declared hierarchy; scores validate quality.
- A well-connected relationship graph complements catalogue search; neither
  should impersonate source-level structural truth.
- CanopyTag owns canonical feature IDs, descriptions, canonical files, and
  reviewed membership. Generated structural providers may propose aliases or
  membership, but cannot silently redefine the authored taxonomy.
- External metadata should not modify source files.
- Active-work claims expose ephemeral editing intent; they do not schedule
  agents, enforce file locks, or own a durable dependency graph.
- Annotation work should compound: each good entry makes future sessions faster.
- CanopyTag should complement existing docs such as `ARCHITECTURE.md`,
  CODEOWNERS, and ADRs rather than replacing them.
