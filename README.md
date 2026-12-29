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

**Prerelease · Install from source.** CanopyTag runs locally and works with
one selected repository at a time. Try the included demo before adding
anything to your own repo.

[CLI cheatsheet](docs/cli-cheatsheet.md) · [Reference](docs/reference.md) ·
[Data and privacy](docs/repo-local-data.md) · [Roadmap](docs/roadmap.md)

## Quick start

Use Node.js 20.19+ on the 20.x line, 22.12+ on the 22.x line, or 24+.

```bash
git clone https://github.com/RedwoodSnagit/CanopyTag.git
cd CanopyTag
npm ci
npm run dev
```

Open [localhost:5180](http://localhost:5180) and choose **Try the Demo**.
Does an observation need a confidence score? Open **Draft**, then reopen
**Demo Guide** and choose **Standard**. The two cards explain which
requirements are proposals and which ones the importer follows.
No account, AI client or personal repository is needed. Use Ctrl+C to stop.

Prefer a terminal? In the same folder run
`node bin/canopytag.mjs compare --repo demo docs/architecture.md docs/api-guide.md`.
Look for **Standard** beside the architecture note. See [the walkthrough](#try-the-demo)
for how to verify the answer in the source.

The app runs on your machine. Use one editor session at a time because tabs
share the selected repository. Connecting to a folder can create local files
and update annotation history. Start with the sample or a disposable copy.
Keep the development servers on loopback and avoid sharing them via a tunnel.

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

[Choosing between grep, focus and context](docs/canopytag-vs-ripgrep.md)

## Try the demo

Imagine you're changing how the [forest demo](demo/) imports species
observations. A search turns up a promising API guide. Is that what the
program implements today?

```bash
node bin/canopytag.mjs query --repo demo --search species --limit 3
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
[tests](src/shared/catalogue-search.test.ts). Stop when you have the rule
and a test that could disprove your reading. Expand to the caller only
if your question depends on filtering or output.

Choose **Explore the demo** to browse freely.
In **Explorer**, select `docs/api-guide.md` to see its summary, scores and
open work. **Graph** shows the relationships contributors recorded.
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
| Decide which annotations to trust | [Authority, quality and review drift](docs/reference.md#scoring-conventions) |
| Hand off work | [Projects and TODOs](docs/cli-cheatsheet.md#follow-multi-file-work) connect intent, files, checks and receipts. Use `canopytag status --glance` for a summary |
| Check a merge | [Verify shared metadata](docs/cli-cheatsheet.md#when-a-pull-request-reports-metadata-conflicts) before landing. A text merge can repeat a file path and hide one contributor's work. |
| Avoid overlapping edits | [Work claims](docs/cli-cheatsheet.md#coordinate-concurrent-edits) show temporary editing intent. Linked worktrees can share claims by opting in |
| Review before publishing | [Sharing rules](docs/repo-local-data.md) and [private-term checks](docs/cli-cheatsheet.md#check-before-publishing) |

**For public repositories**, treat summaries, comments, receipts and the
Activity feed as public text. Keep local identity, analytics, private terms
and work claims out of Git. Generated MCP and hook settings can contain
absolute paths. Review what you share with each agent or client.

## Development

Use `main` for the reviewed source install. Start a topic branch from
current `main` and open a pull request against it. **Every branch is public.**
Review [what stays local](docs/repo-local-data.md) before your first push.

Run `npm run build` and `npm test -- --run` from the checkout.
Install Chromium with `npx playwright install chromium`. Then run
`npm run test:e2e`. These tests use their own loopback ports (15180 and
13100) and stop if another server already occupies either port.

Maintainers can run `npm run check:release` on the proposed commit with a
current `origin/main`, a [local term list](docs/cli-cheatsheet.md#check-before-publishing)
and Chromium installed. It runs local checks and prints the package contents
for inspection. It never pushes or publishes.

See the [agent guide](AGENTS.md) for the source layout and contribution
workflow. This repository uses [its own source map](canopytag/canopy.json).
Try `node bin/canopytag.mjs query --feature annotations --detail 2` to
trace the file route to storage. The [forest example](demo/README.md)
contains fictional activity. Keep working notes and task history in a
separate checkout. [Review the maps](docs/repo-local-data.md#source-distribution)
before sharing any changes.
