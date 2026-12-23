---
name: issue-graph
description: "Open the Issue Graph, a project's issues as a dependency graph in a local, read-only web app. Fetches the issues read-only (GitHub through the user's gh, or any tracker through a producer), serves the app on localhost and gives the link. Also answers in text from the same fetch. Use when asked to 'open the issue graph', 'show the issues as a graph', 'show the workstreams' or 'the roadmap', refresh it, or 'what's the dependency order', 'what's the critical path', 'are there any cycles'."
argument-hint: "[open]"
---

# The Issue Graph

A local web app that reads a project's issues from a file and shows their graph, read only. The app knows no tracker: a producer writes its input. For GitHub, the plugin ships one (`recipes/github/`), which reads the issues with the user's own `gh` login, read-only.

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
    node -e "fetch('http://127.0.0.1:5181/-/input.json').then(r=>r.json()).then(d=>console.log(d.source.asOf===require(process.argv[1]).source.asOf?'same':'other')).catch(()=>console.log('none'))" "$P/input.json"
    ```
    `same`: reuse it, since the page reads the file on every load. `other` or `none`: start the server in the background, pointing it at the project's file with `ISSUE_GRAPH_INPUT`:
    ```
    ISSUE_GRAPH_INPUT="$P/input.json" npm run --prefix "$IG" serve
    ```
    (In PowerShell: `$env:ISSUE_GRAPH_INPUT = "$P\input.json"; npm run --prefix "$IG" serve`.) It builds, then serves on 127.0.0.1:5181; wait for its output's `Local:` line, which gives the port. If 5181 is taken it says so and stops: add `-- --port <n>` to ask for another (5182, say). If it says "Found another Vite preview process", a server from this plugin is already up, for another project or an older start: Vite allows one per folder whatever the port, so add `-- --port <n> --bypass-lock`.
6. **Give the link:** `http://127.0.0.1:<port>/`. A reload after a new fetch shows the new snapshot. The server runs until it's stopped.

To refresh, fetch again (step 3) and reload the page.

## Read the page

