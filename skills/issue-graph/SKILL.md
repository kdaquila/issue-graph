---
name: issue-graph
description: "Open the Issue Graph, a project's issues as a dependency graph in a local web app, whose edits are exported as a changeset. Fetches the issues read-only (GitHub through the user's gh, or any tracker through a producer), serves the app on localhost and gives the link. Also answers in text from the same fetch. Use when asked to 'open the issue graph', 'show the issues as a graph', 'show the workstreams' or 'the roadmap', refresh it, or 'what's the dependency order', 'what's the critical path', 'are there any cycles'."
argument-hint: "[open]"
---

# The Issue Graph

A local web app that reads a project's issues from a file and shows their graph; edits made in it are exported as a changeset, which the user hands to an agent like any other request about issues. The app knows no tracker: a producer writes its input. For GitHub, the plugin ships one (`recipes/github/`), which reads the issues with the user's own `gh` login, read-only.

**Where things are.** The app is this plugin's own copy, at `${CLAUDE_PLUGIN_ROOT}`; `$IG` below stands for that path (write it out in full in each command: shell variables don't carry between commands). Run every command from the **project's root**, so `gh` sees the project's repository. **Nothing goes into the project:** its snapshot lives in the plugin's own data folder, `${CLAUDE_PLUGIN_DATA}`, in a folder of the project's own that `where` prints (step 2); `$P` below stands for that folder (write it out in full too). Worktrees of one repository share it, and so one snapshot.

## Open the graph

