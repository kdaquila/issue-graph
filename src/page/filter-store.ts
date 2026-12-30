// The filters' slice of the page's store (#360): what's picked, saved per source in localStorage,
// and what the view derives from it. Kept apart from store.ts, which spreads it in (.claude/rules/filters.md).
import type { Input } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import type { Model } from "../core/model.ts";
import {
    defaultFilters,
    droppedNote,
    facets,
    matching,
    NO_FILTERS,
    rangeFilters,
    sameFilters,
    sanitize,
    showsClosed,
    STATUS,
    underOf,
    type Facet,
    type Filters,
    type Range,
    type RangeFilter,
} from "./filters.ts";
import { managedFields } from "./fields.ts";

export interface FilterState {
    readonly filters: Filters;
    /** What the source opens with, and Clear filters and Reset view go back to (#77). */
    readonly defaultFilters: Filters;
    /** One note about the filters: picks a saved view lost, or filters cleared to show an item. */
    readonly filterNote: string | null;
    /**
     * The fields Manage fields turned off (#92; Manage filters' list, #77), by id: out of the Filters
     * menu, the Details panel and Card chip (#107, #110) alike. Saved per source; never a core field (`CORE_FIELDS`).
     */
    readonly hiddenFields: ReadonlySet<string>;
    /**
     * A request to open the Filters menu (#132: a chip's label, or "+n"), at one filter's submenu (its
     * id) or at its rows (null); `seq` tells two of the same apart. The menu acts on each new one.
     */
    readonly filterMenu: { readonly id: string | null; readonly seq: number } | null;

    /** Asks the Filters menu to open, at a filter (its id) or at its rows (null). */
    openFilterMenu(id: string | null): void;
    /** Sets a facet's picks (an empty list clears it; Status keeps it, as "Any"). */
    setPicks(facet: string, ids: readonly string[]): void;
    /** Sets a range's ends (both null clears it). */
    setRange(id: string, range: Range): void;
    /**
     * Keeps only an item with children and its descendants (#130), its ancestors hidden too, opening
     * the item; null clears it. An item that's gone or has no children is refused.
     */
    setUnder(id: string | null): void;
    /**
     * Sets aside these items (#171), each hidden with its descendants and all that depends on them;
     * none clears it. An item that's gone is left out.
     */
    setNotUnder(ids: readonly string[]): void;
    /**
     * Puts one filter back to the source's default (#132, a chip's ×): Under (`UNDER`) and
     * Not under (`NOT_UNDER`) to unset, a facet to the default's picks (Status to its open and active ones, the rest to none), a range to open.
     */
    clearFilter(id: string): void;
    /** Back to the source's default (#77): for an input, Status's open and active statuses. */
    clearFilters(): void;
    dismissFilterNote(): void;
    /**
     * Turns a field on or off in the Filters menu, the Details panel and Card chip at once (#92, #107, #110);
     * a core field stays on. Turning off a field whose filter is set clears that filter, and one
     * Card chip shows puts Card chip back to Status (#110).
     */
    setFieldShown(id: string, shown: boolean): void;
}

/** What the view needs from the filters, derived from the input on screen and the picks. */
export interface FilterView {
    readonly facets: readonly Facet[];
    readonly ranges: readonly RangeFilter[];
    /** The items kept, or null when nothing's picked. */
    readonly matches: ReadonlySet<string> | null;
    /** Whether closed items show (`showsClosed`): Status sets nothing, or a closed status is picked. */
    readonly showDone: boolean;
    /** Under's item (#130), drawn at the top level with its ancestors hidden; null when unset. */
    readonly under: string | null;
}

const FILTERS_KEY = "issue-graph:filters:1:";
// Manage filters' key (#77), kept for Manage fields (#92): the ids are the same, so nothing migrates.
const MENU_KEY = "issue-graph:filter-menu:1:";

/** The localStorage key for a source's filters, beside its view's (store.ts). */
export function filtersKey(input: Input): string {
    return `${FILTERS_KEY}${input.source.kind}:${input.source.name ?? ""}`;
}

const facetsMemo = new WeakMap<Input["meta"], Facet[]>();
const rangesMemo = new WeakMap<Input["meta"], RangeFilter[]>();
const viewMemo = new WeakMap<Model, { filters: Filters; view: FilterView }>();

/** The facets of an input, memoised on its metadata. */
export function facetsOf(input: Input): Facet[] {
    let list = facetsMemo.get(input.meta);
    if (list === undefined) {
        list = facets(input);
        facetsMemo.set(input.meta, list);
    }
    return list;
}

/** The range filters of an input, memoised on its metadata. */
export function rangesOf(input: Input): RangeFilter[] {
    let list = rangesMemo.get(input.meta);
    if (list === undefined) {
        list = rangeFilters(input);
        rangesMemo.set(input.meta, list);
    }
    return list;
}

const EMPTY: FilterView = { facets: [], ranges: [], matches: null, showDone: true, under: null };

/** The view's filter, memoised on the analysis and the picks, so selectors return one object. */
export function filterView(s: { readonly analysis: Analysis | null; readonly filters: Filters }): FilterView {
    const model = s.analysis?.model;
    if (model === undefined) return EMPTY;
    const last = viewMemo.get(model);
    if (last !== undefined && last.filters === s.filters) return last.view;
    const list = facetsOf(model.input);
    const ranges = rangesOf(model.input);
    const view: FilterView = {
        facets: list,
        ranges,
        matches: matching(model, list, s.filters, ranges),
        showDone: showsClosed(model.input, s.filters),
        under: underOf(s.filters),
    };
    viewMemo.set(model, { filters: s.filters, view });
    return view;
}

