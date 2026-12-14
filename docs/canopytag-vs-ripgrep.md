---
title: "Finding the right file with CanopyTag and grep"
summary: How to choose a search, narrow filename matches and recognize when to go back to source.
authority_level: guideline
status: active
---

# Finding the right file with CanopyTag and grep

| What do you already know? | Start here | When to widen |
| --- | --- | --- |
| A distinctive declaration or literal | `rg -n -F 'function buildQuery' src` | If the name moved, try a concept or a shorter term. |
| A question with no reliable keyword | `canopytag focus "Which test checks the query command?"` | If the matches are weak, look in source. The catalogue can have gaps. |
| A term that appears in many files | Pipe filenames into `focus --stdin` | Page forward if the first few hits lack evidence. |
| A specific file | `canopytag context src/cli/query.ts` | Check the caller or test that would change your conclusion. |
| Every consumer of a change | Keep the complete search results | Look for indirect use and aliases. A short reading list cannot certify coverage. |

## Try it on CanopyTag

From the checkout root, ask which test verifies the query command.

```sh
rg -l -F buildQuery src | node bin/canopytag.mjs focus "Which test checks the query command?" --stdin
```

The implementation, query tests and MCP integration all refer to `buildQuery`.
Check [the CLI tests](../src/cli/__tests__/query.test.ts) for filtering and
traversal. For a question about how the MCP tool exposes those options,
start with [the tool registration](../src/mcp/tools/reads.ts). The same
set of matches can support different decisions.

When working from another repository, use the linked `canopytag` command or
an absolute path to this checkout's `bin/canopytag.mjs`. Run grep from the
target root. Both of these commands send **names only**.

```sh
git grep -l -F buildQuery -- src | canopytag focus "Which test checks the query command?" --stdin
rg -l -0 -F buildQuery src | canopytag focus "Which test checks the query command?" --stdin --null --json
```

## How to read a page

- **Scope.** With `--stdin`, the supplied files are the entire candidate set.
  The count covers distinct normalized paths. An empty list cannot trigger a
  broader search. Check the upstream command if it produced nothing.
- **Evidence.** CanopyTag matches the question against path words, including
  camel case and underscores, and available authored fields. Each caption
  pairs the path with up to 160 characters of summary or title. Use `--json`
  for matching terms and fields. An unannotated
  filename can be an excellent lead. The strongest independent path match
  gets a place in the first three if richer cards would push it lower.
- **Uncertainty.** `no card` means no exact file annotation. `source hit only`
  means the filename came from the supplied list and the question found no
  matching path or card terms. These files follow the ranked matches in path
  order. If no terms match anywhere, the entire list stays in path order.
- **Trust.** Status, review drift and lifecycle warnings help you check a
  lead. They do not prove deployment or choose a winner. A successor in a
  warning is a reference and does not extend the candidate list.
- **Continuation.** Repeat the same input and question with the suggested
  `--offset`. The default page holds about 2,400 characters of captions.
  Shorter cards fit more rows. A warning stays with its file even if the
  first row alone exceeds the budget. Headers and JSON fields are extra.
  Pass `--limit 50` to scan fifty candidates together. Explicit counts from
  1 to 100 replace the automatic budget. Each page has at most 100 rows. In JSON,
  `nextOffset` is null at the end. The ordering is computed before paging.
  Start over if the input or catalogue changes.

Without `--stdin`, focus searches the catalogue alone. Use
`query --search` for structured filters and relationship traversal. Focus
keeps historical matches visible with their status so you can inspect them.

## Input and privacy

Use UTF-8 filenames separated by newlines or `--null` for NUL separators.
Paths are relative to the selected repository. Use forward slashes or Windows
separators. Absolute paths, parent traversal, colons and control characters
are rejected. Inputs above 10,000 paths or 2 MiB fail explicitly. Narrow the
source search before retrying. Do not pipe matching lines or source excerpts.

The command reads catalogue metadata and can check Git review dates. It
does not launch grep, open the supplied files or infer whether they exist.
Local query analytics count only displayed cards. They omit the question,
unannotated paths and unseen candidates. MCP's `canopytag_focus` uses the
same ordering and accepts a `paths` array in place of stdin.
