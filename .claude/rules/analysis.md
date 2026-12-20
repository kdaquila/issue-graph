---
paths:
    - "src/core/**"
    - "src/cli/**"
    - "fixtures/checks/**"
---

# The analysis, the checks and applyOps

What `src/core/` computes from an `input@2` document alone, and how `issue-graph report` and `check` print it. **No status is interpreted** (#8): the analysis reads blocked-by links, parents and open or closed only, and a status is a plain label, shown as its name.

- **One entry point: `analyse(input)`** (`src/core/analyse.ts`), on an input `validateInput` has passed. It returns the model, the item graph, the critical path, the cycles and the checks: no states and no work lists. Pages and commands read this, never recompute. It's memoised on the input object (a `WeakMap`), so a new input means a new object.
- **The model** (`model.ts`): items by id, each one's place in the file (the tie-break wherever an order is needed, never an id's number), its status, its children (by `rank`, then the file's order), the items it blocks, and its level (1 at the top). Open or closed is the status's category: closed is closed, anything else is open. `waitingOn` lists the open blockers an item waits on, its own and its ancestors' (the panel's waits).
- **The item graph** (`graph.ts`): the open items, with an edge from what must finish first to what waits: each open blocker to the item it blocks, each child to its parent, each ancestor's open blockers to every descendant, at any depth. Cycles are its strongly connected components (Tarjan's, without recursion).
- **The critical path** is the longest chain through the item graph, links inside a cycle left out, counted in items, a parent with open children counting 0; of equal ones, the one ending, then passing, earliest in the file.
- **The checks** (`checks.ts`), errors then warnings then notes, each in the file's order. Errors: an item blocked by itself, or by its own ancestor or descendant; a cycle; any item past the source's `limits` (`maxDepth`, `maxChildren`, `maxLinks` either way). A warning: a link a parent's link already implies (some ancestor-or-self of the item is blocked by some ancestor-or-self of the blocker). A note: a link between items under different parents. Links are checked on open items' open links only.
- **`applyOps(input, ops)`** (`apply.ts`) is pure: a new input, sharing the items it doesn't touch, memoised on the input and the ops array. Every op names items the snapshot has: there are no new items (#9). An op that can't apply (an unknown item, a parent that would loop, a self-link, a status, type, field or field value the input's `meta` doesn't hold, #82) is skipped and listed in `problems`; one whose `base` isn't the snapshot's value is applied and listed in `stale`. The edited input runs through the same `analyse`.
- **The report** (`report.ts`): `issue-graph report [--only critical|cycles|checks]… <input>` prints each section under its heading, an item as `#n [Status] title` (its key, its stored status's name, its title) with `(under #W › #E)`. `issue-graph check <input>` prints a count line and one line per check, and exits 1 on any error.
- **Speed is tested:** `tests/timing.test.ts` holds a generated 3,000-item input under 100 ms (the best of five runs). The analysis' behaviour is tested on small inputs (`tests/build.ts`) and on the fixtures ([schema.md](schema.md)); there is no parity record any more.

## Why and sources

- The checks and memoisation: #354, sections 5, 6 and 8 (the owner, 2026-12-19). #354's derived states (section 4) were retired by #8, below.
- Settled while building (#357, 2026-12-19, the agent's calls in batch mode):
    - The file's order breaks ties, as the issue number did in `issue_graph.py`: ids are opaque strings, and a producer lists items in its own order (the `ogp` fixture by number, so parity held; the `sample` fixture by number too).
    - A parent with no open children is read as a leaf, rather than as #354's rule literally gives (every open child not ready, vacuously): an open parent whose children are all closed is waiting to be closed, not stalled.
    - Waiting inherits from every ancestor, not only the parent and grandparent `issue.py` reads: the item graph has no depth limit, and the source's limit is a check.
    - `[Status]` in report lines is the stored status: the app derives states, not statuses (#354, section 5); a parent's derived status is `issue.py sync`'s convention.
    - Ready is one list sorted by the sort field, not grouped: the Workstream field it was grouped by is gone, and `(under …)` says where each sits.
    - Folding stalled items climbs to the highest not-ready ancestor holding up the same work, so a third level folds too; `issue_graph.py` folded one level.
    - Checks look at open items' open links: a closed item waits on nothing, so its old links can't deadlock. The source's limits count every item, as the source does.
    - `applyOps` keeps going past an op it can't apply and lists it, rather than refusing the whole changeset, so the page can still show the rest (#361 decides what blocks export); `stale` compares each `base` with the snapshot, not with earlier ops' results.
    - Python's parity is checked against a saved report rather than by running Python in the test, so the gate stays offline and the app's tests need no Python (it moves out, #365).
- Kept as a frozen record when `issue_graph.py` retired (#363, 2026-12-19, the agent's call in batch mode), with the one-off scripts that made the fixture and the report (`fixtures/ogp/convert.ts`, `parity.ts`) deleted, since both ran the retired script; they are in git history before #363. Deleting the parity test was weighed and not taken: it is what the old analysis retired behind (#354).
- Retired with the `ogp` fixture (#7, 2026-12-19, the owner's decision in #6, section 7: no project-specific code or data): `tests/parity.test.ts` and `fixtures/ogp/python-report.txt` deleted. The parity record had done its job (the Python script retired behind it at #363), and #8 drops the very sections it compared (states, ready, not ready holding work up). Both are in git history before #7.
- **Statuses as plain labels (#8; the owner, 2026-12-19, #6 section 1):** the derived states (`states.ts`: done, in progress, not ready, waiting, ready), the ready and in-flight lists with their `sortField` order, and the "not ready, holding work up" list are gone, for GitHub snapshots and session plans alike; so are the report's `states`, `ready` and `stalled` sections, and the profile's `maxDepth` check (`tooDeep`): the source's own limits stay, as checks. Kept: the item graph, the longest chain, the cycles and the other checks. The states' Why above (the parent rule, a parent with no open children read as a leaf, waiting inherited from every ancestor, folding stalled items, Ready as one sorted list) is history, kept for the record. Settled while building (#8, the agent's calls in batch mode):
    - `waitingOn` moved to `model.ts` rather than going with `states.ts`: what an item waits on is its links, not a state, and the panel's "Waits through its parents" reads it.
    - `--only states|ready|stalled` is refused as an unknown section (exit 2), like any other, rather than accepted and ignored: an agent's old command fails loudly instead of printing less than it asked for.
- Measured 2026-12-19 on the owner's machine: the generated 3,000 items in about 45 ms (Python: 165 ms, #354), 8,880 in about 255 ms (Python: 0.9 s).
