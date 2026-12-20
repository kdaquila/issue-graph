---
paths:
    - "src/plan/**"
    - "skills/plan/**"
    - "tests/plan.test.ts"
    - "tests/plan-page.test.ts"
    - "vite.config.ts"
---

# Session plans

An agent's own plan for a piece of work, as a graph of steps it updates as it works, which the page follows live (#1). How an agent uses it is the plugin's second skill, [skills/plan/SKILL.md](../../skills/plan/SKILL.md); this rule holds what to keep when changing it.

- **A plan is an `issue-graph/input@2.0` document,** so every reader takes it as it is: the validator, `analyse`, `report`, `check` and the page. Its steps are items (`id` and `key` the step's id, `title`, `body` its notes, `parent` for a sub-step, `blockedBy` what it comes after); `source.kind` is `plan`, `source.name` the file's stem (so the page remembers each plan's view on its own), `source.asOf` the last change and `source.producer` `issue-graph plan`. What a plan adds sits in `ext.plan`: `title`, `session`, `createdAt` and `links` (`rel` issue or pr, `label`, `url`: any tracker's), checked by `PlanExt` in `src/plan/plan.ts`. No schema change.
- **The tracker's eight statuses,** in `PLAN_STATUSES`, plain labels with only a category: Draft, Backlog and Todo (open), In progress and In review (active), Done, Not planned and Duplicate (closed). Nothing is derived from them (#8): no ready, waiting or not ready. No Blocked: what a step waits on is its links. What each means to an agent, which the plan skill tells it:
    - **Draft:** a stub. Mentioned by the user or the agent, not fleshed out yet.
    - **Backlog:** has real substance, written, but not yet approved for building.
    - **Todo:** the queue: approved, not started.
    - **In progress:** being built.
    - **In review:** the main work is done and the agent's code review is running: finalising the PR and getting it ready to merge (not "waiting for the user's look").
    - **Done:** done.
    - **Not planned:** the step was dropped.
    - **Duplicate:** a duplicate of another step.
- **`src/plan/`, not `src/core/`:** the core names no status ([schema.md](schema.md)), and a plan's are fixed. `plan.ts` is pure (each change returns the new plan or its problems; `checkPlan` is the validator, a plan's extras and none of the analysis' errors), `cli.ts` reads and writes files, `serve.ts` is the server's middleware.
- **The command line,** `issue-graph plan` (registered in `src/cli/main.ts`): `init [<file>] --title … [--issue …] [--pr …] [--session …] [--dir …]` prints the new plan's path and never overwrites one; `add`, `status` (several ids, comma-separated), `note` (appends a paragraph), `edit` (`--after` replaces the list, `--top` moves to the top level), `link` (replaces the link of the same kind) and `show`. A change runs under `<file>.lock` (made with `wx`; waited for up to 5 s; one older than 10 s is a crashed command's and taken over), reads the file, applies the change, stamps `asOf`, checks it, and writes a temporary file renamed over the plan, retried briefly when Windows refuses a rename over a file being read. A refused change prints `refused, n problems; the file is unchanged` and each problem as a path and a sentence, and exits 1. Each change answers with one line on where the plan stands: its steps counted by status, in the statuses' order (`6 steps: 3 Todo, 2 In progress, 1 Done.`).
- **Files:** `init` names a plan `<key>-<session>.json` from its issue's label (`#397` gives `397`) or, with no issue, a slug of its title (lower case, dashes, at most 40 characters cut at a dash); the session defaults to the start time in UTC, `YYYYMMDD-HHMM`. They go in the folder `--dir` names: the skill names the project's `plans/` in the plugin's data folder (`issue-graph where`, [plugin.md](plugin.md)); with no `--dir`, `.data/plans/` beside the app, never the folder the command runs in.
- **The server only serves files** ([stack.md](stack.md)): `GET /data/plans/` lists the folder's `*.json` files, newest first (`{ "plans": [{ "file", "modified" }] }`), and `GET /data/plans/<name>.json` serves one, read on every request, `no-store`. Names are letters, digits, `.`, `_` and `-` only, so nothing outside the folder is reachable; any other method is refused (405). The folder is `ISSUE_GRAPH_PLANS` (relative to `INIT_CWD`, the folder npm was run from), else `plans/` beside the input (the file `ISSUE_GRAPH_INPUT` names, or `.data/input.json`).
- **The page** opens a plan by `?plan=<file>`; **Showing**, in the header, switches between the issues and the server's plans (its list read again each time it opens), and is shown only when there's a plan. A plan is read every 2 s (`POLL_MS`; `App` takes `pollMs`) and, when its text has changed, goes through `refresh` in the store: the edited input is derived again, and what's open (plus any step that's become a parent), the selection (while its step is there), the filters, highlight, panel and zoom (no focus request) are kept. A copy that doesn't parse or validate is refused with an alert under the header, and the last good one stays until a good one comes. A plan's first view, before any is remembered, is every box open and Done shown. The header gives the plan's title, its links, and "updated … ago", ticking every 30 s and warning after 15 minutes without a change (`PLAN_STALE_MS`). Active cards (In progress and In review) are ringed in the active blue (`.plan .card.c-active`). Only plans are followed live: a tracker's snapshot changes when it's fetched again.

