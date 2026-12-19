---
paths:
    - "src/page/**"
    - "tests/page.test.ts"
    - "tests/view.test.ts"
    - "tests/layout.test.ts"
---

# The page

What `src/page/` shows and how it's built. The analysis it shows is the core's ([analysis.md](analysis.md)); the page never recomputes it.

- **One graph, left to right, of boxes that open.** It opens collapsed to level 1: the top-level items as cards. A parent's ▸ opens it into a box of its children (▾ closes it); Expand all, Collapse all and Reset View sit beside the search. What's open, and Done, are remembered per source (`source.kind` and `source.name`) in localStorage, under `issue-graph:view:1:`.
- **Closed items are hidden unless Done is ticked,** except an open item's closed ancestors. A link is drawn when both its items are open, or Done is ticked (then a met one is drawn faint). A closed status picked in the Status filter shows them too.
- **Filters** sit in a row under the bar, built from the input's metadata; what they don't keep is hidden like a closed item: [filters.md](filters.md).
- **Stand-ins:** each hidden item is drawn as its highest closed-box ancestor. A link runs between its ends' stand-ins, merged into one edge per pair with a count; a link inside one closed box, or between an item and its own open box, isn't drawn. **Dashed** means a crossing link (its two items are under different parents, the checks' note); solid, siblings or top-level items.
- **The pure layers are tested headless:** `view.ts` (visible items, stand-ins, edges), `trace.ts` (the trace and highlight marks), `layout.ts` (the view as an ELK graph and back), `describe.ts` (words). No DOM or React in them; components only draw what they return.
- **Layout is ELK, layered, in a Web Worker:** `hierarchyHandling: INCLUDE_CHILDREN` on the root, direction RIGHT, orthogonal routing, seed 1, model order (`considerModelOrder: NODES_AND_EDGES`, on the root only: ELK refuses it on a nested graph under INCLUDE_CHILDREN). Cards are 248 × 92; a box pads 52 on top for its header and 20 round, and is at least 380 wide. Edges sit in their innermost common box; their routes come back in the root's coordinates (`elk.json.edgeCoords: ROOT`), nodes in their box's, as React Flow wants a child's. The last picture stays up, marked "Laying out…", until the next one is ready.
- **React Flow draws it:** cards and boxes are nodes (a box's children carry `parentId`, boxes before their contents), links a custom edge along ELK's route. Nodes aren't draggable, selectable or connectable in React Flow's sense; selection is the store's. Each node has hidden handles, which React Flow needs to draw an edge.
- **The trace** walks the analysis' item graph from the selected item and its open descendants: up (what they wait on) in the accent, down (what waits on them) in ink, the rest faded. An inherited wait is lit (an ancestor's blocker and its link into the ancestor). A node takes the mark of anything it stands for.
- **Highlights:** Nothing, Ready (the work items), Longest chain, Not ready holding work up (each stalled item, what's folded into it and what it holds). A selection's trace wins; the Highlight field then shows "paused". Escape clears the selection (an open list or dialog takes Escape first and stops it there).
- **Search and jump:** by key (with or without its `#`), id, then title; picking a match opens its ancestors, ticks Done if it's closed, selects it and centres it (beside the floating panel).
- **The panel** shows the selection (its state chip and status, type, fields in their defined order, labels, assignees, "Under: #W › #E", blocked by, blocks, the waits it inherits, children, the source link), or with nothing selected the overview (state counts, ready, in flight, the longest chain, not ready holding work up, cycles, checks), every item a chip that jumps. It floats at the top right from 900px wide and docks below the graph under 900px; it collapses to its title bar.
- **Keyboard:** each card's main area and its ▸ are buttons in the page's tab order (Enter or Space selects); focus on an off-screen card pans it into view. React Flow's own node focus is off, so a card is focused once.
- **Loading:** the server's `/data/input.json` by default; Open file…, a file dropped on the page, or Paste… replace it. A refused input lists each problem as its JSON path and sentence, with Copy the problems. The header gives the source, where it came from, and its age, with a warning past 24 hours.
- **The view opens readable:** on a load or Reset View, the whole graph if it fits at zoom 0.5 or more, centred; else zoom 0.5 anchored at its top left, leaving room for the zoom controls.
- **Seams for the next steps:** state lives in one zustand store (`store.ts`, `useGraph(selector)`, a fresh store per `App` so tests get their own); #360's filters are a slice of it (`filter-store.ts`) and `<Filters />` in the `toolbar-slot` ([filters.md](filters.md)); #361 adds its edits there (the input on screen becomes `applyOps(base, ops)`), its editors to the panel's `ItemDetails`, and its export to the toolbar. `App` takes `engine`, `store`, `fetcher` and `now` for tests.
- **Colours** are the lanes page's (#349), as CSS custom properties with `light-dark()`, following the system's scheme; each state's class is `s-<state>` (`s-ready`, `s-inProgress`, `s-waiting`, `s-notReady`, `s-done`).
- **Tests:** `tests/view.test.ts` (what's visible, stand-ins, merging, the trace), `tests/layout.test.ts` (ELK itself, headless: the `other` fixture's layers, every link left to right on `ogp` collapsed and expanded, every node inside its box, the same picture twice, and a 2 s budget on `ogp` fully expanded with Done), `tests/page.test.ts` (the components in jsdom: loading, refusing and copying, the age warning, opening and closing and remembering, the trace and Escape, search and jump, paste).

## Why and sources

- The graph, the stand-ins, merged and dashed links, the panel, highlights, docking under 900px and loading: #354, section 9, and #359's spec; opening collapsed to level 1 and remembering per source, and dashed crossing links, are the owner's answers 9 and 11 (2026-12-19).
- React Flow 13 and elkjs 0.12 (#354, section 2): React Flow's layouting guide (reactflow.dev/learn/layouting/layouting, read 2026-12-19) rates ELK the only engine that lays out sub-flows linked outside themselves and routes edges. Pinned by the two-week rule ([stack.md](stack.md)): @xyflow/react 13.0.3 (13.1.0 came out 2026-12-10), elkjs 0.12.2, zustand 5.0.16 (React Flow's own store library, already in the bundle).
- Measured 2026-12-19 on the owner's machine, ELK alone on the `ogp` fixture: collapsed (93 cards, 87 links) about 60 ms, every open box (272 items) about 75 ms, everything with Done (308 items, 120 links) about 105 ms, after warm-up; the first run is about twice that.
- Settled while building (#359, 2026-12-19, the agent's calls in batch mode):
    - Closed items hidden by a Done switch, rather than always drawn: on the live issues they're 40 of 308, and a closed item waits on nothing, so drawn they mostly crowd the open work; the old page showed them as faded chips for the same reason.
    - "Dashed where they run backwards (links crossing parents)" read as crossing parents, the checks' note, since a layered layout never runs a drawn link backwards.
    - Zustand for the store, over React context and reducers: React Flow already bundles it, and slices let #360 and #361 add state without touching each other's.
    - A floor of zoom 0.5 on the opening view, anchored top left, rather than fitting the whole graph: the live graph is about 7,000 px wide (its longest chain is 23 items), and fitted it's unreadable.
    - Boxes at least 380 wide: a box one card wide cut its title to a word.
    - The trace of a parent starts from its open descendants too, so a closed box traces what's inside it.
    - Test files run one at a time (`fileParallelism: false` in `vitest.config.ts`), rather than raising #357's 100 ms analysis budget: the new jsdom and ELK files, run beside it, pushed it past 100 ms about 2 runs in 5; one at a time, the suite takes about 9 s instead of 4.
    - The system font, not the lanes page's Google Font: the app is local and loads nothing remote.
