---
name: canopytag-review
description: Check a CanopyTag file or task for scope, evidence gaps or changed assumptions. Give a short sourced action without scoring.
---

Check the proposed action against the existing work. Use summaries and links to find the governing passage. Search for later corrections, superseded guidance and exceptions, including outside the linked files. Check whether a change affects that passage.

Use `canopytag focus "question"`, `rg` and source documents as needed. A missing card or a short preview can leave out decisive evidence.

When evidence is scattered, use `canopytag assess path --review clarity`. Choose **clarity** for scope, **validity** for a claim, **completeness** for missing verdicts or **stability** for changes. For a task add `--todo ID`, or use `--project ID --todo ID` instead of the path. MCP uses `canopytag_assess` with `review`.

Omit `--review` for the broader assessment. A recorded check may lack a verdict. Local validation cannot prove release or use. Keep review read-only. Summarize the action, any material limit and the source. Flag unresolved conflicts.