function readJson(storage: Storage | undefined, key: string): unknown {
    try {
        const raw = storage?.getItem(key);
        return raw === null || raw === undefined ? null : JSON.parse(raw);
    } catch {
        return null;
    }
}

/**
 * A source's saved filters, checked against this input, with a note for any picks dropped; with no
 * Status saved (none yet, or a view from before #77), Status takes the source's default. What
 * Manage fields turned off comes with them, and a hidden field's picks are dropped.
 */
export function restoreFilters(
    storage: Storage | undefined,
    model: Model,
): Pick<FilterState, "filters" | "defaultFilters" | "filterNote" | "hiddenFields"> {
    const input = model.input;
    return checkFilters(readJson(storage, filtersKey(input)), restoreHidden(storage, input), model);
}

/**
 * The filters on screen, carried over to a fresh snapshot of the same source (#140) as a reload
 * would restore them: Status, while it's the default, takes the new default. A note stays up unless
 * this drops a pick, which says so.
 */
export function carryFilters(
    s: Pick<FilterState, "filters" | "defaultFilters" | "filterNote" | "hiddenFields">,
    model: Model,
): Pick<FilterState, "filters" | "defaultFilters" | "filterNote" | "hiddenFields"> {
    const known = new Set(managedFields(model.input).map((f) => f.id));
    const hidden = new Set([...s.hiddenFields].filter((id) => known.has(id)));
    const next = checkFilters(lessDefault(s.filters, s.defaultFilters), hidden, model);
    return { ...next, filterNote: next.filterNote ?? s.filterNote };
}

function checkFilters(
    saved: unknown,
    hiddenFields: ReadonlySet<string>,
    model: Model,
): Pick<FilterState, "filters" | "defaultFilters" | "filterNote" | "hiddenFields"> {
    const input = model.input;
    const byDefault = defaultFilters(input);
    const { filters, dropped } = sanitize(saved, facetsOf(input), model, rangesOf(input));
    const picks = { ...filters.picks };
    const ranges = { ...filters.ranges };
    if (!(STATUS in picks) && byDefault.picks[STATUS] !== undefined) picks[STATUS] = byDefault.picks[STATUS];
    for (const id of hiddenFields) {
        delete picks[id];
        delete ranges[id];
    }
    return {
        filters: { ...filters, picks, ranges },
        defaultFilters: byDefault,
        filterNote: droppedNote(dropped),
        hiddenFields,
    };
}

/** The localStorage key for the fields a source's Manage fields turned off (#92, #77), beside its filters'. */
export function filterMenuKey(input: Input): string {
    return `${MENU_KEY}${input.source.kind}:${input.source.name ?? ""}`;
}

/**
 * The fields Manage fields turned off: ids this input still lists (`managedFields`), so never Status
 * or Type, which Manage filters let take out of the menu (#77) and which come back now.
 */
function restoreHidden(storage: Storage | undefined, input: Input): ReadonlySet<string> {
    const saved = readJson(storage, filterMenuKey(input));
    const hidden = typeof saved === "object" && saved !== null ? (saved as { hidden?: unknown }).hidden : undefined;
    if (!Array.isArray(hidden)) return NOTHING_HIDDEN;
    const known = new Set(managedFields(input).map((f) => f.id));
    return new Set(hidden.filter((id): id is string => typeof id === "string" && known.has(id)));
}

export function saveHidden(storage: Storage | undefined, input: Input, hidden: ReadonlySet<string>): void {
    try {
        if (hidden.size === 0) storage?.removeItem(filterMenuKey(input));
        else storage?.setItem(filterMenuKey(input), JSON.stringify({ hidden: [...hidden] }));
    } catch {
        // A full or refused store only loses which fields are off.
    }
}

function pickOf(ids: readonly string[]): Filters {
    return { picks: { [STATUS]: ids }, ranges: {} };
}

/** The filters without Status while it's the source's default. */
function lessDefault(filters: Filters, byDefault: Filters): Filters {
    const status = filters.picks[STATUS];
    const standard = byDefault.picks[STATUS];
    if (status === undefined || standard === undefined || !sameFilters(pickOf(status), pickOf(standard)))
        return filters;
    const { [STATUS]: _, ...rest } = filters.picks;
    return { ...filters, picks: rest };
}

const NOTHING_HIDDEN: ReadonlySet<string> = new Set();

/**
 * Saves a source's filters. Status is left out while it's the source's default (#77), so the next
 * load works the default out again from the statuses then: a status the tracker adds later is
 * picked if it's open or active, rather than hidden by a list saved before it existed.
 */
export function saveFilters(storage: Storage | undefined, input: Input, filters: Filters, byDefault: Filters): void {
    try {
        storage?.setItem(filtersKey(input), JSON.stringify(lessDefault(filters, byDefault)));
    } catch {
        // A full or refused store only loses the memory of the filters.
    }
}

export const NO_FILTER_STATE: Pick<
    FilterState,
    "filters" | "defaultFilters" | "filterNote" | "hiddenFields" | "filterMenu"
> = {
    filters: NO_FILTERS,
    defaultFilters: NO_FILTERS,
    filterNote: null,
    hiddenFields: NOTHING_HIDDEN,
    filterMenu: null,
};
