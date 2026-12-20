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
| [Name audit](cli-cheatsheet.md#audit-tracked-names) | Find ambiguous file and directory names, distinguish repeated names by path and spot words missing from the focus path index |
| [Catalogue search and browse](cli-cheatsheet.md#search-then-enrich), Explorer and Graph | Find annotated files, read full summaries grouped by feature and follow authored links across folders through Responsibilities |
| [Compare and context](cli-cheatsheet.md#compare-trust-between-files) | See authority, score coverage, annotation drift and lifecycle warnings. Only complete, reviewed peer groups use ratings to break ties |
| [Projects and TODOs](cli-cheatsheet.md#follow-multi-file-work) | Hand off intent, dependencies, resources, briefs and checks. Record evidence and link PRs through `Tracks:` and `Closes:` |
| [Status](cli-cheatsheet.md#give-a-status-update) | See what landed, what's running and what needs a human. Include exported PR data when available |
| [Coordination](cli-cheatsheet.md#coordinate-concurrent-edits) | Declare temporary claims, share findings across linked worktrees and preview metadata merges. Shared metadata readers reject duplicate JSON keys. Shared claims and Git's metadata merge driver are opt-in. [Hosted PR conflicts](cli-cheatsheet.md#when-a-pull-request-reports-metadata-conflicts) need a branch update |
| [Maintenance](cli-cheatsheet.md#check-purposeful-coverage) | Compare pending agent edits with the map in [Activity](reference.md#review-and-attribution), inspect local analytics, check metadata with `doctor` and measure coverage of explicitly chosen files and directories |
| [Publishing checks](cli-cheatsheet.md#check-before-publishing) | Check outgoing commits, merge resolutions, staged and unstaged edits, and new paths against a local list of private terms |

For visual checks, the standalone [Shots utility](../tools/shots/README.md)
can capture local pages, group screenshots in an offline gallery and
retire expired copies. Keep working images local. Link selected evidence
from the owning task once it has a durable home.

## Near-term product work

- **Make review manageable.** Activity now separates matching edits from
  changed records. Next, show which files triggered annotation drift and
  distinguish a change to the file itself from a change to a linked file.
- **Improve navigation with evidence.** Measure whether people and agents
  find the relevant implementation and test with fewer wrong turns. Compare
  browse and ranked search on the same tasks before changing ranking.
- **Keep handoffs verifiable.** Record the question and human answer on a
  decision TODO. Evaluate shared claims, the live inbox and metadata merging
  against real overlapping edits before adding more coordination features.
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

- **Multiple repositories.** A future workspace could select explicit repo
  roots and qualify each result by repo. Today each command operates on one
  selected repo. Each repo owns its annotations.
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
