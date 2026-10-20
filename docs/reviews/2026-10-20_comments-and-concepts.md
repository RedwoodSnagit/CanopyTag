# Comments and concept boundaries — public update review

Status: local source candidate awaiting owner audit and approval for a public
Git update. This record documents a bounded increment, not publication approval.

## Review boundaries

The implementation starts at local `b8db695`, which already contains query
lifecycle disclosure. The public remote base is recorded separately in the local
delivery receipt; review this increment independently of earlier local commits.
The preexisting `ddf974e` metadata finding is not authored by this increment.

## Changes to review

- New read-only `comments` CLI and `canopytag_comments` MCP tool share one
  builder and renderer. Existing file-card comments can be listed newest-first
  with bounded output and date, author, role, type, text, path and feature filters.
  Original IDs, text, attribution, confidence and chronology are preserved.
- Unknown or invalid legacy dates remain unknown. They appear after dated
  comments without a date filter, and are excluded by `--since`. Zoned timestamp
  comparisons use their actual instants; equal instants have deterministic ties.
- Text previews disclose truncation; JSON retains complete stored comment text.
  Omission counts are explicit. No analytics, source scan or metadata write is
  performed by this query.
- Vocabulary now separates repo ownership, proposed workspace selection,
  durable feature cards, cross-cutting tags and typed file relationships.
  “Family” is informal language. Native multi-repo workspace querying remains
  roadmap work. Existing schemas and feature assignments are unchanged.
- Agent guidance encourages narrow attributed findings/questions on encountered
  real files, with evidence and a proposed correction. A comment does not approve
  scores, annotation accuracy, feature selection or release.
- Public documentation now accurately names the existing searchable comment
  kinds and the already implemented project-dependency/query-lifecycle surfaces.

## Intentional limits

This increment adds no global comments UI, new comment/assessment schema,
comment-to-task links, resolution state, archive search, feature comment store,
workspace federation, source parser or scoring/ranking policy. Existing file
comment UI and explicit archive controls remain available. Ordinary catalogue
search keeps its current finding/bug/legacy-warning index; the comment query
can search all stored comment types directly.

## Verification

Focused reader/MCP tests cover chronology, unknowns, stable identity, combined
filters, bounds, complete JSON, no writes and shared output behavior. Review
also checks directory-card comments and ordinary UI notes whose type is absent.
The final local receipt records actual focused/full-suite results, build,
package dry-run, independent findings, exact commit and public push state.

Observed checks for this increment:

- Focused comments CLI/MCP suite: 27 passed.
- Full suite: 451 passed across 53 files using
  `npm test -- --run --maxWorkers 1 --testTimeout 15000 --hookTimeout 15000`.
  The first two-worker run alongside other checks passed 442 and hit nine
  existing subprocess-test timeouts; no assertion failures were reported.
  No global test configuration or existing test deadline was changed.
- `npm run build` passed. Its existing Vite native-config compatibility warning
  remains outside this increment.
- `npm pack --dry-run --json` passed; the comment reader is included while
  tests, local state and workspace scratch files stay excluded.
- Independent review corrected an exact-fraction timestamp boundary and checked
  legacy chronology, no writes, native note filtering and directory-card keys.

Public fixtures and examples are generic. Target-repository findings and local
machine paths remain in their owning private metadata and local delivery packet.

## Owner polish and publication

Review CLI wording and glossary boundaries, then decide whether to add a recent
comments UI using this query contract. That UI work and any public push remain
separate owner decisions. Local source checkpoints can be inspected as ordinary
Git diffs before approval.
