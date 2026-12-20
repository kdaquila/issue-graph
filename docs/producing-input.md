# Producing an input

Issue Graph reads one file, an `issue-graph/input@1` document, and knows no tracker. Something else, a _producer_, reads the tracker and writes that file. This page is the producer's contract, for any tracker, then the notes for GitHub, whose producer ships in `recipes/github/`.

## The contract

1. **Write the input file:** `.data/input.json` beside the app (git-ignored), or any file the server is started with as `ISSUE_GRAPH_INPUT` (the plugin's skill keeps each repository's in the plugin's own data folder, never in the project). The local server reads it on every request, so a reload shows a new file. The formal definition is [schema/input.schema.json](../schema/input.schema.json), generated from [schema/input.ts](../schema/input.ts), whose descriptions say what each key means.
2. **Take one snapshot, whole.** Every refresh is a full read; there are no deltas. Set `source.asOf` to the moment the read began, so anything changed during or after it reads as newer than the snapshot.
3. **Keep the tracker's ids,** as strings. Readable ids (an issue's number, a status's name in lower case) make a changeset easier to check by eye; anything the write-back needs and the core has no key for (GitHub's node ids) goes in an `ext` bag under the tracker's namespace.
4. **Map every status to a category:** `open` (not started), `active` (being worked on) or `closed` (done, or won't be), in the tracker's own order. Mark the statuses whose items aren't ready to be worked on `startable: false` (a Draft, a "needs spec"). A tracker with no statuses gets two, open and closed.
5. **Include every item an included item points at:** its parent and its blockers, closed ones and ones from other projects too. A reference you can't read is left out, and said so in your summary. Children and "blocks" are derived, never stored.
6. **Report the tracker's limits** in `source.limits` (nesting depth, children per item, links per item), and put the project's own conventions in `profile` (the depth it keeps to, the select field that sorts lists, the body a new item starts from).
7. **Validate before you hand it over:** `npm run issue-graph -- validate <file>`, from the app's folder (or `node <app>/src/cli/main.ts validate <file>` from anywhere). It prints a one-line summary, or each problem as `$.path: sentence`.
8. **Print counts, never the data.** Titles and bodies can be private; a summary of how many of each is enough to check the read against the tracker.

## GitHub

`npm run fetch:github -- [options]`, from the app's folder, or `node <app>/recipes/github/fetch.ts [options]` from anywhere (run it from the project's own folder to let `gh` pick the repository). It reads through `gh api graphql` with the user's own `gh` login, read-only, validates what it built, and writes it only if it's valid.

| Option                     | What it does                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `--repo owner/name`        | The repository; default, the one `gh` sees from the current folder.                            |
| `--out <file>`             | Where to write; default `.data/input.json` beside the app.                                     |
| `--not-startable <status>` | A status whose issues aren't ready to work on (repeatable); refused if there's no such status. |
| `--max-depth <n>`          | The profile's nesting convention.                                                              |
| `--sort-field <field>`     | The single-select issue field whose option order sorts lists (refused if it's not one).        |
| `--new-item-body <file>`   | The body a new issue starts from, such as the headings of the repository's issue template.     |

What it reads, and how it maps it:

- **Statuses:** the repository's native statuses (`planningStatuses`), in order, by category: `backlog` and `planned` are open, `started` is active, `completed`, `not_planned` and `duplicate` are closed. Without native statuses, Open and Closed. An issue with no status gets one inferred from its state and its close reason (closed as not planned: the Not planned status), marked `ext.github.statusInferred`, and counted in the summary.
- **Types and issue fields:** the issue types, and the issue fields of all five kinds (single and multi select, date, number, text), select options in their defined order with their colours.
- **Labels, assignable users and milestones,** all pages. People's ids are their logins; labels' are their names; milestones' their numbers.
- **Every issue, open and closed,** 50 a page, with its status, type, field values, labels, assignees, milestone, author, parent, sub-issues (for each one's `rank`), blockers, body, dates and node id (`ext.github.nodeId`); then any issue they point at in another repository, by node id, with its id `owner/name#n` (its labels and milestone left out: they belong to its own repository).
- **The limits:** GitHub's, 8 levels, 100 sub-issues per parent and 50 links each way. An issue with more of anything than one read takes (100 labels, 20 assignees, 50 field values) stops the run, rather than write a partial graph.

It prints the counts (issues open and closed, as `gh issue list --state open` and `--state closed` count them; issues from elsewhere; statuses, types, fields, labels, people, milestones) and the file's size, and nothing of the issues themselves.
