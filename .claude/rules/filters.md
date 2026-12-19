---
paths:
    - "src/page/filters.ts"
    - "src/page/filter-store.ts"
    - "src/page/Filters.tsx"
    - "tests/filters.test.ts"
---

# The filters and saved views

The page's filters (#360): what they offer, how they match, how they show, and what's saved. The page itself is [page.md](page.md).

- **Discovered from the metadata, never named in the code.** `facets(input)` makes one filter per thing the input's `meta` has, in a fixed order: Type (if `meta.types` has any), Status (always), every `single` and `multi` field with options (in `meta.fields`' order, options in their defined order, with their colours), Labels and Assignees (if `meta.labels` and `meta.people` have any). Date, number and text fields make none. Under comes first, from the tree.
- **One combobox for all of them** (`Combo` in `Filters.tsx`), the lanes page's pattern (#346): an ARIA combobox that stays one line, the first pick a chip with its ×, the rest a "+n" badge; typing narrows the list, Enter or a click toggles, Backspace on an empty field drops the last pick, Escape closes the list before it can clear the selection. Each option shows its colour and its count; targets are 44px. Status is grouped by category (Open, Active, Closed), closed statuses included.
- **Matching:** picks are or-ed within a filter and and-ed across them; an item without a value matches no pick. **Under** keeps a parent and everything under it; picking one opens it and its ancestors. Search stays search and jump ([page.md](page.md)), not a filter.
- **How matches show: hidden.** What the filters don't keep is hidden, with its links, as Done hides closed items; an item that holds a kept item stays, drawn quieter (`ctx`), and a closed box says "n match" (the kept items it stands for) in place of "n inside". The bar says "k of n match" (n: the items shown under Done) and offers Clear filters. A filter change refits the view.
- **Done and Status:** Done stays; a closed status picked shows closed items as Done does. Counts are over the items shown under Done, except Status's, which count every item.
- **Jumping to an item the filters hide** (search, a panel chip) clears the filters and says so in the filters' note.
- **Saved per source** in localStorage, under `issue-graph:filters:1:<kind>:<name>`, beside the view's own key: `{under, picks}`, picks keyed by facet id (`type`, `status`, `labels`, `assignees`, `field:<field id>`) and option id, so a renamed field or option keeps them. On load, picks of a facet, option or parent that's gone are dropped (`sanitize`), and the note says how many, once. Reset View clears the filters too. The old lanes page's view isn't carried over.
- **The store:** the filters' slice lives in `filter-store.ts` (state, saving, and `filterView`, the derived facets, matches and Done, memoised per model), spread into `store.ts`'s state; the view takes `matches` in `ViewOptions`. #361's edits replace the analysis, and `filterView` follows it.
- **Tests:** `tests/filters.test.ts` (facets on `ogp`, `other` and `other` given fields of its own; matching; Under; Done; counts; the view under a filter; sanitising saved picks and a renamed field) and `tests/page.test.ts`'s "the filters" (the widgets from each input's metadata, hiding and "n match", "+n", Under, saving across a reload, a renamed field and a dropped pick, and a jump clearing them).

## Why and sources

- What ships first, the combobox, or within and across, and saving by field id: #354, section 7, and #360's spec; the combobox's look and keys are the owner's choices on the lanes page (#346).
- Settled while building (#360, 2026-12-19, the agent's calls in batch mode):
    - Hide rather than fade what the filters don't keep: #359's seam offered both; hiding reuses stand-ins and links (a hidden item's links go with it), keeps ELK's work small, and is what "a closed box … shows n match" implies. Fading would keep every link on screen.
    - Done kept beside Status rather than folded into it: picking a closed status shows closed items, so Status covers closed statuses without losing the one-click Done.
    - One current view per source, not named views: the spec's "saved view" is the filters surviving a reload; named presets would be a follow-up.
    - The `other` fixture keeps no fields (its point is a source without them); tests give a copy of it a single, a multi, a number and a text field (`otherWithFields` in `tests/helpers.ts`) to show fields are discovered.
    - A jump to a hidden item clears the filters, rather than refusing or showing it outside them.
    - No "none" option (items lacking a value): later, with milestone, author and ranges.
