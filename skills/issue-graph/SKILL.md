---
name: issue-graph
description: "Open the Issue Graph, a project's issues as a dependency graph in a local web app, and carry out a changeset exported from it. Fetches the issues read-only (GitHub through the user's gh, or any tracker through a producer), serves the app on localhost and gives the link. Also answers in text from the same fetch. Use when asked to 'open the issue graph', 'show the issues as a graph', 'show the workstreams' or 'the roadmap', refresh it, 'apply this changeset', or 'what's the dependency order', 'what can be built now', 'what's the critical path', 'what is a Draft holding up'."
argument-hint: "[open | apply <changeset>]"
---

# The Issue Graph

A local web app that reads a project's issues from a file and shows their graph; edits made in it come back as a changeset for you to carry out. The app knows no tracker: a producer writes its input. For GitHub, the plugin ships one (`recipes/github/`), which reads the issues with the user's own `gh` login, read-only.

**Where things are.** The app is this plugin's own copy, at `${CLAUDE_PLUGIN_ROOT}`; `$IG` below stands for that path (write it out in full in each command: shell variables don't carry between commands). Run every command from the **project's root**, so `gh` sees the project's repository. **Nothing goes into the project:** its snapshot lives in the plugin's own data folder, `${CLAUDE_PLUGIN_DATA}`, in a folder of the project's own that `where` prints (step 2); `$P` below stands for that folder (write it out in full too). Worktrees of one repository share it, and so one snapshot.

**The project's own conventions come first.** If the project has a note at `.claude/issue-graph/project.md`, read it before anything else: it gives the project's fetch options, the body a new item starts from, and how a changeset's ops are carried out there (its own tools, in place of the raw `gh` commands below). Where it says something, it wins over this page.

## Open the graph

1. **Install, once per plugin version** (if `$IG/node_modules` is missing): `npm ci --prefix "$IG"`. It needs Node 24.15 or later, and runs no install scripts.
2. **Find the project's folder:** `node "$IG/src/cli/main.ts" where "${CLAUDE_PLUGIN_DATA}"` prints it, `…/github/<owner>/<name>` for the repository `gh` sees from here. That's `$P`.
3. **Fetch** the issues into `$P/input.json`, with the project note's options (none, if it gives none):
    ```
    node "$IG/recipes/github/fetch.ts" --out "$P/input.json" [the note's options]
    ```
    About 15 s for 300 issues; progress goes to stderr. It prints counts only (issues open and closed, statuses, fields, people), never titles or bodies, and writes the file only if it's valid. Quote its summary. A failure is one line (`gh` not signed in, a status or field that doesn't exist); say it and stop. The options are in [producing-input.md](../../docs/producing-input.md). Another tracker: write the input with a producer of its own, following the same page, then go on from step 4.
4. **Validate:** `node "$IG/src/cli/main.ts" validate "$P/input.json"` prints one line, the items and statuses counted.
5. **Serve:** a server already up is reused only if it serves _this_ project's file (each repository has its own, and a server reads the one it was started with). Compare the `asOf` it serves with the one just written (5181 is the default port; use the one a server of this session gave):
    ```
    node -e "fetch('http://127.0.0.1:5181/data/input.json').then(r=>r.json()).then(d=>console.log(d.source.asOf===require(process.argv[1]).source.asOf?'same':'other')).catch(()=>console.log('none'))" "$P/input.json"
    ```
    `same`: reuse it, since the page reads the file on every load. `other` or `none`: start the server in the background, pointing it at the project's file with `ISSUE_GRAPH_INPUT`:
    ```
    ISSUE_GRAPH_INPUT="$P/input.json" npm run --prefix "$IG" serve
    ```
    (In PowerShell: `$env:ISSUE_GRAPH_INPUT = "$P\input.json"; npm run --prefix "$IG" serve`.) It builds, then serves on 127.0.0.1:5181; wait for its output's `Local:` line, which gives the port: if 5181 is taken, Vite moves to the next free one. Add `-- --port <n>` to ask for another.
6. **Give the link:** `http://127.0.0.1:<port>/`. A reload after a new fetch shows the new snapshot. The server runs until it's stopped.

To refresh, fetch again (step 3) and reload the page.

## Read the page

