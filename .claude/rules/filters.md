---
paths:
    - "src/page/filters.ts"
    - "src/page/filter-store.ts"
    - "src/page/Filters.tsx"
    - "tests/filters.test.ts"
---

# The filters and saved views

The page's filters (#360, #375): what they offer, how they match, how they show, and what's saved. The page itself is [page.md](page.md).

- **Discovered from the metadata, never named in the code.** `facets(input)` makes one filter per thing the input's `meta` has, in a fixed order: Type (if `meta.types` has any), Status (always), every `single` and `multi` field with options (in `meta.fields`' order, options in their defined order, with their colours), Milestone (if `meta.milestones` has any: open ones first, then closed, grouped Open and Closed only when some are closed), Labels (if `meta.labels` has any), and Assignees and Author (if `meta.people` has any; `item.assignees` and `item.author`). `rangeFilters(input)` makes a from-to range for every `date` and `number` field, in `meta.fields`' order; text fields make none. Under comes first, from the tree, then the facets, then the ranges.
- **"No …" for items without a value (#375):** every facet but Status (every item has one) offers "No <its name>" first in its list (id `NO_VALUE`, the empty string, which no real id can be), counted and picked like any option: alone it keeps the items lacking a value, beside other picks it's or-ed with them.
- **One combobox for all the facets** (`Combo` in `Filters.tsx`), the lanes page's pattern (#346), drawn by MUI's `Autocomplete` (multiple, [mui.md](mui.md)): it stays one line, its name the field's label, the first pick a chip with its ×, the rest a "+n" chip (`renderValue`); typing narrows the list, Enter or a click toggles (a checkbox beside each option; a radio on Under, whose pick replaces the last and closes the list), Backspace on an empty field drops the last pick, Escape closes the list before it can clear the selection. Each option shows its colour and its count. Status is grouped by category (Open, Active, Closed, `groupBy`), closed statuses included.
- **A range is one line** (`RangeBox`): the field's name, a from and a to (MUI `TextField`s of `type` `date` for a date field, the browser's own picker, or `number` for a number), either open, and × to clear both. Only an end that reads as its kind (`validEnd`: a date `YYYY-MM-DD`, a finite number) reaches the filters; a half-typed one stays in the box. Both ends are included; a number compares as a number, a date as its `YYYY-MM-DD`.
- **Matching:** picks are or-ed within a filter and and-ed across them and with the ranges; an item without a value matches only "No …", and lies in no range. **Under** keeps a parent and everything under it; picking one opens it and its ancestors. Search stays search and jump ([page.md](page.md)), not a filter.
- **How matches show: hidden.** What the filters don't keep is hidden, with its links, as Done hides closed items; an item that holds a kept item stays, drawn quieter (`ctx`), and a closed box says "n match" (the kept items it stands for) in place of "n inside". The bar says "k of n match" (n: the items shown under Done) and offers Clear filters. A filter change refits the view.
- **Done and Status:** Done stays; a closed status picked shows closed items as Done does. Counts are over the items shown under Done, except Status's, which count every item.
- **Jumping to an item the filters hide** (search, a panel chip) clears the filters and says so in the filters' note.
- **Saved per source** in localStorage, under `issue-graph:filters:1:<kind>:<name>`, beside the view's own key: `{under, picks, ranges}`, picks keyed by facet id (`type`, `status`, `milestone`, `labels`, `assignees`, `author`, `field:<field id>`) and option id (`""` for "No …"), ranges by `field:<field id>` as `{from, to}` (strings, null when open), so a renamed field or option keeps them. On load, picks of a facet, option or parent that's gone are dropped (`sanitize`), and so are a range's ends whose field is gone or no longer a date or number field, or that don't read as its kind; the note says how many, once. A view saved before #375 has no `ranges` and loads with none. Reset View clears the filters too. The old lanes page's view isn't carried over.
- **The store:** the filters' slice lives in `filter-store.ts` (state, saving, and `filterView`, the derived facets, ranges, matches and Done, memoised per model), spread into `store.ts`'s state; the view takes `matches` in `ViewOptions`. #361's edits replace the analysis, and `filterView` follows it.
- **Tests:** `tests/filters.test.ts` (facets and ranges on `sample`, `other` and `other` given fields of its own; "No …" in each facet but Status; milestones' order and groups; matching, "No …" and ranges, on Story points and `sample`'s Target date; Under; Done; counts; the view under a filter; sanitising saved picks and ranges, a view from before ranges, and a renamed field) and `tests/page.test.ts`'s "the filters" (the widgets and ranges from each input's metadata, hiding and "n match", "+n", Under, "No Milestone", a range saved across a reload and cleared by its ×, saving across a reload, a renamed field and a dropped pick, and a jump clearing them).

## Why and sources

- What ships first, the combobox, or within and across, and saving by field id: #354, section 7, and #360's spec; the combobox's look and keys are the owner's choices on the lanes page (#346).
- Settled while building (#360, 2026-12-19, the agent's calls in batch mode):
    - Hide rather than fade what the filters don't keep: #359's seam offered both; hiding reuses stand-ins and links (a hidden item's links go with it), keeps ELK's work small, and is what "a closed box … shows n match" implies. Fading would keep every link on screen.
    - Done kept beside Status rather than folded into it: picking a closed status shows closed items, so Status covers closed statuses without losing the one-click Done.
    - One current view per source, not named views: the spec's "saved view" is the filters surviving a reload; named presets would be a follow-up.
    - The `other` fixture keeps no fields (its point is a source without them); tests give a copy of it a single, a multi, a number and a text field (`otherWithFields` in `tests/helpers.ts`) to show fields are discovered.
    - A jump to a hidden item clears the filters, rather than refusing or showing it outside them.
    - No "none" option (items lacking a value): later, with milestone, author and ranges (#375, below).
- Milestone, author, ranges and "No …": #375's spec, from what #354 (section 7) and #360 left for later; named views not yet (the owner, 2026-12-19).
- Settled while building (#375, 2026-12-19, the agent's calls in batch mode):
    - A range shows in one line beside the comboboxes, as two inputs, rather than in a popover: nothing hidden to open, the browser's own date picker, and the bar already wraps; on the live issues it's two date fields, about 330 px each.
    - "No …" is an option inside each list, first, rather than a checkbox beside it: the combobox stays the one pattern, it shows a count and a chip like any pick, and it or-s with the other picks with no new rule. First, as GitHub's own filter menus put "No milestone".
    - Status gets no "No …": the schema gives every item a status.
    - A range has no "No …" of its own (items with no Target date, say): the spec's "none" is per facet; a checkbox in the range box would be the way to add it later.
    - Author shares Assignees' people (`meta.people`), the only people list the input has.
    - Range ends saved as the strings the inputs give, not as numbers: one shape for dates and numbers, checked by `validEnd` on load.
