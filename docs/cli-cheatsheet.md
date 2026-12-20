# CanopyTag CLI Cheatsheet

Use CanopyTag for compact authored catalogue discovery and after normal repo
search. `rg` finds source truth; CanopyTag helps find and prioritize candidate
files, then adds authority, freshness, lifecycle, TODOs, and
relationship context.

## Start Here

Run `npm run dev` in the CanopyTag checkout for the web UI at
[localhost:5180](http://localhost:5180). `canopytag serve` runs only the API.
For the CLI, use `npm link` or replace `canopytag` with `node bin/canopytag.mjs`
from the checkout. See the [guided demo](../README.md#try-the-demo).

```bash
canopytag stats --repo /path/to/repo
canopytag ls --sort attention --repo /path/to/repo
canopytag coverage --repo /path/to/repo
canopytag coverage --scope production_candidate --repo /path/to/repo
canopytag doctor --repo /path/to/repo
```

## Focus a search

```sh
canopytag focus "Where is water quality measured?"
rg -l -F water src tests | canopytag focus "Which test checks sensor calibration?" --stdin
rg -l -F water src tests | canopytag focus "Which test checks sensor calibration?" --stdin --limit 50
```

Choose one producer and repeat it unchanged for subsequent pages. Use
`--stdin --null` with `rg -l -0` for NUL separators. Use filenames only,
relative to the target root. By default, focus fits about 2,400 characters of
captions per page. Use `--limit 1` through `--limit 100` to choose a file count
instead. Repeat the same command with the suggested `--offset` for the next page.
`--json` includes `total`, `matched`, `unannotated`, `results` and
`nextOffset`. An empty pipe stays empty. Without `--stdin`, only catalogue
matches are eligible. [Full example and limits](canopytag-vs-ripgrep.md).

A decision may use different words from the file it changes. If a search
for a sensor name turns up only the sample, try the procedure or test name
across the repository. Paging through the same filenames cannot reveal a
correction outside that list.

```ts
canopytag_focus({ question: "Which test checks calibration?", paths: ["src/sensor.ts", "tests/sensor.test.ts"] })
```

## Audit tracked names

```bash
canopytag names --scope src
canopytag names --kind directory --limit 20 --json
canopytag names --explain src/backend/lib/agent-manifest.ts
```

Use a repository-relative path. This read-only CLI command lists names in
the Git index and infers their parent directories. It works without a
catalogue, reads no source text and never renames anything. Untracked files
and the contents of submodules are outside its scope.

- **Path collision** flags distinct paths that match after Unicode NFC
  normalization and lowercasing. Confirm on the target filesystem.
- **Spelling variants** and **same name** group names by parsed words,
  separately for directories and for each final file extension. A repeated
  name can be intentional. The shortest distinguishing literal suffix
  within the group helps you select the right path. A leading `./` anchors
  a path to the root.
- **Joined words** highlights words such as `server` in `HTTPServer.ts`
  that lack an exact token in the path indexed by focus. A caption or
  another search strategy can still find the file.

Use `--scope` to compare within one subtree, `--kind file` or
`--kind directory` to filter, and `--explain` for one path and its peers.
The default page has ten groups. Use `--limit 1` through `--limit 100`
and the suggested `--offset` for more. Groups show up to four examples.
JSON includes counts, group totals, examples and `nextOffset`. Paths can
appear under multiple findings. Check the actual files before deciding
whether to add a caption, improve a name or leave it alone.

## Review names and organization

Ask whether the name and its parent predict what a reader will find.
Try a word the next person would use. Confirm the answer with the owner
before renaming, merging or dividing anything.

```bash
canopytag names --review --scope docs --kind directory
canopytag names --review --action "compare copies" --limit 5 --json
canopytag names --review --explain docs/guide
canopytag names --review --repo ./workspace --local checkouts --local old-copies
```

The default review reads Git index paths, modes and object IDs. A copy
candidate has the same nonempty regular blob and mode, or at least two
identical entries in a matching subtree. Parent matches suppress nested
copy noise. Use `--kind file` or `--explain` to look inside. This comparison
cannot see local edits, untracked work, external readers or the reason for
a second copy. A fixture and the current source can legitimately match.

**Local review is opt-in.** Supply up to 32 root-relative `--local` folders
instead of `--scope`. It works outside Git. Each selection lists immediate
names, including hidden and untracked entries, and checks direct child
directories for a Git marker and README.md. Links are counted and skipped.
Select a nested folder explicitly to inspect it. No source text is read.
Keep output private. A marker alone cannot prove registration or ownership.

Use `--action` to filter. Each candidate gives a question, evidence and
a reason to check the proposed change. High priority means investigate first.

| Action | What to check |
| --- | --- |
| verify name | A checkout label has no direct Git markers. Check nested layouts and aliases. |
| clarify | A code, date-like number or catch-all label might need a subject. Check local vocabulary. |
| compare copies | Identify the writer and consumers of equal Git content. |
| combine lookup | Several selected roots contain checkouts. Can one route answer where to work? |
| split | A folder mixes checkouts and other entries, or has a broad mixed listing. Check for different owners and lifetimes. |
| link | Repeated directory words hide different trees, or a few local folders lack a guide that most siblings have. Try a link from the parent. |

Results are suggestions. The review changes no files, ratings, tasks or
review dates. A clear-sounding but inaccurate label may need human judgment
even when no rule fires. Pages contain up to four example paths per group.
Use `--explain` to put one path first.

## Search Then Enrich

Start with `canopytag query --search "How are search candidates ranked?" --limit 3`.
For English questions, search trims common question words before expanding
prefixes. Short keyword lookups and individual paths still work. Check one
implementation with `context` and read its nearest test before widening the
search. Match terms explain the lead. They do not establish current use.

```bash
canopytag query --search "token validation"
canopytag query --search "token" --tag security --kind code
canopytag query --browse --search "token validation"
rg -l "validateToken" src tests
canopytag context src/auth/middleware.ts src/auth/tokens.ts
```

`query --search` searches only authored catalogue fields: path, title, summary,
tags, feature name/description, open TODO text/tags, active lifecycle reasons,
and finding/bug comments (including legacy warning comments). It uses
field-weighted prefix matching and typo tolerance for longer terms. The standard
search view defaults to 10 direct results and shows matched fields and terms.
Search has a cap of 100 direct results. Filters compose with search.
`related_files` are traversal edges and are not indexed as search text.

Use `--browse` when you want to read across a broader set of cards. It groups
direct results by their existing primary feature and keeps the repo-relative
paths, full authored summaries, original search ranks, and freshness labels.
Browse starts at detail 1 with a limit of 40 direct cards. Use `--limit` up to
100, combine it with the usual filters, or increase `--detail` to expand
relationships. The standard view still shows match diagnostics.

```ts
canopytag_query({ browse: true, search: "token validation", limit: 20 })
```

CLI and MCP query results show `[SUPERSEDED]` for superseded files and disclose
unresolved or invalid lifecycle marks on direct and connected results. Reasons,
derived review-due/expired states and successor paths are visible at every
detail level; resolved marks stay hidden. Per file, detail 1 shows up to two
marks, detail 2–3 five, and detail 4–5 ten. Successors are listed separately
from bounded reason text, up to two per mark at detail 1–2 and five at higher
detail. Omission notices point to `context <file>` for full lifecycle context.
The display does not alter query selection, ranking or `retrieval_treatment`.
Lifecycle filters, automatic successor traversal and lifecycle write/editor
workflows are not implemented.

Use `context` when you already have paths and want compact agent-ready context:
summary, authority, review status, lifecycle warnings, TODOs,
relations, and tags. Malformed lifecycle metadata is preserved and reported as
`INVALID` instead of being silently ignored.

CLI file context displays an absent lifecycle status as `status unset` rather
than inferring `active`. Coverage uses available filesystem evidence to exclude existing
directory and untracked-file cards from its orphan list; tracked-file coverage
still counts only tracked files.

## Assess a file or task

Use this read-only pilot to pick up a decision. In Explorer select a file
and expand **Decisions**, **What to revisit** or **Checks and evidence**.
Use **Whole file** to narrow to one file TODO. In Projects choose **Assess
task** on a repository task. **Refresh** rechecks the owner records.

```sh
canopytag assess --repo demo docs/api-guide.md
canopytag assess --repo demo docs/api-guide.md --todo DT-001 --full
canopytag assess --project PRJ-002 --todo T-27 --json
canopytag compare --repo demo --assessment docs/api-guide.md docs/architecture.md
canopytag health --repo demo --assessment --kind doc
```

Use the full live TODO ID and its exact owner. The project form takes a
project ID. The file form includes directly linked project tasks for an
exact owned path, source comment, or file-like resource on the task or a
receipt. A general project backlink supplies context and holds. It cannot
assign every project decision to a file. Selecting a single file TODO
leaves out other tasks. Archived tasks stay in the archive.

**Read the evidence.** A choice can coexist with an open question or
hold. A validation marked `recorded` has no pass verdict. A completed
task may lack evidence of release or use. Check answers against their
dates and sources, especially when a question has different answers.
Comparison matches exact question text, keeps input order and gives no
winner. Use `--full` on assess or compare for unabridged records. Only
`assess --json` returns the full structured view.

**Keep useful alternatives.** Add an attributed file comment about what
worked, where the idea stops applying and what would change your mind.
Follow it to a task if a decision needs work. Record the answer once
using [a decision receipt](#record-a-human-decision). Add [criteria and
results](#route-with-briefs-and-say-how-work-is-checked) to that task.
Assessments reuse these records without adding required fields.

**Find gaps.** `health` (also `health --assessment`) lists recorded holds, explicit risks,
historical or superseded guidance, failed results, unmatched checks and
missing evidence. File filters restrict project tasks to direct links.
Use `--all` for full text. The sweep skips Git and temporary claims.
Inspect a file or task individually for current claims. For a dated file
review the reader checks up to 12 Git paths including close links
(closeness 4 or 5). A newer Git date prompts inspection of the annotation.
It cannot establish whether the underlying decision changed.

### Review without scoring

In **Assessment**, choose one **Guided review** option. Open a section to
see its records or select the first option to return to the overview.
Use a task ID when different tasks on the same file have different limits.

| Guided review | CLI or MCP value | What to look for |
| --- | --- | --- |
| Verify a claim | `validity` | A result for the intended version and conditions, including counterexamples |
| Clarify the scope | `clarity` | One case the original wording covers and one it leaves open |
| Find missing evidence | `completeness` | A promised outcome without a linked verdict |
| Recheck a change | `stability` | A change or risk that could reopen a particular decision |

```sh
canopytag assess --repo demo docs/api-guide.md --todo DT-001 --review completeness
```

For MCP with the demo selected, use
`canopytag_assess({file: "docs/api-guide.md", todo: "DT-001", review: "completeness"})`.
The sample passed for the CLI. The future API still needs the feature
owner's decision. A recorded validation alone leaves a gap. An open
project task question keeps its readiness hold on that task. General
project and feature questions supply context.

The text preview shows up to two relevant records, the first hold and a
count of holds. Open the assessment without `review` to check other flags,
scope and sources. Omit the review option for `--full` or `--json`.
No review runs commands, assigns a rating or marks annotations reviewed.
The optional [agent skill](../skills/canopytag-review/SKILL.md) describes
when to expand a result and how to report an exception.

## Trace a decision

If a file points to a choice you need to understand, start with its path.
For a handoff, substitute a full task ID or quote the local PR number.

```bash
canopytag context --trace src/shared/catalogue-search.ts
canopytag context --trace T-1
canopytag context --trace '#42' --json
canopytag context --trace T-1 --chars 2400
```

The local map supplies the evidence. **Direct** rows describe the selected
task. **Linked** rows follow an explicit resource, source comment, dependency
or file. **Mention** rows found a PR number in task text. **Tag** rows suggest
other decisions sharing a subject. Check the original before acting. A task
can be done while its question is still recorded. A PR reference alone
cannot establish that anything shipped.

Leads use 1,200 characters per page by default. Choose 500 to 12,000 with
`--chars`. Repeat with the printed `--offset` to see the next whole rows.
JSON has the same page boundary, source references and `nextOffset`.
Short excerpts can omit qualifications. Open the task or comment to check
the complete wording. No archive, external discussion or host is queried.

A single file lookup gives a cue when a note or decision may add context.
Multi-file lookups and focus pages keep their usual size. The status glance
also signals open file tasks with a recorded question or decision tag
outside the human queue. The cue does not assign a reviewer or change readiness.

## Compare Trust Between Files

```bash
canopytag compare docs/auth-spec.md src/auth/middleware.ts docs/auth-idea.md
```

Use `compare` when multiple files appear relevant and you need to decide which
one should win a conflict. It returns:

- Authority rank: conflict precedence from `1-Idea` to `5-Standard`
- Review freshness: `Fresh`, `Review Drift`, or `Unknown`
- Lifecycle state: `OPEN`, `REVIEW DUE`, `EXPIRED`, or `INVALID`; resolved marks
  are preserved but hidden from default reads
- Open TODO count and highest priority
- Trust order across the requested files

Within an authority level, ties use fewer open TODOs and alphabetical path.
For [historical file ratings](file-ratings.md), add `--ratings` to
`context`, `query`, `compare` or `health`. In MCP set `ratings: true`.
Only `compare --ratings` uses rating warnings and totals to break ties,
and only if every peer has four reviewed ratings.

Use `health --ratings` to inspect rating coverage. A partial row like `1/4` has one
recorded dimension and no comparable total. An absent score review flag
means unreviewed. Feature context lists the sample size for each average
and identifies a weakest dimension only with full coverage.

Check scope and lifecycle before following the displayed trust order.
`compare` sorts by authored authority first, so a superseded entry can still
appear above an active source.

Ask what the document governs. An **Idea** (1) suggests a possibility,
a **Blueprint** (2) proposes a design and a **Guideline** (3) recommends
practice. A **Specification** (4) defines requirements. A **Standard** (5)
governs the stated scope. Leave authority unset when the role is unclear.
A trial report can establish what happened in that trial without setting
a rule for future work.

Changing a title, tag, summary, status, authority or score in the web UI preserves
the annotation review date. **Mark annotations reviewed** records a separate
accuracy review; score approval remains separate. `Fresh` means no dated review
drift was detected, not that implementation or release readiness was verified.

MCP equivalent:

```ts
canopytag_compare({ files: ["docs/auth-spec.md", "src/auth/middleware.ts"] })
```

## Explore A Feature

```bash
canopytag query --feature auth --detail 4
canopytag query --feature auth --relation implements
canopytag context --feature auth
```

Use `query` when you need authored catalogue discovery or the broader
neighborhood around a feature, tag, or relation. Use `context --feature` when
you want a compact prompt block.

## Review Work

Use the [Workspace view](#review-a-workspace) to compare priorities across
repositories. File and project tasks stay with their original owners.
Selecting a project includes tasks on explicitly linked files. A shared
file can appear under several projects without duplicating the record.

```bash
canopytag todos --priority 2
canopytag todos --project PRJ-001
canopytag comments --limit 10
canopytag comments --since 2026-10-20 --type finding
canopytag comments --role agent --search "outdated" --format json
canopytag health
canopytag doctor
canopytag analytics --days 7
```

`todos` is the aggregate of Canopy-native file and project TODOs. It labels the
owning scope and does not claim to scan every Markdown backlog or inline source
marker. The default list shows open and in-progress work. Use `--all` to include
done, deferred, and dismissed TODOs that are still in the index.

Use `deferred` when the TODO should come back later. Use `dismissed` when you
have decided to drop it. In the web UI, **Show dismissed** reveals those items.
Reopen a live item by setting its status to `open`. To keep it in the archive
instead, choose **Archive** in the UI and use the normal archive restore flow.

Look up an exact ID to get full text and every owning scope, including archived
matches. Use `--archive` for the history list, or `--source-file` and
`--source-comment` to find TODOs linked to a particular finding.

```bash
canopytag todos --id T-1 --format json
canopytag todos --archive --project PRJ-001
canopytag todos restore T-1 --file src/auth/token.ts
canopytag todos --source-file src/auth/token.ts --source-comment RC-001
```

In MCP, use `canopytag_todos` with `id`, `archive`, `source_file`, or
`source_comment_id`. `canopytag_restore_todo` reopens an archived item with
its original ID, source link, and receipts. Pass
`source_comment: { file, id }` to `canopytag_add_todo` to link a new TODO.
Use `--archived-at` or MCP `archived_at` to select among older entries that
share an ID and owner.

Create a TODO on exactly one file or project. Use it for work you are
logging for later or for someone else, not for a step you are about to take.

```bash
canopytag todos add --project PRJ-001 --text "Retry the refresh on 401" --priority 2 --tag auth --agent-name "<model>"
canopytag todos add --file src/auth/token.ts --text "Explain the clock-skew margin" --agent-name "<model>"
canopytag todos add --file src/auth/token.ts --text "Follow up" --source-file src/auth/token.ts --source-comment RC-001 --agent-name "<model>"
```

Update an existing TODO by ID and its owning file or project.

```bash
canopytag todos update T-1 --file src/auth/token.ts --expected-status open --status in_progress --agent-name "<model>"
canopytag todos update T-2 --project PRJ-001 --status done --agent-name "<model>"
canopytag todos update T-3 --file src/auth/token.ts --status dismissed --agent-name "<model>"
canopytag todos update T-2 --project PRJ-001 --receipt "Integration checks passed" --agent-name "<model>"
canopytag todos update --help
```

`canopytag_update_todo` exposes the same update through MCP. Both surfaces
support text, priority, difficulty, tags and status. The TODO's file or
project is found from its ID; pass `--file` or `--project` only when the ID is
in more than one place. Use `--expected-status` (`expected_status` in
MCP) to check the current status before writing. Setting `done` records the
completion time. Moving away from `done` clears it. Updates appear in Activity
with their author and can be rejected while the edited values still match.
The optional `receipt` records an attributed evidence summary on a project TODO.

Use `--agent-name` for the model that made the entry, including the
version when the runtime identifies it. Leave unknown details out.
`--agent-session` can distinguish runs. Use `--owner` for the person or
role carrying the task. When recording a delegated decision, preserve the
[human answer](#record-a-human-decision) separately from the agent recording it.

Project TODOs also carry an execution packet: why the work matters now, who
should carry and review it, what counts as done, what it depends on, and which
paths it may touch.

```bash
canopytag todos update T-2 --project PRJ-001 --owner agent:codex --reviewer human \
  --why-now "Refresh failures log users out" \
  --check "expiry:objective|npm test -- --run src/auth/token.test.ts|Expired tokens trigger just one retry on 401" \
  --dependency depends_on:T-1 --owned-path src/auth/ --resource test:validates:src/auth/token.test.ts \
  --agent-name "<model>"
canopytag todos update T-2 --project PRJ-001 --clear reviewers --agent-name "<model>"
```

For older tasks, preserve each acceptance criterion as a check. Include
existing checks in the same update and use `--clear acceptance` once all
criteria are covered. Attach the result with `--validates expiry --receipt
"Expired token test passed with one retry"` after running the test.

Each list flag replaces the whole list, so repeat it for every item you want
kept. `--clear <field>` empties one field. In MCP, send the snake_case field
(`why_now`, `owners`, `open_questions`, ...); a list replaces the current one,
and `[]` or `null` clears it. An owner or reviewer is a lane (`human`, `agent`,
or `agent:<name>`); session IDs belong in claims and receipts, not on the TODO.
Dependencies must name another TODO in the same project and cannot form a
blocking cycle. A milestone must exist in the project, and paths must be
repo-relative. File TODOs keep the lightweight fields.

### Number projects across worktrees

Use the [same issuing clone as TODOs](#number-todos-across-worktrees).
The CLI and MCP give new projects numbers like `PRJ-003`. Project and
TODO numbers have separate sequences in the same SQLite database. A new
standalone repository can issue automatically. Other clones and folders
outside Git generate provisional `PRJ-X…` IDs until integration.

```bash
canopytag projects number
canopytag projects number --apply --agent-name "<model>"
canopytag projects PRJ-003
```

Start with the preview. Check unmerged branches for higher numbers before
issuing. For example, if another branch already uses `PRJ-007`, pass
`--reserve-through 7` on both commands to keep the first seven numbers
unavailable. Applying commits the reservation even if no project needs
renaming. On a repository without an issuer, add `--issuer` to the apply
command only on the clone responsible for both sequences. Keep that
clone's database and guard together. Leave gaps alone.

Existing numbered projects keep their IDs. Provisional projects receive
numbers in creation order. The original ID becomes a searchable alias.
Use the current ID for new claims and PRs. The project key, archive owner
and structured Activity references follow the new number. Earlier prose,
task numbers and PR descriptions stay intact.

Check the diff, `canopytag doctor` and a second preview. When refreshing an
older branch, match the project by its alias before carrying over edits.
If recovery is necessary, pause writers, compare the local backup printed
by the command with later changes and restore the affected metadata files
together. Keep the counter so a retry preserves the same numbers.

### Number TODOs across worktrees

Use a short ticket like `T-32` for the life of a task. Quote the full ID in
claims, receipts and pull requests. For a cross-repo handoff, include the
repository and owning file or project. Each repository has its own sequence.
The feature appears alongside the ticket and can change independently.

Pick **one clone** to issue numbers. All linked worktrees of that clone
share the same counter. Preview on the integration branch, check for
unmerged edits to the same tasks, then apply there.

```bash
canopytag todos number
canopytag todos number --apply --issuer --agent-name "<model>"
canopytag todos --id T-32
```

- The CLI, MCP and web UI reserve a number when the TODO is created.
  The issuing clone stores `canopytag-tickets.sqlite` in Git's common
  directory (or the configured [coordination directory](#coordinate-concurrent-edits)).
  SQLite commits the reservation before the caller receives the ticket.
  If a writer exits before commit, SQLite rolls back that reservation.
  An abandoned branch or a failed save can leave a gap. Do not reuse it.
  A new local Git repository without remotes or existing tickets starts
  issuing automatically.
- **Upgrading a JSON counter.** Update all writers, including long-running
  MCP and web processes. The first reservation or `todos number --apply`
  imports the last number and prior reservations. A preview leaves the
  counter untouched. Keep `canopytag-tickets.json` beside the database.
  It now identifies the database, keeps the original snapshot and stops
  older clients from issuing conflicting numbers. If the database goes
  missing, stop writes and restore a current matching pair. The original
  snapshot alone lacks tickets issued after the upgrade.
- A separate clone cannot see the counter. Without an issuer, a clone
  with a remote or existing tickets creates provisional `RT-X…` IDs.
  A folder outside Git also uses provisional IDs. After bringing those
  changes into the issuing clone, run `canopytag todos number` again,
  review the mapping, then use `canopytag todos number --apply --agent-name "<model>"`.
  Never enable a second issuer while the first is in use.
- The preview reserves nothing. Applying recomputes the plan in a SQLite write transaction.
  For live and archived TODOs, `RT-004` becomes `T-4`. Ten-digit hex
  `RT-X` IDs take numbers above the highest known reservation or existing
  number, oldest first. Missing dates sort last, with full IDs breaking ties.
  Handwritten IDs stay unchanged. Duplicate names stop the migration.
- Old IDs remain searchable aliases on the task. Dependencies and Activity
  undo records follow the new ID. Earlier prose, decisions, commits and PR
  descriptions stay intact. Review the Activity mapping and Git diff, run
  `canopytag doctor`, then repeat the preview to check for remaining work.
- Applying changes prints a local recovery directory with the original
  metadata files. For recovery, pause writes and compare the backup with
  current work. Restore the affected map, archive and Activity files together,
  preserving any later edits. If Activity had no prior file, retain any later
  entries. Leave the shared counter in place so issued numbers stay reserved.

### Record a human decision

Use `canopytag todos --repo . --id T-1 --format json` to confirm the owning
checkout, full ID, scope and `item.createdAt`. An answer must match the
exact text of a TODO tagged `decision` or one of its `openQuestions`.
Use the original answer with permission appropriate to the repository.
Activity history also retains the text. Never import private discussion
into a public map.

```json
{
  "project": "PRJ-001",
  "id": "T-1",
  "decision": {
    "todo_created_at": "2026-01-01T12:00:00Z",
    "question": "Which layout?",
    "choice": "Compact",
    "words": "Keep it compact on phones. I still want to compare the desktop layouts.",
    "answered_by": "Reviewer",
    "answered_at": "2026-01-02T12:00:00Z"
  }
}
```

```bash
canopytag todos decide --repo . --input answers.json --agent-name "<importing agent>"
canopytag todos --repo . --id T-1 --project PRJ-001
```

Replace `project` with `file` for a file TODO. The CLI accepts one object
or an array for a single repository. Use `--input -` for standard input.
The MCP tool `canopytag_update_todo` accepts one such object with agent
attribution. Send the decision separately from any other change.

The receipt distinguishes the named respondent and original answer time
from the importing actor and recording time. The importer is responsible
for verifying the human source. An identical retry adds nothing. Conflicting
words or choices for the same question, person and instant reject the batch.
A later answer preserves the earlier one. Review the receipt in the task
packet or Activity. The import leaves status, open questions, permissions
and holds unchanged. Review those independently with the owner.

### Review a workspace

Keep filing work in its original repository. Use file TODOs for one
location and project TODOs for broader outcomes. A project can link the
file. A lasting observation belongs on the file, while live discussion
belongs in the team's communication channel.

To opt in, start a local server with `CANOPYTAG_WORKSPACE` set to a JSON
string like the following. Use absolute paths to trusted roots. Keep this
configuration local. Omit the variable to disable workspace access.

```json
{"name":"Example","owners":[{"id":"app","root":"/absolute/path/to/app","notice":"Check the review hold."},{"id":"design","root":"/absolute/path/to/design"}]}
```

Open **Projects → Workspace** or `http://localhost:5180/#workspace`.
Use **Refresh** after a change. Results reflect the current on-disk maps,
including local edits. The short digest identifies map content. The view
does not query Git, live claims, approval or deployment. Notices come from
the launch configuration. Check their sources before acting.

Choose **Features** for existing feature cards, tags or a phrase. Try
`#workspace?topic=maps` on the local server. A card starts with its
canonical file. It shows assigned files, their direct references and tasks
assigned to the feature or tagged with its exact ID in that owner. Neighbors
keep their own assignments. A topic searches across owners and distinguishes
tags and links from text matches. **All tasks** keeps priority, scope and
status filters.

For a new feature, use `focus` and source search to check the entry point,
one real workflow and a counterexample. Save the scope, canonical file and
unresolved product choices once on the owning feature. File tags found in
the wording of a question suggest up to four places to inspect. Broad feature
tags and suppressed files are skipped. Confirm these suggestions in source
before adding links. Keep task-specific questions, dependencies, decisions
and evidence on the original task. A tag match cannot settle a question.

Only run this on a trusted local machine. The loopback server makes the
selected task text, receipt summaries, answers, relationships and file and
feature summaries available to local readers. Map discovery reads each
explicit `canopytag/canopy.json` without switching the editor or opening
linked paths. An unavailable owner is excluded from totals. Archive files
remain with their owner. **Repository tools** opens the regular checkout
picker in a new tab. Verify the checkout and task identity before editing.

For an existing **Work by feature** Markdown table, the operator can add
`"outline":{"owner":"app","root":"/absolute/path/to/notes","reference":"review.md"}`
to the configuration. The four columns are Area, Current evidence,
Recommended next check and Routes. Use space-separated IDs from that owner
for editorial suggestions. Optional [guided reviews](feature-reviews.md) separately read
named source references and approved evidence. **CanopyTag only** hides
both supplements for comparison. Omit both `outline` and `review` to read
only the maps. No topic needs a guide, an illustration or a new task.

### Link Work To Pull Requests

A pull request that advances a TODO opens its body with a `Tracks:` line naming
the TODO and its project from this repo's `canopytag/canopy.json`. Commit
messages and work-claim purposes can carry the same line:

```text
Tracks: T-2 · PRJ-001
```

Name the project alone when the work has no TODO. IDs are per repository, so
qualify one from elsewhere, as in "CanopyTag PRJ-002". When the pull request
opens or merges, record it on the TODO:

```bash
canopytag todos update T-2 --project PRJ-001 --pr 42 --agent-name "<model>"
canopytag todos update T-2 --project PRJ-001 --status done --pr 42 --receipt "PR #42 merged" --agent-name "<model>"
canopytag todos --id T-2
```

`--pr` (`pr` in MCP) takes `42`, `#42`, `owner/repo#42` or a GitHub pull
request URL, and stores `#42` for this repository's own pull requests. It
appends a receipt that links the pull request; repeating the same link adds
nothing. `todos --id` lists the pull requests a TODO links.

The pull request that does the work closes its own TODO, on its own branch.
Once the pull request has a number, mark the TODO done with that number as the
receipt and push. The TODO then flips to done exactly when the pull request
merges, and a pull request that is closed unmerged never closes it:

```bash
canopytag todo done T-2 --receipt 42 --agent-name "<model>"            # a pull request
canopytag todo done T-2 --receipt "Verified on the demo" --agent-name "<model>"
```

`todo done`, `todos update` and `todos --id` also take a unique prefix of an
`X`-form ID, such as `RT-XB01`, and save the full ID. Anywhere an ID is written
down to be read later, such as `Closes:` and `Tracks:` lines, receipts and
records, use the full ID: `from-pr` reports a prefix as "not a full ID" and
never guesses.

`--receipt` is required for project TODOs and optional for file TODOs. There
is no commit receipt: CanopyTag does not track the Git tree, and a pull request
reference survives a squash or rebase where a SHA may not. A pull request
names the TODOs it finishes with a `Closes:` line beside `Tracks:`:

```text
Closes: T-2
Tracks: T-3 · PRJ-001
```

`Closes:` means the pull request finishes the TODO; `Tracks:` means it works
on the TODO and leaves its status alone. `todos from-pr` reads that text and
applies one rule to file and project TODOs alike:

- An open TODO on either line gets the pull request as an `implements`
  receipt. After a merge, `Closes:` also marks it done.
- A done TODO is never written to. A pull request that names one is reported,
  "#11 works on done T-2: reopen it or open a follow-up", here and in
  `status --glance`.
- Project IDs group the pull request and guard it: a project TODO cited
  under projects that do not include its own is reported as `wrong-project`
  and not written, since a numbered ID may have been reused on another
  branch. File TODOs are not checked this way. Unknown or ambiguous IDs are
  reported, never guessed or created.
- Any record ID works on these lines, including hand-named ones; CanopyTag
  mints the `X` form. Write each ID as its own part. IDs inside prose
  ("T-1 and T-2", "T-1 / PRJ-2") or in small letters are reported as
  `unparsed`, never linked. A part such as `PRJ-003 (launch polish)` counts
  its leading ID. A pull request closed without merging links nothing.

`from-pr` is the audit and repair path, not the usual way to close. Run it on
the default branch over recently merged pull requests: a merged `Closes:` whose
TODO is still open means the pull request forgot to close it, and `from-pr`
closes it with the pull request as receipt. For a pull request still open, it
links the pull request and reminds you to close the TODO on that branch.

Run `--dry-run` first. The description is the input, so any Git host works;
CanopyTag does not call a host's API:

```bash
gh pr view 42 --json number,body,state,mergedAt | canopytag todos from-pr --pr-json - --agent-name "<model>"
canopytag todos from-pr --body description.md --pr 42 --merged --dry-run
```

For staged suggestions, open **Review suggestion** in Activity to compare the
current and proposed values. **Apply** writes the proposed change after a stale
check. **Dismiss** closes the proposal and keeps it in the review history.

`comments` is a read-only review list over file comments in the selected repo,
newest known dates first. It defaults to 15 comments, with `--limit` from 1 to
100. Filters include inclusive `--since` (a date or ISO timestamp with a zone),
exact case-insensitive `--author`, `--role human|agent`, `--type`, comment-text
`--search`, exact repo-relative `--file`, and `--feature`. Filters combine.
JSON preserves comment IDs, authors, original dates, types and confidence;
undated/invalid legacy dates appear last unless `--since` excludes them. This
list reads current file comments, not archived comments or the agent activity
feed. It neither resolves comments nor changes their annotation review dates.
`--type note` also includes ordinary UI notes with no stored type; output keeps
the original missing field rather than rewriting those comments.

When a source check exposes stale wording, leave a short attributed finding or
question on the real file through `canopytag_add_comment` or the file's UI.
Name the disputed statement, the evidence and a proposed correction. Use `note`
or `improvement` for suggestions, and `finding` or `bug` for evidenced problems.
Comments remain observations until separately reviewed; they do not approve a
release or change quality scores. Feature-card questions can attach to the real
`canopytag/canopy.json` file and name the feature ID, since features have no
native comment collection.

MCP equivalent: `canopytag_comments({ since: "2026-10-20", type: "finding", limit: 10 })`.
Ordinary catalogue search still indexes only its selected comment kinds; use
`comments --search` to search all comment types without changing file ranking.

`health` includes due and expired lifecycle marks, open `review_needed` marks,
and malformed lifecycle metadata alongside evidence gaps.

`doctor` checks facts that can be automated safely: malformed nested metadata,
broken or unsafe paths, orphaned cards, duplicate TODO/comment/project IDs,
project references, authored scope-set members and subject kinds, Git-backed
review drift, feature entry points, portable
`repo_root` usage, and pending agent review. It does not rewrite summaries,
scores, authority, tags, or relationships. Use
`canopytag doctor --strict` when warnings should fail a local check or CI job;
use `--format json` for machine-readable output.

If `doctor` reports review drift, open the named file and its close links
(closeness 4 or 5). Check the summary, feature, scope and relationships
against what changed. Correct the card if needed, then explicitly
[record the annotation review](reference.md#scoring-conventions). Run
`doctor --strict` again after committing the source change. A new edit
to the file or a close link can legitimately reopen the check.

An unnamed agent can be assigned as an owner or reviewer. Actual authors
and receipt actors need an identity. The `--unreviewed` filter concerns
existing ratings awaiting human review. Missing ratings stay blank.
Pending Activity is informational and leaves the original decisions open.

## Check Purposeful Coverage

```bash
canopytag coverage
canopytag coverage --scope production_candidate --detail
```

When `scope_sets` are present, the default report leads with each authored
scope and labels whole-repository percentage as informational. A selected scope
separates annotated, unannotated, missing/wrong-kind, file, and directory
subjects. Optional provider output at
`canopytag/generated/scope-membership.json` is shown with its fingerprint and
freshness deadline; proposals never change authored counts.

## Follow Multi-File Work

```bash
canopytag projects
canopytag projects PRJ-001
canopytag query --project PRJ-001 --detail 3
canopytag context --project PRJ-001
canopytag projects add --name "Token refresh" --description "Why it exists" --owner human:<name> --file src/auth/token.ts --agent-name "<model>"
```

A project packet explains why the work exists, which features and files it
implicates, and which project-owned tasks are ready, blocked, or claimed.
Project tasks may add typed dependencies, milestones, owned/excluded paths,
resources, acceptance evidence, and retained action receipts. Readiness is
computed from authored task state plus live local work claims; it is never
persisted as a second truth. File context inherits project tasks read-only and
nothing is copied onto the file card. Projects are not boards, schedulers, or
autonomous dispatch systems.

## Route With Briefs And Say How Work Is Checked

Projects, features, directories, and TODOs can carry two optional fields:

- `brief`: about 100 words at most that send an agent to the documents
  holding the detail. A markdown link counts only its text and a bare path or
  URL counts as one word, so pointers are cheap and prose is not. The length
  is a guide: a longer brief is stored, and the write and `doctor` print the
  same warning. CanopyTag does not replace docs or instructions; a brief
  connects them, and reading commands serve briefs, not the raw file.
- `checks`: how work there is verified. An objective check names the command
  (`run`, as typed from the repo root), what passing looks like (`pass`), and
  optionally the area it covers (`scope`). A subjective check names the
  document it is judged against (`principles`), the structure of the audit
  (`audit`, such as a rubric or review sheet), and the role that judges
  (`judge`, such as `owner` or `design-reviewer`, never a person's name).

```bash
canopytag todos update DT-004 --brief "Input shape: [import notes](docs/api-guide.md#proposed-json-input)." \
  --check "tests: objective|python -m pytest demo/tests/test_main.py -q|exit 0|tests/test_main.py" \
  --check "subjective|docs/api-guide.md#proposed-json-input|checklist: every field in the payload|feature-owner" \
  --agent-name "<model>"
canopytag projects update PRJ-001 --brief "Plan: docs/plan.md" --checks-json '[{"kind":"objective","run":"npm test -- --run","pass":"exit 0"}]' --agent-name "<model>"
canopytag todos update DT-004 --clear brief --clear checks --agent-name "<model>"
```

`--check` replaces the list; use `--checks-json` when a command contains `|`.
Every check has a label, which receipts use to name it. Name one with
`label: objective|...` (or `label` in `--checks-json`); otherwise CanopyTag
makes one from the command or principles, such as `npm-test-run`, when the
check is written. The same content gets the same label, so a reordered or
re-sent list keeps its receipts.

Checks hold the criteria; receipts hold the evidence. Any TODO, file or
project, takes receipts. `--validates` names the check a receipt is evidence
for, by label or number, and records a validation receipt that stores the
label, never the number; a linked pull
request then carries the role `validates` instead of `implements`. The check
list in `context` and `projects` shows the evidence next to each check.

```bash
canopytag todos update DT-004 --pr "#12" --validates 1 --agent-name "<model>"
canopytag todos update DT-004 --validates 2 --receipt "Owner reviewed the payload against the guide" --agent-name "<model>"
```

`acceptance` on project TODOs predates checks and stays readable; `doctor`
suggests moving open TODOs' criteria into checks, as a warning.
`context` shows a file's feature brief, the brief of its nearest briefed
directory (also for unannotated paths), and its TODOs' briefs and checks; a
shared brief prints once per call. `doctor` warns on briefs over 100 words,
malformed checks, a `judge` that is not a role token, missing or unsafe
`principles`/`audit` paths, and receipts that validate a check the TODO no
longer has. CanopyTag stores and shows `run`; it never runs it.
Features and directories take the fields through the web API or by editing
`canopy.json`; there is no CLI write command for them yet.

## Give A Status Update

```bash
canopytag projects update PRJ-001 --state "Token refresh ships before the beta" --health on_track --agent-name "<model>"
canopytag status
canopytag status PRJ-001 --since 14d --format markdown
gh pr list --state open --limit 1000 --json number,title,state,isDraft,url,body,mergedAt > prs-open.json
gh pr list --state merged --search "merged:>=2026-12-01" --limit 1000 --json number,title,state,isDraft,url,body,mergedAt > prs-merged.json
canopytag status --prs prs-open.json --prs prs-merged.json
```

`status` rolls each active project up for a status update. It leads with the
project's state line, the one hand-written part: the outcome the project is
driving at, and whether it is `on_track`, `at_risk` or `waiting_on_human`.
`--state` or `--health` alone keeps the other part, and every write refreshes
the line's date, so restating it records that someone checked. `--clear-state`
removes it.

Four generated lists follow, and each open TODO appears in one of them:

- **Landed since** (default 7 days; `--since 14d`, `2w` or a date): TODOs
  completed in the window, and merged pull requests that track the project.
- **Needs a human:** TODOs with open questions or a `decision` tag, TODOs in a
  human lane, and TODOs whose human reviewer has an open pull request waiting.
- **In flight:** TODOs in progress, claimed (by owned path, or a claim summary
  that names the TODO ID), or with an open or draft pull request.
- **Next ready:** unblocked TODOs by priority. `idea` and `held` TODOs never
  appear here; held work gets its own list.

`--prs` reads `gh pr list` JSON (or `-` for stdin); repeat it to join several
lists. `gh pr list` returns 30 pull requests unless given `--limit`, so export
every open pull request, however old, and the merged ones since your window
starts, as above. A pull request joins a TODO
through the TODO's `--pr` receipts or a `Tracks:` line in its body; a `Tracks:`
line naming only the project lists the pull request on its own. Without the
list, receipt links still show, with no state. Use `--format markdown` to
paste a rollup into a status note or prompt, or `--format json` for scripts.
MCP equivalent: `canopytag_status`.

### One Screen Across Projects

```bash
canopytag status --glance --prs prs-open.json --prs prs-merged.json
canopytag status --glance --audit
canopytag status --glance --ref origin/main
```

`--glance` answers "what is going on?" in about 40 lines, across every active
project:

- **NEEDS YOU:** human decisions, reviews and human-lane TODOs first, because
  they block agents; then repairs. A pull request closes its own TODO on its
  branch, so a merged `Closes:` whose TODO is still open was missed; its
  `close?` row gives the command, such as
  `canopytag todo done T-1 --receipt "#41"` (quote the `#`). A TODO that a
  merged pull request only tracked is never offered for closing; when an open
  pull request still tracks it, that row says which earlier one merged. A pull request that cites a TODO under
  another project asks you to `check?` instead. Last, `done?` rows: a pull
  request open now, or merged after the TODO closed, that names a done TODO
  it is not a receipt of ("#48 works on done T-4: reopen it or open a
  follow-up"). Nothing writes to a done TODO, so that call is yours.
- **RUNNING:** open pull requests joined to live claims, claims with no pull
  request, in-progress TODOs nothing else shows, then pull requests nobody has
  claimed. IDs are never clipped; a trailing `!` marks a record gap.
- **LANDED:** merged pull requests and TODOs done without one, newest first.
- **PROJECTS:** open and P1 counts, what is running, and the next ready TODO
  that nobody is on. Projects quiet for 14 days fold into one line (`--all`
  shows them).
- **record:** one line counting gaps between pull request text and the
  record: IDs cited but absent, TODOs cited under the wrong project, unknown
  projects, merged but not closed, pull requests that work on done TODOs,
  and TODOs open over 30 days. It reads
  `record: clean` when there are none; `--audit` lists each.

`--ref` reads `canopy.json` as committed at a Git ref, so a glance from a
linked worktree can show the shared record rather than local edits. The
header says how old the pull request export is (`PRs 5h old`), or that none
was given, since that list is a snapshot.

Claims come from `work claim` and, optionally, a JSONL log another coordination
tool writes: one JSON object per line, `{"kind":"claim","id":"c1","by":"agent-a",
"purpose":"Markdown report #44","until":"2026-12-11T00:00:00Z","checkout":"wt-report"}`
and `{"kind":"release","claim":"c1"}`. `owner`, `summary`, `expires_at` and
`where` are accepted as alternate names; released and expired claims drop.
Pass the log with `--claims`, or set `CANOPYTAG_CLAIMS_JSONL`. Shared defaults
can live in `canopytag/settings.json`:

```json
{ "glance": { "since": "14d", "prs": ["prs-open.json", "prs-merged.json"] } }
```

Paths there resolve against the repository; keep machine-specific paths out of
a committed settings file and use the flag or environment variable instead.
MCP: `canopytag_status` with `glance: true` (and `audit`, `ref`, `claims_file`).

### Tags For Work That Is Not Ready

Three TODO tags mark items that are not ready work:

- `decision`: waiting on a human's choice. `status` lists it under needs a
  human. Prefer writing the question itself with `--question`, which also
  blocks readiness.
- `idea`: backlog worth keeping. `status` counts it but never offers it as next.
- `held`: blocked by a hold outside the project, such as a release freeze.
  `status` lists it under held.

Keep these words for that meaning; a TODO about decision records can use a
different topic tag.

## Inspect branch integration

Before combining work from several agents, choose the target explicitly.
Run from a trusted Git worktree root or pass `--repo <root>`.

```sh
git fetch origin develop
canopytag integration --base origin/develop
canopytag integration --base develop --theirs feature/auth
canopytag integration --base develop --theirs feature/auth --json
```

Each row compares a branch or checkout to the named target. The result is
local to that comparison. A local branch called `develop` can be ahead of
the remote. For a squash, check the PR's merge commit against the fetched
destination with `git merge-base --is-ancestor MERGE_SHA origin/develop`.
A zero exit status confirms inclusion in that history. Deployment requires
its own release record. A private study can finish with a local commit.

1. Check **local work** first. Each registered checkout shows its path,
   branch or detached commit, and count of changed or untracked paths.
   Ignored files are outside the count. Look for the same path edited in
   several worktrees. JSON includes all changed paths. A branch
   without a checkout has no working files to inspect. Missing or inaccessible
   checkouts make the report incomplete.
2. Check **history** against the named target. Ahead and behind count commits.
   Two different histories can have the same committed tree. Neither ancestry
   nor equal contents establish that a checkout can be removed.
3. Check [claims](#coordinate-concurrent-edits). The report reads the selected
   checkout's store, shared only when configured. A claim can point to a TODO.
   Incoming changes that touch claimed paths flag those claims for review.
   Confirm responsibility with the owner if claims are missing or out of date.
4. Add `--theirs` for **one incoming commit**. The report lists paths changed
   on both sides since their merge base and incoming paths touched by local
   edits in each checkout. Path overlap is a reason to look closer. Only
   committed snapshots enter the two merge previews. Git can flag a text
   conflict that [record comparison](#share-findings-and-preview-metadata-merges)
   resolves, or accept a text merge that would duplicate an identifier.
   Review either kind of conflict. Test the combined result independently.

Use Git 2.38+ for `git merge-tree --write-tree`. Git can write unreferenced
objects and run configured merge drivers. The command leaves refs, working
files and the index in place. It does not fetch, enable drivers, merge branches
or remove worktrees. Check remote freshness separately. Exit 1 means an error
or incomplete inspection, 2 means either preview found conflicts, and 0 means
the requested inspection completed without reported conflicts. A count of
dirty paths alone does not change the exit code.

**For coordination tools**, keep the JSON local. It contains machine paths,
branch names and claim owners. Read the target and incoming commit IDs again
after each integration. Use the owning repository's TODO for durable checks
and receipts. Keep scheduling, reservations and discussion in the coordinating
tool. Regenerate the report from Git instead of saving a second branch list
in `canopy.json`.

## Coordinate Concurrent Edits

```bash
canopytag work check src/auth
canopytag work claim --path src/auth --summary "Repair token refresh" --ttl 2h --owner codex --session thread-123
canopytag work list --owner codex
canopytag work renew AW-... --ttl 2h --owner codex --session thread-123
canopytag work release AW-... --note "Focused tests passing" --owner codex --session thread-123
```

Claims are local, advisory, and expiring. They live in the git-ignored
`canopytag/.active_work.json`, may link to a file or project TODO with
`--todo-id` (add `--todo-file` or `--todo-project` when the ID repeats), and never edit `canopy.json` or complete the TODO. Use a persistent
`in_progress` TODO or lifecycle/status metadata for unfinished repository work;
use `work` for who is editing a path now.

Active claims complement the heatmap without changing it: claims are declared
current intent, while analytics are observed recent activity.

Mutation commands require an owner from `--owner`, `CANOPYTAG_AGENT_NAME`, or
`MCP_CLIENT_NAME`; use a per-task session when agents can share an owner name.
Expired claims must be claimed again so conflicts are rechecked. End planned
directory paths with `/`. Local released/expired history is retained for seven
days, up to 500 records.

Release existing checkout-local claims before enabling or disabling the
shared store. Use `git config --local canopytag.sharedWork true` to share claims
across linked worktrees of the current repository. Set it to `false` to use
checkout-local claims again.
For a managed checkout with read-only Git internals, set
`CANOPYTAG_COORDINATION_DIR` to the same absolute, writable directory in each
participating session. Choose an ignored directory or a location outside the
checkout. This selects both the shared claims store and the live inbox.

## Share Findings And Preview Metadata Merges

```bash
canopytag comments add --live --file src/auth/token.ts --type finding \
  --text "The refresh test uses a fixed clock" --agent-name codex --operation-id refresh-clock
canopytag comments inbox --file src/auth/token.ts
canopytag comments promote <artifact-id>
canopytag merge --preview --theirs feature/auth --ours HEAD
canopytag merge --preview --theirs feature/auth --format json --write ../metadata-candidate
```

Each live submission stores an immutable, attributed observation in the Git
common directory. Reuse the same operation ID and submission fields when
retrying. Inbox results identify the source commit and show whether the
current checkout has matching, changed, or missing file contents, and whether
the observation is pending, promoted, or archived there. Matching
uses the exact file bytes, including line endings. Promotion checks them
again and writes the comment to the selected checkout's `canopy.json`.
Retrying promotion in a checkout that already carries the comment returns
the same comment, including when it has been archived.

MCP clients can use `canopytag_submit_live_comment`,
`canopytag_comment_inbox`, and `canopytag_promote_live_comment`.
Linked worktrees share the same inbox. Separate clones have their own
inboxes. Review promoted records through the repo's normal Git workflow.

The merge preview compares committed versions of `canopy.json`,
`agent_manifest.json`, and `canopy_archive.json`. It finds the Git merge base
automatically. Use `--base <ref>` to supply an explicit ancestor. Preview
leaves the working tree and index untouched. Conflicts identify the record or
field and the preview prints the three commits for inspecting its values.
An eligible `--write` exports a candidate into a new directory for inspection
during an ordinary Git merge.
Exit 2 means records need review. Exit 1 means the command could not run.

[TODO tickets](#number-todos-across-worktrees) use a shared counter in the
issuing clone. Projects, receipts, comments and Activity entries still use
independent IDs. Use the full ID in `Tracks:` and `Closes:` lines. `doctor`
and `merge --preview` report collisions. Older records made
before this rule may hold the earlier 20-character form; `doctor` reports each
one as `legacy-record-id` with the 10-character form to rename it to, and an
error when another record already has that form.

### Merge Metadata Record By Record

Two branches that each wrote CanopyTag metadata used to conflict on the same
lines: the Activity list's tail in `agent_manifest.json`, and a timestamp at
the top of `canopy.json`. The timestamp is gone: `last_modified_at` is no
longer written, and the next write drops it from older files. For the
Activity tail, register the merge preview's rules as a Git merge driver:

```bash
canopytag setup merge-driver --dry-run    # print what it would write
canopytag setup merge-driver              # this clone: .git/config and .git/info/attributes
canopytag setup merge-driver --shared     # write .gitattributes instead, to commit
canopytag setup merge-driver --remove     # undo setup: config and .git/info/attributes
canopytag setup merge-driver --remove --shared   # undo setup --shared: config and .gitattributes
```

Setup is opt-in: it is the only CanopyTag command that writes Git config or
attributes. It sets `merge.canopytag.driver` to run the Node and CanopyTag that
ran it, at whatever branch that checkout has out, so run it from a stable
install rather than a worktree you will delete or switch. If the driver cannot
run, the registered command falls back to Git's line merge, and `doctor`
reports the missing paths. Linked worktrees share the clone's config and
`info/attributes`, so once per clone is enough. Without the config, Git falls
back to its line merge, so a committed `.gitattributes` is safe for clones
that never run setup.

During a merge, the driver merges `canopy.json` and `agent_manifest.json`
record by record, keeping each branch's new Activity entries together. When
records truly conflict, it lists the conflicting records and the merge stops
as usual. The file then holds Git's line merge, usually with conflict
markers. When the line merge itself was clean, for example the same ID added
on two cards, fix the listed records before `git add` even without markers.
Git does not pass `-X ours` or `-X theirs` to a merge driver, and a Git
host's merge button never runs local drivers.

### When a pull request reports metadata conflicts

A local merge driver runs in the clone that configured it. GitHub evaluates
the pull request separately. Two agents can write safely in different
worktrees and still see a hosted conflict. Checkout locks serialize writes
to the same metadata file. Shared claims advertise intent. Neither changes
the commit graph.

A clean text merge can still contain the same file path twice in one JSON
object. A typical reader keeps only the last value. CanopyTag stops when a
shared metadata document contains a repeated key and reports both line
numbers. Identical keys in separate objects are fine. Check the actual merged
candidate with `canopytag doctor`, even if the hosting service shows no
conflict. Use `canopytag merge --preview` on the original parents to compare
their records. Keep both contributions in a single file card and verify the
result again before committing. A missing conflict marker does not establish
that both contributions survived.

On the PR's own branch, start with a clean checkout and fetch the destination.
Replace `origin/develop` with the actual destination if different.

```sh
git fetch origin
git check-attr merge -- canopytag/canopy.json canopytag/agent_manifest.json
git config --get merge.canopytag.driver
canopytag merge --preview --theirs origin/develop
```

Check for `merge: canopytag` on both files and a working driver command.
If the preview is clean and you own the branch, merge the destination
locally, inspect the combined diff, run the relevant tests and push the PR
branch normally. Verify the remote head and the PR status again. A preview
only compares metadata. Source conflicts, conflicting edits and duplicate IDs
still require review. Preserve both records when the same old ID names
different work and check every reference before assigning a replacement.

## Review screenshots locally

[Shots](../tools/shots/README.md) is a separate utility. Run these from the
CanopyTag checkout with the app running and Playwright Chromium installed.
Use `--file capture.png` to copy an existing screenshot into a review.

```sh
npm run shots -- capture --subject welcome --label Desktop --wait-for h1
npm run shots -- capture --subject welcome --label Phone --viewport mobile --wait-for h1
npm run shots -- gallery welcome
npm run shots -- list welcome
npm run shots -- keep SHOT_ID --reason "Evidence for the layout decision"
npm run shots -- finish welcome
npm run shots -- clean --dry-run
```

Open the HTML path printed by `gallery`. Each review stays open until you
finish it. Only `clean --apply` removes expired, unchanged managed files.
[Storage and retention](repo-local-data.md#local-screenshots).

## Install Agent Hooks

```bash
canopytag mcp --repo /path/to/repo
canopytag hook install
```

MCP exposes `canopytag_active_work`, `canopytag_claim_work`,
`canopytag_renew_work`, and `canopytag_release_work` for the same check-in and
check-out loop. `mcp` writes project-local MCP config. `hook install` is Claude Code-specific
and records recent read/edit/search heat in `canopytag/.analytics.json`.

For public repos, review or keep local the generated `.mcp.json` and
`.claude/settings.json`; both may contain absolute paths from your machine. See
[repo-local data hygiene](./repo-local-data.md) for the shared vs local file
boundary.

## Check Before Publishing

```bash
canopytag publish-check                     # commits ahead of upstream + working tree
canopytag publish-check --base origin/main  # explicit base
canopytag publish-check --tree              # audit tracked text on disk
```

Keep private names in `canopytag/private-terms.local.txt`: one term per line,
case-insensitive, `/pattern/` for a regular expression, `#` for comments. The
check keeps a list inside the repository out of Git and refuses a tracked one.
Set `CANOPYTAG_PRIVATE_TERMS` to share one list across several repositories.
The default check reads each outgoing commit and message separately. It
compares each merge with its first parent and scans incoming commits too.
It checks staged and unstaged additions separately, plus unignored new files.
New paths count even for renames, empty files and binary assets.
If you remove a private name after staging it, check the index
again before committing. A later cleanup commit leaves earlier text in history.

`--tree` checks tracked paths and their current text on disk. Use both
modes before sharing a public checkout. For whole files (the tree audit and
new files), the check skips files larger than 2 MiB and files containing NUL
bytes. Review binary contents, large files and any sensitive details
outside your term list separately. Results can include matching text, so keep
the report local.

Exit codes are 0 for no matches, 1 for matches and 2 if the check could
not run.
