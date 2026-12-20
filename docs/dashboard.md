# CanopyTag dashboard and screen catalogue

**Classic opens by default.** Both layouts start in Explorer unless you request a specific tool. Choose **Settings → Try dashboard preview** to keep your place and add **Overview** at the end of the toolbar. In the preview, Explorer keeps its tree mounted while you visit other tools. **Classic** returns to the ordinary layout. The preview flag belongs to the current URL (`?dashboard=1`). It changes no local preference or repository record. Existing editors still save to the selected repository.

The [app](../src/frontend/App.tsx) shares the repository picker, data store, file editor and every original tool between layouts. Switching the layout keeps an active editor mounted. Switching tools can still unmount that editor. Finish an edit before navigating away. The [standalone workspace](feature-reviews.md) remains a separate, read-only entry point.

## Before changing the interface

Can someone learn something useful about a repository before they know
which question to ask? Start there. A task list assumes somebody has
already identified the work. A file with no task can still be the best
example, the governing source, a discarded experiment or the only clue
that two records disagree.

Try these two journeys in Classic and the preview. Record where the reader
loses their place, needs a hint or misses a control. The component list
alone cannot show whether the pieces still work together.

### Discover something without a task

1. Give a reader an unfamiliar folder. Withhold ticket numbers, feature
   names and direct links. Ask what belongs here and what they would read
   before changing it. Can they tell a file's purpose from its path,
   summary, inputs and outputs?
2. Follow a tag through **Responsibilities** and a typed relationship to a
   test, example or specification. Can they tell what governs the change,
   what implements it and where an earlier finding is recorded?
3. Return to the physical tree. Check the selected path, expanded branches
   and heat setting. Can they distinguish recent use from authority and
   annotation review? In a disposable fixture, check that an observation
   can stay on the file even if no TODO is created.

### Investigate known work

1. Choose **Try the Demo** and close the tour. Enable the preview. Expand a folder in Explorer and turn on heat bars. Select **Overview**, filter **Work** to P2 and search for `DT-001`. Read the file and task together.
2. Choose **Assess task**, try a guided review and close it. Choose **Open in Explorer**. Inspect the annotation and its related files. Return to **Overview**. Check the query, priority and selection.
3. Switch between **Questions** and **Decisions**. A question may have no answer. A completed task may have no decision. A decision needs a recorded human answer.
4. Choose **Files**. Filter by **No review date**. Open a file to check the modification date and review drift. The bulk index alone has insufficient Git history to judge freshness.
5. Try switching layouts with a file selected. Verify the path, assessment, comments, tags, TODOs and review controls in both layouts.

## How to read the overview

- **Work** starts with open and in-progress file and project tasks, ordered by priority. **All statuses** adds completed, deferred and dismissed work after active tasks. A paused parent can still have open work. Check execution readiness and claims in Projects. Project tasks appear once under the project, even when several files inherit them.
- **Questions** shows authored feature and project questions plus those on active tasks. **Decisions** shows explicit decision receipts with their words, author and date, including completed tasks still on the map. Use the archive for older tasks.
- A feature filter follows primary file assignments and explicit project feature IDs. It also finds tasks tagged with the feature ID and project tasks whose own paths or file references point to that feature. Feature questions show up to four suggested files using the same matching tags as Workspace. Check the source before treating a suggestion as evidence.
- Type `#tag` for an exact tag, or search by path, text, ticket or earlier ID. Terms combine. A priority or missing-date filter applies only to its list and clears when switching lists.
- The feature rail counts indexed paths. **All features** includes unassigned files. The projects rail includes active and paused projects. Each activity bar represents a recorded day and counts distinct files accessed. Missing days have no bar. The bars make no claim about quality or authorship.
- At narrower widths a selector replaces the feature rail. Projects and Analytics remain in the toolbar. On phones select a row to read details, then use **Back to results**. Overview retains its filters during navigation within this checkout. Switching repository discards that context.

## Capabilities to preserve

Each row names the owner of a user action and what would be lost if it disappeared. **Keep** means both layouts use the same implementation. **Optional** means the capability has an explicit entry point. **Evaluate** identifies an open design question. These are maintenance judgments. The [catalogue test](../src/frontend/lib/dashboard.test.ts) detects added, removed or renamed component files. It cannot prove behavior inside a component. Update this table and exercise affected actions when a control changes.

### Navigation and editing