- **The graph** runs left to right, from what must finish first to what waits. It opens with the top-level items as cards; a parent's ▸ opens it into a box of its children, ▾ closes it. Expand all, Collapse all and Reset View are in the bar; what's open is remembered in the browser, per source.
- **Cards:** the item's key, its state chip (Ready, In progress, Waiting, Done, or a not-startable status under its own name, such as a Draft), its title and, on a parent, a bar of its leaves' states and how many children it holds.
- **Links:** an arrow is a blocked-by link, drawn between what's visible: a link to a child inside a closed box is drawn to the box, and several links between the same two cards merge into one with a count. A **dashed** arrow crosses parents. Hover an arrow for who blocks whom.
- **Click a card** to trace it: what it waits on outlined in the accent, what waits on it in ink, the rest faded; waits it inherits through its parents count. The panel then shows its fields, where it sits, its blockers, what it blocks, the waits it inherits, its children and its link. Escape clears it.
- **Search** by key or title; picking a match opens its boxes and selects it. **Highlight** lights Ready, the Longest chain, or the not-startable items holding work up. **Done** shows closed items too.
- **Filters**, in the row under the bar, come from the input itself: Under (a parent's subtree), Type, Status (grouped open, active, closed), each select field, date and number ranges, milestones, labels, assignees and authors, each with a "No …" option. Picks are or-ed within a filter and and-ed across them; what they don't keep is hidden, a parent holding a match stays (quieter), and a closed box says "n match". They're remembered per source; Clear filters or Reset View drops them.
- **The panel**, with nothing selected, lists what's ready, in flight, the longest chain, what's holding work up, cycles and the checks, each item a chip that jumps to it. It floats at the right on a wide window and sits below the graph under 900px.
- **The header** says when the snapshot was taken, warning past a day; Open file…, Paste… or a file dropped on the page loads another input.

## Edit and export

- **Select a card** and edit in the panel: the title (Edit, then Enter), the body (Markdown, with a Preview), the parent (Change parent, or Move to the top level) and the blockers (× to remove, the picker to add). Or **drag a link** on the graph: from the small dot on a card's right edge (it shows on hover) to the card it blocks; a link to itself, one already there or one that would make a cycle is refused, saying why. **New item…** in the bar makes a new item (`new:1`, …) under the selection, its body the input's `profile.newItemBody`. Status and fields aren't editable.
- **Edits are pending, not written:** the graph and the analysis show them at once ("Edited" and "New" chips, added links dotted blue with a +, removed ones faint; a closed box says "n edited"). Undo and Redo (Ctrl+Z) step back; **Changes (n)** lists each, with its own undo, the errors that block export and the warnings that don't. They're kept in the browser per source and survive a reload.
- **Export:** Copy changeset (or Download) in the Changes tab, then paste it into a session and ask to apply it (below). Once it's applied and the graph refetched, **Clear exported edits**; **Discard all…** drops everything.

## Apply a changeset

Follow [applying-changesets.md](../../docs/applying-changesets.md): validate it (`node "$IG/src/cli/main.ts" validate <file>`), check its `source` names this project, fetch each touched issue and flag what changed since, show the plan and diffs, and **write nothing before the user's go-ahead**; then apply in its order, stop at the first failure, and refetch. Carry each op out with the project note's commands where it gives them (a project's own helper keeps its own guards, such as a shallower nesting than the tracker's). Otherwise, on GitHub, with that page's mutations through `gh api graphql` (`createIssue`, `updateIssue`, `addSubIssue` with `replaceParent`, `removeSubIssue`, `addBlockedBy`, `removeBlockedBy`); `gh issue edit <n> --title T` and `--body-file F` do the titles and bodies too.

A `new:n` names the issue its `create` made. After the last op, fetch again.

## Answer a question in text

Fetch (steps 1 to 4 of _Open the graph_), then:

```
node "$IG/src/cli/main.ts" report "$P/input.json"                 # every section
node "$IG/src/cli/main.ts" report --only ready "$P/input.json"    # one: states, ready, critical, stalled, cycles, checks
```

Each section is `key [Status] title` lines under its heading, `(under W › E)` saying where an item sits, so quote them: what's ready and in flight (sorted by the profile's sort field), the critical path, the not-startable items holding work up (most first), cycles and the checks. What each means: [analysis.md](../../.claude/rules/analysis.md).
