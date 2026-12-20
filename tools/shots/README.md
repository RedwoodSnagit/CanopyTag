# Shots

Capture a page, compare screenshots offline and keep the ones that explain
a decision. People and agents working in the same checkout share one local
collection. You can use it in a project without CanopyTag metadata.

## Run a review

From the CanopyTag checkout, run `npm ci` and `npx playwright install chromium`.
Use `node tools/shots/cli.mjs` or `npm run shots --` in place of `shots` below.
To use the short command from any project, run `npm link` **inside
`tools/shots/`** once. Keep the source checkout in place. On Windows,
`shots.cmd` also works. To remove the link, run `npm unlink -g @canopytag/shots`.

Start the page you want to check. For CanopyTag, use `npm run dev` in another
terminal. Capture the initial state, change the page, then capture it again.

```sh
shots capture --subject welcome --label Before --wait-for h1
shots capture --subject welcome --label After --wait-for h1 --note "Check the spacing below the logo."
shots capture --subject welcome --label Phone --viewport mobile --wait-for h1
shots gallery welcome
```

Open the printed HTML path. Screenshots appear in capture order, grouped by
pixel dimensions. Click a preview for full size. **Save PNG** downloads a
separate copy. **Copy keep command** copies a command to run in the original
checkout. Edit the reason before running it. The report is a snapshot, so it
doesn't change when you keep a shot or finish a review.

```sh
shots list welcome
shots keep <shot-id> --reason "Reproduces the clipped button at 390 px"
shots finish welcome
shots clean --dry-run
shots clean --subject welcome --apply
```

## Capture options

- `--url` opens a fresh Chromium page. The fallback is `SHOTS_URL` and then
  `http://localhost:5180`. Specify the correct URL when changing projects.
  Use `--wait-for` with a selector that becomes visible when the view is
  ready. `--full-page` includes content below the fold.
- `--viewport` accepts `desktop` (1440 × 900), `mobile` (390 × 844) or a
  size like `1024x768`. Mobile changes the viewport only.
- For native apps or a browser session you already navigated, use the
  existing capture tool, then pass `--file path/to/screen.png` instead of
  browser options. Shots makes a copy. The input remains yours to manage.
- Choose a short subject for each review, such as `checkout-header`.
  Start with a letter or digit and use letters, digits, dots, underscores
  or hyphens. Labels and notes accept ordinary text.
- All commands accept `--json` and `--repo PATH`. The default is the current
  Git checkout, or the current directory outside Git. Linked worktrees have
  separate collections. The tool can run on its own with Node.js 20.19+
  and the files in this folder. Only browser capture needs Playwright
  and Chromium.

## Browse all reviews offline

Direct Playwright output, manual images and Shots share the same private
`~/Projects/Screenshots/Reviews/<project>/<subject>/` folders. Keep automated
test attachments and baselines in their usual test locations.

For a searchable list, copy the files inside [library](library/) into
`~/Projects/Screenshots/` once. Preserve any customized local templates.
After saving a review, run `python -B refresh.py` there with Python 3.11+
and open `index.html`. On Windows, double-click **Refresh list.cmd**.
Refresh after changes. The list links to local files and stays private.
Resolve missing or changed file warnings before relying on it. The list
is disposable. It never captures, imports or deletes images.

## Retention and recovery

| What you did | When cleanup can remove the managed copy |
| --- | --- |
| Captured or imported a PNG | 48 hours after capture or import |
| Added `--review` or generated a gallery | Protected while the review is open |
| Ran `finish` | 14 days later for the subject's open galleries and shots |
| Ran `keep` with a reason | Never |

Generating a gallery starts a review of **all** shots still present for the
subject, including previously finished shots. Kept shots stay kept. Use a
different subject for independent work. `finish` affects every open review
record for that subject. It leaves later unreviewed temporary captures alone.

`list` reports Git revision changes separately. A matching commit describes
the checkout at capture time. The page might come from a different build or
contain dynamic data. Imported images have unknown provenance. Revision
changes never trigger removal.

`clean` previews eligible items in the selected checkout. Only `--apply`
deletes files. There is no scheduled cleanup. Unknown files, linked files
and modified copies are preserved. A missing or changed candidate yields a
warning and a nonzero exit code. Check the reported ID against `list --json`.
An invalid index stops the operation. If a process crashed, verify no writer
is active before removing the empty `write.lock` directory shown in the error.

## Storage and migration

The visible library is `~/Projects/Screenshots`. Review images and offline
galleries go in `Reviews/<project>/<subject>/`. Ordinary Playwright files
can sit beside them. Shots manages only its own indexed copies. Leave
the generated `--shot-<id>` suffix intact. Keep `Records/` with `Reviews/`
when backing up. Records keeps a separate index for each resolved checkout
path. Checkouts with the same name can share a display folder. Use
`shots list --json` in the originating checkout to identify its own files.

An old `~/.canopytag/shots` index for that checkout stops the command to
prevent conflicting writes. Preserve the old index and files together.
Reconcile the paths, IDs, digests, review dates and keep reasons before
retiring a legacy store. Renaming the directory alone cannot convert the
old format. Read-only commands never create a missing store. A local keep
protects against cleanup only. Preserve irreplaceable material with the owner.

Galleries embed the pixels, labels, notes and revision information. Review
them before sharing. Only link reviewed evidence from shared task receipts.
Keep private paths, screenshots and notes out of public metadata.
