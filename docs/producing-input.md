# Producing an input

Issue Graph reads one file, an `issue-graph/input@2` document, and knows no tracker. Something else, a _producer_, reads the tracker and writes that file. This page is the producer's contract, for any tracker, then the notes for GitHub, whose producer ships in `recipes/github/` and which the app runs itself: a repository's page (`/<owner>/<name>`) needs nothing from this page.

## The contract

1. **Write the input file,** wherever suits (`.data/` beside the app is git-ignored), and start the server with `ISSUE_GRAPH_INPUT` naming it: `/` then shows that file. The local server reads it on every request, so a reload shows a new file; it never refreshes it. The formal definition is [schema/input.schema.json](../schema/input.schema.json), generated from [schema/input.ts](../schema/input.ts), whose descriptions say what each key means.
2. **Take one snapshot, whole.** Every refresh is a full read; there are no deltas. Set `source.asOf` to the moment the read began, so anything changed during or after it reads as newer than the snapshot.
3. **Keep the tracker's ids,** as strings. Readable ids (an issue's number, a status's name in lower case) make the file easier to check by eye; anything else of the tracker's that the core has no key for (GitHub's node ids) goes in an `ext` bag under the tracker's namespace.
4. **Map every status to a category:** `open` (not started), `active` (being worked on) or `closed` (done, or won't be), in the tracker's own order. That's all the app reads from a status: it shows each as the plain label it is, and works out nothing from its name. A tracker with no statuses gets two, open and closed.
5. **One project, and every item of it an included item points at:** its parent and its blockers, closed ones too. Children and "blocks" are derived, never stored. A link to something outside the project (an issue in another repository) isn't an item: record it on the item's `external` list (`rel` parent, child or blockedBy; `key`, such as `owner/repo#12`; `url`), which the page shows as text in the panel, never as a card or an arrow (since input@2.1). Say how many in your summary.
6. **Report the tracker's limits** in `source.limits` (nesting depth, children per item, links per item).
7. **Validate before you hand it over:** `npm run issue-graph -- validate <file>`, from the app's folder (or `node <app>/src/cli/main.ts validate <file>` from anywhere). It prints a one-line summary, or each problem as `$.path: sentence`.
8. **Print counts, never the data.** Titles and bodies can be private; a summary of how many of each is enough to check the read against the tracker.

## GitHub

The app's server reads a repository itself, with this same recipe, each time its page loads, into `.data/github/<owner>/<name>/input.json`. To read one on its own, for the CLI's `report` and `check` or another program: `npm run fetch:github -- [options]`, from the app's folder, or `node <app>/recipes/github/fetch.ts [options]` from anywhere (run it from the project's own folder to let `gh` pick the repository). It reads through `gh api graphql` with the user's own `gh` login, read-only, validates what it built, and writes it only if it's valid.

| Option              | What it does                                                        |
| ------------------- | ------------------------------------------------------------------- |
| `--repo owner/name` | The repository; default, the one `gh` sees from the current folder. |
| `--out <file>`      | Where to write; default `.data/input.json` beside the app.          |

What it reads, and how it maps it:

- **Statuses:** the repository's native statuses (`planningStatuses`), in order, by category: `backlog` and `planned` are open, `started` is active, `completed`, `not_planned` and `duplicate` are closed. GitHub's defaults are grouped into four (`recipes/github/statuses.ts`): Todo (Draft, Backlog, Todo), In Progress (In progress, In review), Done, and Cancelled (Not planned, Duplicate); any other keeps its own name. GitHub's own are kept in `ext.github` (`statuses` on each status, `status` on each issue). Without native statuses, Open and Closed. An issue with no status gets one inferred from its state and its close reason (closed as not planned: Cancelled), marked `ext.github.statusInferred`, and counted in the summary.
- **Types and issue fields:** the issue types, and the issue fields of all five kinds (single and multi select, date, number, text), select options in their defined order with their colours.
- **Labels, assignable users and milestones,** all pages. People's ids are their logins; labels' are their names; milestones' their numbers.
- **Every issue, open and closed,** 25 a page, with its status, type, field values, labels, assignees, milestone, author, parent, sub-issues (for each one's `rank`), blockers, body, dates and node id (`ext.github.nodeId`). **One repository at a time:** an issue in another repository that one of them points at (its parent, a sub-issue, a blocker) isn't fetched; the link to it is kept on the item's `external` list as `owner/name#n` with its URL, and an issue whose parent is elsewhere sits at the top level.
- **The limits:** GitHub's, 8 levels, 100 sub-issues per parent and 50 links each way. An issue with more of anything than one read takes (100 labels, 20 assignees, 50 field values) stops the run, rather than write a partial graph.

It prints the counts (issues open and closed, as `gh issue list --state open` and `--state closed` count them; statuses, types, fields, labels, people, milestones) and the file's size, then how many links to other repositories it kept as text, and nothing of the issues themselves.