## Why and sources

- The goal, a local file rather than a tracker, one plan per session kept as a record, the tracker's statuses with no Blocked, optional tracker-agnostic links, the file's name, and a live page with a server that only serves files: the owner, 2026-12-19 (#1).
- GitHub's statuses, checked as #1 asks (docs.github.com, "About issue statuses", and the changelog of 2026-11-23, "Issue statuses and repository boards are in public preview", read 2026-12-19): GitHub's issue statuses are Backlog, Todo, In progress, In review, Done, Not planned and Duplicate (Done, Not planned and Duplicate are the closing reasons completed, not_planned and duplicate). **Draft isn't one of GitHub's:** it's open-grand-piano's own, kept here as #1 settles the eight.
- Settled while building (#1, 2026-12-19, the agent's calls in batch mode):
    - The plan's title and links in `ext.plan`, over a new optional key in `source` (input@1.1): a plan stays a plain `input@1.0`, as #1's acceptance asks, and nothing else in the app needs them.
    - Backlog not startable in a plan, unlike open-grand-piano's snapshot (where it's startable): #1 has Backlog hold ideas the user mentioned but hasn't queued, so an agent shouldn't be offered one as ready. (Retired with `startable` by #8, below.)
    - The plan's file named on every command (`plan add <plan> <id> …`), over #1's `plan add <id>` with an implied current plan: an agent's shell keeps no state between commands, and a "current plan" pointer file would be shared by every session in the project, the thing one plan per session avoids.
    - `--issue` and `--pr` (each `label=URL` or a bare URL) over #1's `--serves label=url`: the page shows an issue and a PR, and the two are told apart by kind.
    - `edit` and `show` beyond #1's list: a plan changes shape as the work goes (a step moved, a link added), and `show` lets an agent quote it without reading JSON.
    - A lock per plan, over none: an agent may run two commands at once, and without it one's change would be lost (the atomic rename stops a torn file, not a lost update).
    - A refused change also covers the analysis' errors (a cycle, a step after its own parent or sub-step), not only the validator's: a plan nobody can finish isn't a plan.
    - Polling every 2 s with the whole file, over the server pushing changes (Server-Sent Events or Vite's HMR channel): the server only serves files, and a plan is a few kilobytes. A browser can't watch a file over HTTP without the server's help, so polling it is.
    - The plans folder beside the input by default (`plans/` next to `ISSUE_GRAPH_INPUT`'s file), over a second required variable: the `issue-graph` skill's server already points at the project's `input.json`, so it serves the plans with no change. (#10 moved both from the project's `.issue-graph/` to the plugin's data folder, [plugin.md](plugin.md).)
    - Only plans are followed live, not the issues' snapshot: a snapshot changes when it's fetched again, and its pending edits are marked against the snapshot they were made on.
    - Editing stays on for a plan: it's the same page, and an exported changeset names its ops plainly, but a plan is meant to be changed through the command line.
    - Stale after 15 minutes: steps of an agent's work rarely take longer without a status or a note changing, and a day (the snapshot's threshold) would hide a stopped session.
    - The plugin's version isn't bumped in this change: [plugin.md](plugin.md) bumps it when releasing, and the coordinator tags.
- **No derived states in a plan (#8; the owner, 2026-12-19, #6 section 1, and #8's spec):** `startable` dropped from `PLAN_STATUSES`, and a change's line counts the steps by status instead of naming what's ready and in progress. **What each status means** (the list above, in the plan skill too, replacing its old _In review_, "a step done but awaiting the user's look"): the owner, 2026-12-19, in a comment on kdaquila/issue-graph#8. Settled while building (#8, the agent's calls in batch mode):
    - The line counts every step, parents too, over only the leaves (as the old "closed of all leaves" did): a plan's parent's status is set by the agent like any other step's, so it's a step to count, and the count then matches `plan show`'s lines.
    - The ring marks both active statuses, In progress and In review, over In progress alone: In review is the agent's review running, still the session's work now, and the category is all the page reads.
    - The plan skill's _Finish_ asks for every step Done, Not planned or Duplicate, no longer In review: with In review now the agent's own review, a step leaves it once the review's fixes are in.