- **The graph** runs left to right, from what must finish first to what waits. It opens with the top-level items as cards; a parent's ▸ opens it into a box of its children, ▾ closes it. The bar's **View** menu (the eye) holds Expand all, Collapse all, Reset view, Card chip and **Manage fields**; opening it changes nothing. What's open is remembered in the browser, per source.
- **Cards** (and an open box's header) read in two lines: the item's title first (cut with an ellipsis when long: rest the pointer on it, or tab to it, for the full title), then its key and its **chip**: by default its status as the tracker names it (a plain label: the app works nothing out from it), or the field Card chip picks, in that value's own colour. A parent's ▸ (a box's ▾) sits at the header's left end, carries a small badge with how many children it shows, and stays under the pointer as it opens or closes. No field colours the card itself.
- **Links:** an arrow is a blocked-by link, drawn between what's visible: a link to a child inside a closed box is drawn to the box, and several links between the same two cards merge into one with a count. A **dashed** arrow crosses parents. Hover an arrow for who blocks whom, or **click it** to select it: it's drawn thick in the ink, on top, with both its cards bordered in the ink and the rest of the graph as it was, so it can be followed while panning. The panel then lists the link(s) it stands for as "#a blocks #b", each end a chip that brings its card into view without losing the arrow, and says which box an end is drawn on when it's inside a closed one. Escape, a click on the empty graph or on the arrow again clears it; selecting a card does too.
- **Click a card** to select it: only that card changes, to a grey fill and a thicker border in the ink (black, or white in dark); what it waits on, what waits on it, the links and every other card stay as they were. The panel then shows its link at the source (beside the title bar's **Details**), its fields, where it sits, its blockers, what it blocks, the waits it inherits, its children, what it links to outside the graph (another repository's issues, as text) and its body, all in one scroll. Escape clears it.
- **The address bar**, in the page's top row after the mark and the name "Issue Graph" (there's no header row), shows where the selection sits: the project, then each parent down to the selected item. Click a node to select it (the project clears the selection); the › after a node lists its children to pick from. A long path folds its middle into "…".
- **Search** (the field with the magnifying glass), at the right end of the address row, by key or title; picking a match opens its boxes and selects it. The longest chain, cycles and checks aren't on the page: answer them in text from the report (below).
- **Card chip**, in the View menu (its choices open beside the menu), picks the field each card (and an open box's header) shows as its coloured chip: **Status** by default, None for no chip, or any field the Filters menu lists (Type, each select field, Milestone, Labels, Assignees, Author) that Manage fields leaves on. A chip takes its value's own colour from the tracker where it has one, a built-in palette otherwise; a status with none takes the app's default (GitHub's status colours: green for open and active ones, purple for Done, gray for Draft, Not planned and Duplicate), with dark or white text, whichever reads; an item with no value shows no chip. A field with several values shows one chip per value, in the field's order, as many as fit, then "+n" (hover it for the rest; Details lists them all). The View menu's Card chip row says what it's set to. Remembered per source; Reset view puts Status back.
- **Filters**, behind the Filters button in the bar (the funnel, right of View; each row in its menu says what that filter is set to, and opens a searchable list of its options beside the menu; a long menu scrolls, its foot staying in view). **Closed items are hidden by Status:** an issue snapshot opens with Status set to every open and active status, the closed ones (Done, Not planned, Duplicate…) unticked, and that's the default, so nothing to clear; tick a closed status to show those items, or untick everything for Any. Jumping to a closed item (Search, the address bar, a chip) ticks its status. The filters come from the input itself: Type, Status (grouped open, active, closed), each select field, date and number ranges, milestones, labels, assignees and authors, each with a "No …" option. Picks are or-ed within a filter and and-ed across them; what they don't keep is hidden, and a parent holding a match stays (quieter). **Only under #n**, the menu's first row, keeps one item and everything under it, hiding the rest, its parents too; right-click a card or box (or Shift+F10 on it) for **Show only under #n** and **Stop showing only under**. The status bar along the bottom of the graph counts what they keep ("237 of 325 match"), or the items ("325 items") with none set. Each filter set away from the default shows as a chip after Filters ("Labels: backend ×"): its × clears that filter alone, and a click on it opens that filter in the menu. They're remembered per source; **Clear filters** (at the menu's foot) or Reset view goes back to the default (closed items hidden), not to everything shown. **Manage fields**, in the View menu, has one switch per optional field (each select, date, number or text field, Milestone, Labels, Assignees, Author): off, the field leaves the Filters menu, the panel's details and Card chip (turning off a field whose filter is set clears that filter, and the one Card chip shows puts it back to Status); Title, Body, Status, Type, Parent, Blocked by, Blocks and Children always show. Remembered per source.
- **The panel**, titled **Details**, shows a selected card's or arrow's details, read only. It's always **docked** on the right as a side panel beside the graph (× or Escape clears the selection). With nothing selected it says "Select a card or an arrow to see its details". Drag the splitter between them to set its width (or focus it and use the arrow keys), and collapse it to a thin strip reading **Details** with its › button or by dragging it narrow; a click on the strip opens it again. Selecting a card or an arrow while it's collapsed opens it again. The width and whether it's collapsed are remembered for every project. Under 900px wide the panel sits below the graph. Counts by status are in the Filters menu's Status list.
- **The status bar** under the graph counts the items (or what the filters keep) at its left, and at its right end says when the snapshot was taken, warning past a day.

## Answer a question in text

Fetch (steps 1 to 4 of _Open the graph_), then:

```
node "$IG/src/cli/main.ts" report "$P/input.json"                 # every section
node "$IG/src/cli/main.ts" report --only critical "$P/input.json" # one: critical, cycles, checks
```

Each section is `key [Status] title` lines under its heading, `(under W › E)` saying where an item sits, so quote them: the critical path (the longest chain of open items), cycles and the checks. Each status is quoted as stored; what's ready to build is the project's call, not the report's. What each means: [analysis.md](../../.claude/rules/analysis.md).