| Component | Why it matters and how to check it | Direction |
| --- | --- | --- |
| [WelcomeScreen](../src/frontend/components/WelcomeScreen.tsx) | Browse folders, enter a path, inspect Git and map hints, or try the demo. Switch repositories and check that the previous selection clears. | Keep explicit checkout choice before editing. |
| [DemoOrientation](../src/frontend/components/DemoOrientation.tsx) | Launch, dismiss, suppress the automatic tour and reopen it from the demo header. | Keep the guided first visit optional. |
| [CanopyLogo](../src/frontend/components/CanopyLogo.tsx) | Find the app and its identity in both themes, even in a narrow toolbar. | Keep the small mark. |
| [ViewToggle](../src/frontend/components/ViewToggle.tsx) | Jump directly among Explorer, Table, Projects, Graph and Analytics. Check wrapping and current-view indication. | Keep all five first-level routes. Overview is additional. |
| [Settings](../src/frontend/components/Settings.tsx) | Inspect local author, font size, theme, legacy ratings, auto-archive and analytics switches. Check keyboard dismissal and the layout switch. | Keep preferences discoverable. Changing layout must leave these settings alone. |
| [RepositoryDashboard](../src/frontend/components/RepositoryDashboard.tsx) | Filter by feature and priority, search an old ID, inspect a source and related paths, assess the exact task and return to the same selection. | Evaluate whether this reduces wrong turns on unfamiliar work. |
| [FileTree](../src/frontend/components/FileTree.tsx) | Search physical paths, expand branches, see open counts, priority and optional heat, and reveal the selected file. | Keep physical location and work signals together. |
| [ResponsibilityTree](../src/frontend/components/ResponsibilityTree.tsx) | Filter by tag or path. Expand authored links across folders, follow a file and switch back to its position in the tree. | Keep alternate navigation and shared selection. |
| [DirectoryDetail](../src/frontend/components/DirectoryDetail.tsx) | Read directory file and open TODO counts. Edit its purpose and verify save feedback. | Keep folder-level context. |
| [FileDetail](../src/frontend/components/FileDetail.tsx) | Identify the exact path, title, kind, feature, lifecycle status and authority. Inspect project backlinks, inherited tasks and file-specific controls. | Keep the full editor and separate owner records. |
| [SummaryEditor](../src/frontend/components/SummaryEditor.tsx) | Read and change the file summary in place. Verify persistence on reselecting the file. | Keep the short explanation near the path. |
| [TagEditor](../src/frontend/components/TagEditor.tsx) | Add and remove reusable labels, change status, select the primary feature or create a new one. | Keep multiple tags per file independent of the feature. |
| [IoMetadataEditor](../src/frontend/components/IoMetadataEditor.tsx) | Expand inputs and outputs and edit individual entries. | Keep the boundary of a file explicit. |
| [RelatedFiles](../src/frontend/components/RelatedFiles.tsx) | Expand authored links, inspect type and closeness, and navigate to the other file. | Keep relationship meaning separate from import analysis. |

### Review and work

| Component | Why it matters and how to check it | Direction |
| --- | --- | --- |
| [Assessment](../src/frontend/components/Assessment.tsx) | Change file or task scope, compare files, surface conflicting answers, explore decisions, concerns, checks, scope and observations. Try each guided review and check holds, sources and refresh. | Keep. Overview opens this same assessment with the selected owner and task. |
| [ScoreDisplay](../src/frontend/components/ScoreDisplay.tsx) | Check file dates and explicitly mark annotations reviewed. Separately enable legacy ratings, change a dimension and check human review state. | Keep dates visible. Ratings remain optional while evidence review is evaluated. |
| [CommentList](../src/frontend/components/CommentList.tsx) | Add a typed observation with optional confidence, follow up on a file or project, archive or delete. Check source attribution survives the handoff. | Keep durable observations and the path to actionable work. |
| [TodoList](../src/frontend/components/TodoList.tsx) | Add tagged work with priority and difficulty. Check completion, dismissal, reopening, archive and delete as distinct operations. | Keep location and task identity together. |
| [TableView](../src/frontend/components/TableView.tsx) | Sort and filter files, expand TODOs, search tasks and aliases, include dismissed items, inspect optional Scores, and open Projects. In Activity inspect map comparisons, recency, staged changes, agreement, fixes, application and dismissal. | Keep dense comparison and explicit human review. Evaluate the duplicate Projects entrance only after measuring both routes. |
| [TodoArchive](../src/frontend/components/TodoArchive.tsx) | Find a ticket by ID, page through history and reopen the right owner's archived record. | Keep recovery distinct from deleting work. |
| [ProjectLane](../src/frontend/components/ProjectLane.tsx) | Filter projects, inspect state, edit context, and follow tasks to dependencies, readiness, claims, checks, risks, milestones, resources, files and execution graph. Switch between Repository and Workspace when configured. | Keep project ownership and execution details. |
| [GraphView](../src/frontend/components/GraphView.tsx) | Move from clusters to file focus or project execution. Compare color modes, inspect connections, pan, zoom, adjust layout and return to source. | Keep authored relationships and execution ordering distinct. |
| [AnalyticsView](../src/frontend/components/AnalyticsView.tsx) | Inspect hot files, daily counts, navigation trends and heat. Open a file from the activity view. Check disabled and empty states. | Keep agent behavior separate from trust. |

### Read-only workspace

| Component | Why it matters and how to check it | Direction |
| --- | --- | --- |
| [Workspace](../src/frontend/components/Workspace.tsx) | Switch owners, search paths and tasks, filter by location, project, priority and status, check parent state, see unavailable owners, refresh and follow review links back to tasks. | Keep cross-repository review read-only. Repository tools still require checkout selection. |
| [TopicReview](../src/frontend/components/TopicReview.tsx) | Compare authored matches with text suggestions. Inspect open questions, decisions, related paths, tags, owner guidance, notices and map-only results. | Keep provenance visible and navigation independent of custom guidance. |
| [FeatureReview](../src/frontend/components/FeatureReview.tsx) | Step through a guided action, inspect tasks, evidence, paths and impact, and compare data-driven examples when supplied. | Optional. A review must be useful without a custom guide. |
| [FeatureLandscape](../src/frontend/components/FeatureLandscape.tsx) | Gives the feature heading a consistent visual landmark using shared artwork. | Evaluate its height in feature reviews. The repository overview uses this space for work. |

For mutation checks, use a disposable fixture. A successful build, a screenshot and a catalogue entry each answer a different question. Confirm owner identity, saved values and return navigation independently.
