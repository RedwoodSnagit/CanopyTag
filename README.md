# CanopyTag

<p align="center">
  <img src="./src/frontend/assets/logo.png" alt="CanopyTag logo" width="80" />
</p>

**A local search and focus tool for people and coding agents.**

Which document sets the rules? Which file implements them? What did the last
person to work here discover? CanopyTag keeps those answers alongside your
code in `canopytag/canopy.json`. Browse the map in a web UI, query it from the
terminal, or give an agent access through MCP.

The map starts with what you choose to record. A short summary, a link to a
test, and a note about which spec governs a change can be enough to help the
next contributor pick up where you left off.

**Prerelease · Install from source.** CanopyTag edits one selected repository
at a time. [Projects → Workspace](docs/cli-cheatsheet.md#review-a-workspace)
can also show tasks from explicitly selected local repositories together.
Try the included demo before adding anything to your own repo.

[CLI cheatsheet](docs/cli-cheatsheet.md) · [Reference](docs/reference.md) ·
[Data and privacy](docs/repo-local-data.md) · [Roadmap](docs/roadmap.md)

## Quick start

Use Node.js 20.19+ on the 20.x line, 22.12+ on the 22.x line, or 24+.

```bash
git clone https://github.com/RedwoodSnagit/CanopyTag.git
cd CanopyTag
npm ci
```

## Find a starting point

Have a question but no symbol? Scan short captions from the shared map.
Already have a long file list? Ask the same question within those paths.
Try both from this checkout.

```sh
node bin/canopytag.mjs focus "Which test checks the query command?"
rg -l -F buildQuery src | node bin/canopytag.mjs focus "Which test checks the query command?" --stdin
```

Look for [the query tests](src/cli/__tests__/query.test.ts). The second
command ranks only the filenames from ripgrep. Files without cards remain
eligible. The page fits roughly 2,400 characters of captions. Use `--limit 50`
for a wider scan or repeat the pipeline with the suggested `--offset`.
If you already know the declaration, go straight to
`rg -n 'function buildQuery' src`.

If the filename itself is ambiguous, try
`node bin/canopytag.mjs names --explain src/backend/lib/agent-manifest.ts`.
It shows which path components distinguish matching names and how the name
splits into search terms. [Audit tracked names](docs/cli-cheatsheet.md#audit-tracked-names).
Use [names --review](docs/cli-cheatsheet.md#review-names-and-organization)
to compare indexed copies or inspect selected local folders for misleading
labels, overlapping checkout locations and possible splits.

[Choosing between grep, focus and context](docs/canopytag-vs-ripgrep.md)

## Try the demo

Imagine you're changing how the [forest demo](demo/) imports species
observations. A search turns up a promising API guide. Is that what the
program implements today?

```bash
node bin/canopytag.mjs query --repo demo --search species --limit 3
node bin/canopytag.mjs assess --repo demo docs/api-guide.md
node bin/canopytag.mjs compare --repo demo docs/architecture.md docs/api-guide.md
node bin/canopytag.mjs context --repo demo src/main.py
```

The [API guide](demo/docs/api-guide.md) ranks first for `species`, but its
card says **Draft**. The [architecture note](demo/docs/architecture.md) is
the **Standard**. Start there, then check [the CLI](demo/src/main.py) to see
what it actually reads. Search rank tells you what matches. Authority tells
you which source takes precedence when two applicable documents disagree.

For a code question, [trace the sample's 30/25 score](demo/README.md)
to its stopping rule and regression test. Then try the same approach on
CanopyTag itself.

```bash
node bin/canopytag.mjs query --search "How are search candidates ranked?" --limit 3
node bin/canopytag.mjs context src/shared/catalogue-search.ts
```

Check the [ranking code](src/shared/catalogue-search.ts) against its
[tests](src/shared/catalogue-search.test.ts). Look for a test that could
disprove your reading. Follow the caller for filtering or output, and
search beyond the linked files for changes that could affect your answer.

To explore visually, run `npm run dev` from the CanopyTag checkout.
Open [localhost:5180](http://localhost:5180) and choose **Try the Demo**,
then **Explore the demo**.
In **Explorer**, open **docs → api-guide.md**. The new **Assessment** pilot
shows a fictional reviewer's choice about the current CLI. Open **Decisions**
for the original words, then **Checks and evidence**. The sample worked
without confidence values. Should the future API require them? That question
remains open. Choose `docs/architecture.md` in **Compare with** to check
the scope of each source. Try **Guided review → Find missing evidence** for
one question at a time. [File ratings](docs/file-ratings.md) are hidden by
default. **Settings →
Show legacy ratings** restores the controls in Explorer and the Scores tab
in Table for this browser. Agents can use [the same checks](docs/cli-cheatsheet.md#review-without-scoring)
or the optional [CanopyTag review skill](skills/canopytag-review/SKILL.md).
**Graph** shows the relationships contributors recorded.
In [**Table → Activity**](docs/reference.md#review-and-attribution), see who
made each edit and whether it still matches the map before recording a decision.

The backend API listens on `127.0.0.1:3100` by default and has no
authentication. Keep it on loopback. `canopytag serve` starts only the API.

## Use it on your repo

From this checkout, replace the path with your repository root.

```bash
node bin/canopytag.mjs init --repo /path/to/your/repo
node bin/canopytag.mjs stats --repo /path/to/your/repo
```

1. Choose **Connect to Repo** on the welcome screen or **Switch Repo** in
   the app. Select a file that people often ask about.
2. Write a summary of the decision it controls. Link the doc or test that
   explains the behavior. Add a tag if the same concern spans folders.
3. Run `node bin/canopytag.mjs context --repo /path/to/your/repo path/to/file`
   with that file's repo-relative path. Review the metadata diff before
   sharing it.

`init` creates an empty map, an Activity file and settings in the visible
`canopytag/` directory, plus a Git-ignored local profile. The map grows as
people and agents annotate files. CanopyTag leaves source editing to your
editor and source search to tools like [ripgrep](docs/canopytag-vs-ripgrep.md).

To use `canopytag` from other directories, run `npm link` in this checkout.
On Windows, use `canopytag.cmd` if PowerShell blocks the npm script shim.
For an MCP client, [preview the local configuration](docs/reference.md#mcp-setup)
with `canopytag mcp --repo /path/to/your/repo --print`.

## Where to go next

| When you need to… | Start here |
| --- | --- |
| Find files across folders | [Search and browse](docs/cli-cheatsheet.md#search-then-enrich) or open **Responsibilities** in Explorer to follow tags and links |
| Pick up a decision after something changed | [The Canopy Suite thesis](docs/roadmap.md#canopy-suite-thesis) explains which reasons to carry forward and what to check again |
| Decide which annotations to trust | [Authority, evidence and review drift](docs/reference.md#scoring-conventions) |
| Find an answer, its limits and the next check | [Assess a file or task](docs/cli-cheatsheet.md#assess-a-file-or-task) in Explorer, Projects, the CLI or MCP |
| Recover the reason for a change | [Trace a task, file or pull request](docs/cli-cheatsheet.md#trace-a-decision) with `canopytag context --trace T-19`. Follow short leads back to their source. |
| Number projects across branches | [Preview project numbers](docs/cli-cheatsheet.md#number-projects-across-worktrees) with `canopytag projects number`. Project numbers such as `PRJ-003` have their own sequence. Previous IDs still work. |
| Number TODOs across branches | [Choose one issuing clone](docs/cli-cheatsheet.md#number-todos-across-worktrees). Its linked worktrees share one local SQLite counter. Look up `T-32` or a previous ID with `canopytag todos --id` |
| Hand off work | [Projects and TODOs](docs/cli-cheatsheet.md#follow-multi-file-work) connect intent, files, checks and receipts. Use `canopytag status --glance` for a summary |
| Record a human choice | [Import an answer](docs/cli-cheatsheet.md#record-a-human-decision) with `todos decide` or `canopytag_update_todo`. Keep the original words and time with the task |
| Decide where to save an experiment or handoff | [Where to save work](docs/repo-local-data.md#where-to-save-work) covers ideas, evidence, reusable scripts and temporary output |
| Compare screenshots and retire temporary copies | [Shots](tools/shots/README.md) creates offline review galleries and previews cleanup in one checkout |
| Integrate parallel work | [Inspect branches and worktrees](docs/cli-cheatsheet.md#inspect-branch-integration) with `canopytag integration --base develop`. Add `--theirs <branch>` to compare Git conflicts with CanopyTag record conflicts. |
| Check a merge | [Verify shared metadata](docs/cli-cheatsheet.md#when-a-pull-request-reports-metadata-conflicts) before landing. A text merge can repeat a file path and hide one contributor's work. |
| Avoid overlapping edits | [Work claims](docs/cli-cheatsheet.md#coordinate-concurrent-edits) show temporary editing intent. Linked worktrees can share claims by opting in |
| Review before publishing | [Sharing rules](docs/repo-local-data.md) and [private-term checks](docs/cli-cheatsheet.md#check-before-publishing) |

**For public repositories**, treat summaries, comments, receipts and the
Activity feed as public text. Keep local identity, analytics, private terms
and work claims out of Git. Generated MCP and hook settings can contain
absolute paths. Review what you share with each agent or client.

## Development

Use `main` to try the reviewed version. Start changes on `develop`, where
contributors check how their work fits together. **Both branches are public.**
Review [what stays local](docs/repo-local-data.md) before your first push.

Run `npm run build` and `npm test -- --run` from the checkout.
`npm run test:e2e` runs the browser smoke tests with Playwright Chromium.

Maintainers can run `npm run check:release` on the proposed commit with a
current `origin/main`, a [local term list](docs/cli-cheatsheet.md#check-before-publishing)
and Chromium installed. It runs local checks and prints the package contents
for inspection. It never pushes or publishes.

See the [agent guide](AGENTS.md) for the source layout and contribution
workflow. This repository also uses [its own map](canopytag/canopy.json).
