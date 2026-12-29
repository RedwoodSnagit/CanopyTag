# Repo-Local Data And Public Repo Hygiene

**Status:** active guidance

CanopyTag is local-first. It reads and writes metadata in the target repository;
it does not upload repo contents to a CanopyTag service.

## Source distribution

The [source map](../canopytag/canopy.json) links real CanopyTag files.
Keep its contents limited to public documentation, tags and feature links.
Use the [forest demo](../demo/README.md) for fictional work records. Opening
a repository for editing can update its tracked map. Use a separate local
copy for planning, comments, activity and experiments.

Before a first push, run `node scripts/check-maps.mjs origin/main` and the
[sharing checks](cli-cheatsheet.md#check-before-publishing). The map check
compares the two metadata directories in every outgoing commit with their
reviewed Git tree IDs. It also checks for changes in the index and on disk.
A later cleanup cannot remove a record from an earlier commit.

For an intentional map change, review all content and paths, including
nested snapshots and authors. Stage only the reviewed files. Use
`git write-tree` and then `git rev-parse <tree>:canopytag <tree>:demo/canopytag`
to obtain the two IDs. Update the matching reference in
`scripts/check-maps.mjs` only after review. Keep a map change and its
reviewed references together in a single candidate commit. A CI check
runs after upload, so do the local review first.

## Target Repo Metadata

These files live inside the target repo's visible `canopytag/` directory and are
intended to be reviewable project knowledge:

- `canopytag/canopy.json` - file summaries, authority, scores, relationships,
  TODOs, comments, feature groups, and related structured context.
- `canopytag/agent_manifest.json` - agent-authored activity and review records.
- `canopytag/settings.json` - repo-local CanopyTag settings.
- `canopytag/tags.json` - optional tag vocabulary.
- `canopytag/canopy_archive.json` - optional completed TODO/archive data.
- `canopytag/generated/scope-membership.json` - optional provider-generated
  membership proposals. This is evidence, not authored truth: it must retain
  provider, fingerprint, generation time, and freshness deadline, and it never
  changes `scope_sets` coverage until a separate reviewed promotion edits
  `canopy.json`.

Treat these like documentation. If the repo is public, review them before
committing or publishing. Authored text is where private names usually slip
in: a comment or finding that cites a path in another repository. Run
[the publishing checks](./cli-cheatsheet.md#check-before-publishing)
before a push. Keep a private repo's names, paths, work logs and screenshots
in that repo. When reporting a problem here, use a small example that a
contributor can reproduce from the public checkout or the bundled demo.

Generated artifacts deserve a separate sharing decision. Small reproducible
JSON evidence can be committed when collaborators benefit from the same view;
large indexes, caches, and machine-local provider output should be ignored and
regenerated. The presence of a generated artifact never makes its proposals
canonical.

`repo_root` in `canopy.json` is portable metadata only. New repos should keep it
blank. Runtime tools should use `--repo`, `REPO_ROOT`, the current working
directory, or the active web UI repo selection to find the target repo.

## Reviewing Older Activity

In **Table → Activity**, [filter by map check](reference.md#review-and-attribution)
to separate matching records from later changes. This comparison is computed
when the table loads. Refresh it after other contributors make edits.
Review decisions remain explicit. Conflicting or missing snapshots prevent
undo, and a duplicate Activity ID blocks review until resolved.

A comment can be reverted only if its ID identifies one unchanged comment
on the original file and no live or archived TODO links to it.

Web and agent mutations take the same per-repo lock and load current metadata
inside it. The lock coordinates writers using CanopyTag in the same checkout.

The archive retains the original TODO ID and file or project owner. Reopening
restores the item with status `open` and keeps its creation record, evidence,
and source comment. New IDs are allocated independently in each branch.
Legacy numeric IDs and their high-water marks remain readable and keep their
existing references.

Rejecting an annotation, project update, or TODO update restores its recorded fields only
while those fields still match the activity's applied snapshot. If a later edit
changed one of them, rejection reports a conflict and leaves metadata and review state
unchanged. Unrelated fields do not block the rejection. Tag-rename rejection
checks every affected card before restoring any tags.

Staged review uses the values recorded when the proposal was created. Legacy
proposals can be reviewed against a fresh preview. Applying or dismissing a
proposal records the reviewer's decision. Freshness suggestions remain review
notes.

When source files move, reconcile live card keys, relationships, pending review
subjects and tag-undo paths together. Preserve original authors, timestamps,
claims and TODO text, and record the old-to-current mapping in a reviewable
migration receipt. Moving metadata does not review its accuracy or establish
that a historical finding still applies. File-card relocation has no automatic
activity-feed undo; retain the original keyed metadata in version control.

## Local-Only Files

These files are local operating state and should not be committed:

- `canopytag/profile.local.json` - local human identity for UI attribution.
- `canopytag/private-terms.local.txt` - private names that must not reach a
  public repository, read by `canopytag publish-check`. `init` and the check
  itself keep it ignored; a tracked list is refused.
- `canopytag/.analytics.json` - local agent read/edit/search heat.
- `canopytag/.active_work.json` - local, expiring advisory work claims for
  concurrent agents or humans. Claims may link to shared TODO IDs, but the claim
  state itself is not durable project status. The default file is shared by
  processes in one checkout. Setting `git config --local canopytag.sharedWork true`
  selects one store under the Git common directory for linked worktrees.
  Released and expired history is pruned after seven days and capped at 500 records.
- `canopytag-comment-inbox/` in the Git common directory holds immutable live
  submissions. A promoted comment carries its submission ID, source commit,
  and exact source fingerprint into the selected worktree's reviewed map.
- `.mcp.json` - MCP launch config; the generated file contains absolute local
  paths to this CanopyTag checkout and the target repo.
- `.claude/settings.json` when installed by `canopytag hook install` - may
  contain an absolute local path to `hooks/canopytag-analytics.mjs`.

Set `CANOPYTAG_COORDINATION_DIR` to an absolute writable directory outside
tracked source to put shared claims and the live inbox there. CanopyTag
namespaces the state by the Git common directory. Every participating session
needs the same setting, including the environment of a local MCP server.

`canopytag init` keeps `profile.local.json` ignored. The first active-work claim
keeps `.active_work.json` and its crash/temp siblings ignored. Analytics writes
and `canopytag hook install` keep `.analytics.json*` ignored. Query tracking is
best-effort: an ignore or write failure does not break retrieval. MCP config and
Claude settings are written where the host tools expect them; add project-local
ignore rules if your repo would otherwise track those files, or review them
before sharing.

## Encoding

CanopyTag writes JSON as UTF-8 without a byte order mark (BOM). Readers tolerate
a leading UTF-8 BOM because some Windows editors and cleanup tools add it
silently. If another tool fails on a CanopyTag JSON file, save it as UTF-8
without BOM.

## Agent Rule Of Thumb

Start with `AGENTS.md`, `README.md`, and this document for the top-down contract.
Use `canopytag stats`, `context`, `compare`, and `query` to route through
repo-local metadata, then verify against source code and canonical docs.