1. **Install, once per plugin version** (if `$IG/node_modules` is missing): `npm ci --prefix "$IG"`. It needs Node 24.15 or later, and runs no install scripts.
2. **Find the project's folder:** `node "$IG/src/cli/main.ts" where "${CLAUDE_PLUGIN_DATA}"` prints it, `…/github/<owner>/<name>` for the repository `gh` sees from here. That's `$P`.
3. **Fetch** the issues into `$P/input.json`:
    ```
    node "$IG/recipes/github/fetch.ts" --out "$P/input.json"
    ```
    About 15 s for 300 issues; progress goes to stderr. It prints counts only (issues open and closed, statuses, fields, people), never titles or bodies, and writes the file only if it's valid. It reads one repository: an issue in another repository that one points at isn't fetched, and the link is kept as text (counted in the summary). Quote its summary. A failure is one line (`gh` not signed in, a status or field that doesn't exist); say it and stop. The options are in [producing-input.md](../../docs/producing-input.md). Another tracker: write the input with a producer of its own, following the same page, then go on from step 4.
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

- **The graph** runs left to right, from what must finish first to what waits. It opens with the top-level items as cards; a parent's ▸ opens it into a box of its children, ▾ closes it. The bar's **View** menu (the eye) holds Expand all, Collapse all, Reset view and Color by; opening it changes nothing. What's open is remembered in the browser, per source.
- **Cards** (and an open box's header) read in two lines: the item's title first (cut with an ellipsis when long: rest the pointer on it, or tab to it, for the full title), then its key, its status as the tracker names it (a plain label, coloured only by open, active or closed: the app works nothing out from it) and, on a parent, how many children it holds and a bar of its leaves counted by status. A parent's ▸ (a box's ▾) sits at the header's right end.
- **Links:** an arrow is a blocked-by link, drawn between what's visible: a link to a child inside a closed box is drawn to the box, and several links between the same two cards merge into one with a count. A **dashed** arrow crosses parents. Hover an arrow for who blocks whom, or **click it** to select it: it's drawn thick in the accent, on top, with both its cards bordered in the accent and the rest of the graph as it was, so it can be followed while panning. The panel then lists the link(s) it stands for as "#a blocks #b", each end a chip that brings its card into view without losing the arrow, and says which box an end is drawn on when it's inside a closed one. Escape, a click on the empty graph or on the arrow again clears it; selecting a card does too.
- **Click a card** to select it: it and everything it waits on (waits inherited through its parents included) take the **selected** state, a stronger fill and a thicker border (the accent, or the card's own colour under Color by), the clicked card's border in the ink (black, or white in dark); everything else, what waits on it included, stays as it was, nothing faded. The panel then shows its link at the source (first, under the title bar), its fields, where it sits, its blockers, what it blocks, the waits it inherits, its children, what it links to outside the graph (another repository's issues, as text) and its body, all in one scroll. Escape clears it.
- **The address bar**, the row under the header, shows where the selection sits: the project, then each parent down to the selected item. Click a node to select it (the project clears the selection); the › after a node lists its children to pick from; ↑ goes up one level; ↻ (Refresh) reads the snapshot again from the local server, keeping the view and the pending edits (it doesn't fetch from GitHub: fetch again, then Refresh). A long path folds its middle into "…".
- **Search** (the field with the magnifying glass), at the right end of the address row, by key or title; picking a match opens its boxes and selects it. The longest chain, cycles and checks aren't on the page: answer them in text from the report (below).
- **Color by**, in the View menu (its choices open beside the menu), colours every card (and an open box's header) by one field: None, or any field the Filters menu lists (Type, Status, each select field, Milestone, Labels, Assignees, Author). An option's own colour from the tracker where it has one, a built-in palette otherwise, grey for an item with no value; an item with several values takes its first in the options' order. Its list shows the legend (each option's colour and count), and the View menu's Color by row says what it's set to. Remembered per source; Reset view clears it.
- **Filters**, behind the Filters button in the bar (the funnel, right of View; it says how many are set; each row in its menu says what that filter is set to, and opens a searchable list of its options beside the menu). The menu's first row, **Closed items**, is a switch that shows closed items too (they're hidden by default; Reset view hides them again, Clear filters leaves them). The filters come from the input itself: Under (a parent's subtree), Type, Status (grouped open, active, closed), each select field, date and number ranges, milestones, labels, assignees and authors, each with a "No …" option. Picks are or-ed within a filter and and-ed across them; what they don't keep is hidden, a parent holding a match stays (quieter), and a closed box says "n match". They're remembered per source; Clear filters or Reset view drops them.
- **The panel** shows a selected card's or arrow's details, always **docked** on the right as a side panel beside the graph (× or Escape clears the selection). With nothing selected it says "Select a card or an arrow to see its details". Drag the splitter between them to set its width (or focus it and use the arrow keys), and collapse it to a thin strip reading **Details** with its › button or by dragging it narrow; a click anywhere on the strip opens it again. Selecting while it's collapsed leaves it collapsed, with a dot on the strip. The width and whether it's collapsed are remembered for every project. Under 900px wide the panel sits below the graph, only with a selection. Counts by status are in the Filters menu's Status list.
- **The header** says when the snapshot was taken, warning past a day, with **Changes (n)** at its top right. The **⋯** menu at the bar's right end loads another input (**Import from file**, or **Import from clipboard**, which opens a box to paste into where the browser won't let the page read the clipboard), as does a file dropped on the page; with no graph on screen, the two imports are buttons under the message.

## Edit and export

- **Select a card** and edit in the panel: the title (Edit, then Enter), the body (Markdown, with a Preview), the parent (Change parent, or Move to the top level) and the blockers (× to remove, the picker to add). Or **drag a link** on the graph: from the small dot on a card's right edge (it shows on hover) to the card it blocks, dropped anywhere on that card; a link to itself, one already there or one that would make a cycle is refused, saying why. **A selected arrow** that stands for one link can be edited where it's drawn, even when an end is drawn on a closed box standing in for an item inside it: Delete (or Backspace), or Remove link in the panel, removes the link (the real one, without opening the box); grabbing the line a little inside an end (no grip is drawn; the cursor turns to a hand) and dragging it onto another card (anywhere on it) moves it there (a remove and an add, one undo step; an end on a closed box replaces the item inside it), refused for the same reasons as a drag. An end on an open box has no grip. **Let go on empty canvas,** a new link or a moved end stays there as a dashed **dangling arrow** (a moved end's link is removed at once, pending and undoable): pan, then drag its loose end (the dot) onto a card to finish it (a finished move is still one undo step); Escape, Delete or a click on the canvas drops it, and a reload loses it. One at a time. A hovered arrow's head lights up with its line. A merged arrow (several links, with a count) lists its links in the panel, each with its own ×; Delete removes nothing on it. Status and fields aren't editable, and the app makes no new items: write a new issue in a session instead.
- **Edits are pending, not written:** the graph and the analysis show them at once ("Edited" chips, added links dotted blue with a +, removed ones faint; a closed box says "n edited"). Ctrl+Z undoes and Ctrl+Shift+Z (or Ctrl+Y) redoes, outside a text field; the header's **Changes (n)** opens a dialog listing each, with Undo and Redo, each one's own undo, the errors that block export and the warnings that don't. They're kept in the browser per source and survive a reload.
- **Export:** Copy changeset (or Download) in the Changes dialog, or **Copy changes to clipboard** in the ⋯ menu (off, saying why, with nothing pending or errors blocking export). Once its edits are made in the tracker and the graph refetched, **Clear exported edits**; **Discard all…** drops everything.

## Answer a question in text

Fetch (steps 1 to 4 of _Open the graph_), then:

```
node "$IG/src/cli/main.ts" report "$P/input.json"                 # every section
node "$IG/src/cli/main.ts" report --only critical "$P/input.json" # one: critical, cycles, checks
```

Each section is `key [Status] title` lines under its heading, `(under W › E)` saying where an item sits, so quote them: the critical path (the longest chain of open items), cycles and the checks. Each status is quoted as stored; what's ready to build is the project's call, not the report's. What each means: [analysis.md](../../.claude/rules/analysis.md).
