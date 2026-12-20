# Guided reviews in a local workspace

A guide connects a decision and its limits to specific files and existing
owner tasks. The guide is optional. [Configure the workspace](cli-cheatsheet.md#review-a-workspace)
with trusted local roots and add a `review` entry to the launch configuration.
Keep the guide, evidence, credentials and launch settings out of published sources.

```json
{
  "name": "Library",
  "owners": [{"id": "docs", "root": "/absolute/path/to/library"}],
  "review": {
    "owner": "docs",
    "guide": "/absolute/path/to/private/guide.json",
    "evidenceRoot": "/absolute/path/to/private"
  }
}
```

For an example, save these lines in `review.md` inside the evidence root.

```md
Check with the owner before publishing.
## Export
Use a local archive first.
```

Start with this text-only guide. Replace the project and task IDs with an
existing owner record. A missing reference remains visible for repair.

```json
{
  "owner": "docs", "group": "Library", "name": "Archive",
  "summary": "Recover documents after an export.",
  "reference": "review.md",
  "hold": "Check publication", "holdEvidence": "Check with the owner before publishing.",
  "files": {
    "export": {"title": "Exporter", "detail": "Writes the archive.", "path": "src/export.ts", "marker": "function exportFiles"}
  },
  "steps": [{
    "name": "Restore", "title": "Recover an archive",
    "by": "Maintainer", "status": "Selected",
    "summary": "Restore a local copy first.", "limit": "Shared copies need separate approval.",
    "action": "Read evidence", "prompt": "Which files were recovered?",
    "note": "Compare checksums before replacing anything.",
    "section": "Export", "evidence": ["Use a local archive first."],
    "files": ["export"], "tasks": [{"scope":"PRJ-001","id":"RT-001","title":"Check recovery"}],
    "links": [], "linkTitle": "Shared references", "impact": "Check downstream readers."
  }]
}
```

## Recheck the decision

The example starts unverified. Read the full source and any later corrections.
After review, put the lowercase SHA-256 of the exact Markdown bytes in
`referenceSha256` at the top of the guide. Use the following command with
the actual filename to inspect a digest.

```sh
node -e "console.log(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(process.argv[1])).digest('hex'))" review.md
```

- Add known follow-ups to the guide's optional `updates` array. Each entry
  supplies a relative Markdown `reference` and its reviewed `sha256`.
  For a pinned launch, set `review.guideSha256` in the launch configuration
  to the reviewed guide's digest. Restart after changing launch settings.
- Refresh to check the files. An absent revision, changed document, missing
  follow-up, ambiguous section or missing quotation requires another check.
  A changed pinned guide disables the supplement. Owner tasks stay accessible.
  Inspect the change before replacing a digest. A hash cannot discover a
  correction in an unlisted document or establish permission to act.
- The source markers and relative imports check named JavaScript or TypeScript
  files. Use pairs of file keys in `links`. A reference indicates possible
  impact. Confirm behavior in the owning source and tests.

## Follow a link

In **All tasks**, paste an exact owner-relative path with the project filter
cleared, or select an owner task. The guide offers matching actions even for
files without annotations. The owner, project and full task ID must agree.
A file task uses its file path. Dependencies are marked **Impact only**.
Choose a review and open its task row for the original task details. Return
to **All tasks** to recover the filters. File captions stay local to their
repository. The workspace never writes back to the owner.

## Optional visuals

The owner can add a `chart` object to an action. Supply a descriptive
`label`, an optional `caption` and a nonempty `bars` array. Each bar has
a nonnegative numeric `value` for scale and an authored `label` for display.
Optional fields are `detail` and a six-digit hex `color` such as `#34765a`.
There are no default units or preset series. Text and units belong in labels.
Use `limit` to keep a boundary beside the decision.

For a reviewed image, add `previews` to the guide with a name, relative PNG
path and SHA-256 in `hash` for each image. Set `showPreviews` on the relevant
action. A chart and a preview can each be used independently. Do not include
private content in examples or publication artifacts.
