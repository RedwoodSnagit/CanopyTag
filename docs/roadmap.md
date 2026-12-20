# CanopyTag roadmap

CanopyTag helps contributors find the right starting point, see why it matters
and leave useful context for the next person. The test for a new feature is
whether it helps someone make a better decision in the repository.

## Current status

CanopyTag is a prerelease you can [run from source](../README.md#quick-start).
The [reference](reference.md) describes supported commands, MCP tools and data.
Run `canopytag status --glance` in this checkout for current project work.

| Available now | What it helps you do |
| --- | --- |
| [Focus](canopytag-vs-ripgrep.md) | Scan a page of ranked captions sized to the available text, or set a file count. Page through every supplied path, including files without cards. |
| [Name audit](cli-cheatsheet.md#audit-tracked-names) | Distinguish repeated names and [review organization](cli-cheatsheet.md#review-names-and-organization) using Git identity or explicitly selected local folders. Keep decisions with the owner |
| [Catalogue search and browse](cli-cheatsheet.md#search-then-enrich), Explorer and Graph | Find annotated files, read full summaries grouped by feature and follow authored links across folders through Responsibilities |
| [Compare and context](cli-cheatsheet.md#compare-trust-between-files) | See authority, annotation drift and lifecycle warnings. [Historical file ratings](file-ratings.md) are opt-in in the browser, CLI and MCP |
| [Assessment pilot](cli-cheatsheet.md#assess-a-file-or-task) | Follow a file or task to decisions, checks and limits. [Guided review](cli-cheatsheet.md#review-without-scoring) focuses on one claim, boundary, evidence gap or change in Explorer, Projects, CLI or MCP |
| [Projects and TODOs](cli-cheatsheet.md#follow-multi-file-work) | Hand off intent, dependencies, resources, briefs and checks. Record evidence and link PRs through `Tracks:` and `Closes:` |
| [Project numbers](cli-cheatsheet.md#number-projects-across-worktrees) | Reserve a separate sequence of project IDs in the issuing clone. Migrate provisional projects and retain old references. |
| [TODO numbers](cli-cheatsheet.md#number-todos-across-worktrees) | Issue short tickets like `T-32` from one local SQLite counter across linked worktrees. Keep the feature separate and follow previous IDs through migrations and archive restores. |
| [Decision context](cli-cheatsheet.md#trace-a-decision) | Read a short page of reasons behind an exact task, file or PR. Distinguish direct evidence, explicit links, mentions and related tags. |
| [Status](cli-cheatsheet.md#give-a-status-update) | See what landed, what's running and what needs a human. Include exported PR data when available |
| [Coordination](cli-cheatsheet.md#coordinate-concurrent-edits) | Declare temporary claims, share findings across linked worktrees and preview metadata merges. Shared metadata readers reject duplicate JSON keys. Shared claims and Git's metadata merge driver are opt-in. [Hosted PR conflicts](cli-cheatsheet.md#when-a-pull-request-reports-metadata-conflicts) need a branch update |
| [Integration](cli-cheatsheet.md#inspect-branch-integration) | Inspect one repository's local branches, registered worktrees and visible claims. Preview a pair of commits and check uncommitted overlap separately. |
| [Maintenance](cli-cheatsheet.md#check-purposeful-coverage) | Compare pending agent edits with the map in [Activity](reference.md#review-and-attribution), inspect local analytics, check metadata with `doctor` and measure coverage of explicitly chosen files and directories |
| [Publishing checks](cli-cheatsheet.md#check-before-publishing) | Check outgoing commits, merge resolutions, staged and unstaged edits, and new paths against a local list of private terms |

For visual checks, the standalone [Shots utility](../tools/shots/README.md)
can capture local pages, group screenshots in an offline gallery and
retire expired copies. Keep working images local. Link selected evidence
from the owning task once it has a durable home.

## Canopy Suite thesis

Can we use what a project has learned without reading its entire history
before the first useful decision? The bet is that the way we organize
knowledge changes which options people and agents can see. A useful file
map should let a reader borrow an idea, see where it worked and recognize
when to try something different.

Suppose a team chose [short search captions](canopytag-vs-ripgrep.md#how-to-read-a-page)
so a reader could compare more candidates at once. A larger display might
justify more detail. An agent with a fixed text budget still benefits from
brevity. A reader who knows both constraints might propose keeping the
first pass short and expanding individual results on demand. That option
is harder to see if all we save is “keep captions short.”

**CanopyTag's part.** Start at a file. Follow its links to the relevant
work and check what the evidence actually establishes. Today a completed
TODO can appear under **Landed** after local validation. Check the target
revision before claiming a change shipped, and check the consumer before
claiming it is in use.

**Proposed test.** Use [decision receipts](cli-cheatsheet.md#record-a-human-decision)
to save the question and the person's answer once. Give a returning reader a changed constraint and
only the file as a starting point. Can they find the answer, explain which
part still applies and choose the next action with less reading? Count the
time spent maintaining the links too.

## Near-term product work

- **Evaluate lightweight curation.** Compare a correction linked from the
  affected passage with one recorded only in the catalogue. Check whether
  readers find the exception, continue unaffected work and notice a broken
  link. Count reading and upkeep time. Preserve historical ratings.
- **Make review manageable.** Assessments identify changes to the file
  and close links separately. Test whether those changes affect decisions.
- **Improve navigation with evidence.** Measure whether people and agents
  find the relevant implementation and test with fewer wrong turns. Compare
  browse and ranked search on the same tasks before changing ranking.
- **Keep handoffs verifiable.** Test whether readers can use a recorded
  answer to recognize a change in scope. Try the integration
  report during parallel edits. Check whether a coordinator can identify
  unfinished work, route a conflict to its owner and recheck the next change
  after the target moves. Keep live reservations and discussion with the coordinator.
- **Finish the [lifecycle workflow](design/document-lifecycle-marks.md).**
  Warnings are readable today. Filters, reviewed promotion, editing and any
  manual stale override need separate design and validation.

## Before a public package release

- Repeat the [demo](../README.md#try-the-demo) on a clean checkout. Verify
  `npm link`, initialization, the UI, MCP setup and comparison in a disposable
  target repo. Keep the source install usable without a global link.
- Run [the release checks](../README.md#development) on `develop` before
  advancing `main`. Inspect the package listing and the
  [sharing boundary](repo-local-data.md). Check that setup and demo
  commands leave the checkout clean.
- Keep the authored `production_candidate` scope useful. A complete set of
  cards says which entry points have context. Validate behavior separately.
- Decide whether to distribute through npm. The package remains private.
  Add a screenshot from the public demo when the UI settles.

## Navigation experiments

The [dashboard preview and screen catalogue](dashboard.md) tracks the
original repository tools and an optional overview. Test whether a reader
can move from a priority or question to the owning assessment and return
without losing their place. Classic remains the default.

The original 23-query benchmark has already informed development. Its
94-card catalogue covered 51 of 54 judged paths and measured 45.2% nDCG@10,
48.3% MRR@10 and 47.7% recall@10. Treat these as historical results for
that catalogue. They do not establish performance in another repository.

1. Build a development set. Have an independent evaluator retain a separate
   unseen set, record its hash, category counts and evaluated commit, then
   rotate the set after evaluation. Keep private examples out of public tests.
2. Test reviewed vocabulary aliases and multi-concept queries. Show which
   terms expanded and measure when returning fewer results helps.
3. Compare against plain source search on file reads, time and correctness.
   Measure lexical changes separately before trying relationship reranking
   or embeddings. Keep the evidence for each recommendation visible.

## Longer-term ideas

- **Multiple repositories.** [Projects → Workspace](cli-cheatsheet.md#review-a-workspace)
  reads local file and project TODOs across explicitly selected roots. Test
  safe navigation into a version-checked editor before adding cross-repo
  actions. Each repo owns its tasks, annotations and decisions.
- **Generated evidence.** The [Cartographer proposal](design/canopy-cartographer-integration.md)
  explores optional structural maps and search providers. Keep their output
  separate from authored relationships and require review before changing
  feature membership or coverage.
- **External tools.** Use the [project-pattern comparison](design/project-pattern-comparison.md)
  before adding a task system, catalogue or canvas integration. A proposal
  needs a repeatable workflow, documented API and privacy boundaries, an
  export and restore path, attribution, review and undo.
- **Focused views.** Explore saved table filters, shared graph layouts and
  views of production files, task evidence or relationships when a repeated
  use case justifies them. Keep scheduling and agent dispatch outside the map.
