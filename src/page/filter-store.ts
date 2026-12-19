// The filters' slice of the page's store (#360): what's picked, saved per source in localStorage,
// and what the view derives from it. Kept apart from store.ts, which spreads it in, so the edits'
// slice (#361) and this one don't touch each other (.claude/rules/filters.md).
import type { Input } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import type { Model } from "../core/model.ts";
import {
    asksForClosed,
    droppedNote,
    facets,
    matching,
    NO_FILTERS,
    rangeFilters,
    sanitize,
    type Facet,
    type Filters,
    type Range,
    type RangeFilter,
} from "./filters.ts";

export interface FilterState {
    readonly filters: Filters;
    /** One note about the filters: picks a saved view lost, or filters cleared to show an item. */
    readonly filterNote: string | null;

    /** Sets a facet's picks (an empty list clears it). */
    setPicks(facet: string, ids: readonly string[]): void;
    /** Sets a range's ends (both null clears it). */
    setRange(id: string, range: Range): void;
    /** Keeps only a parent's subtree (null: everything), opening it and its ancestors. */
    setUnder(id: string | null): void;
    clearFilters(): void;
    dismissFilterNote(): void;
}

/** What the view needs from the filters, derived from the input on screen and the picks. */
export interface FilterView {
    readonly facets: readonly Facet[];
    readonly ranges: readonly RangeFilter[];
    /** The items kept, or null when nothing's picked. */
    readonly matches: ReadonlySet<string> | null;
    /** Whether closed items show: Done ticked, or a closed status picked. */
    readonly showDone: boolean;
}

const FILTERS_KEY = "issue-graph:filters:1:";

/** The localStorage key for a source's filters, beside its view's (store.ts). */
export function filtersKey(input: Input): string {
    return `${FILTERS_KEY}${input.source.kind}:${input.source.name ?? ""}`;
}

const facetsMemo = new WeakMap<Input["meta"], Facet[]>();
const rangesMemo = new WeakMap<Input["meta"], RangeFilter[]>();
const viewMemo = new WeakMap<Model, { filters: Filters; showDone: boolean; view: FilterView }>();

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

const EMPTY: FilterView = { facets: [], ranges: [], matches: null, showDone: false };
const EMPTY_DONE: FilterView = { ...EMPTY, showDone: true };

/** The view's filter, memoised on the analysis, the picks and Done, so selectors return one object. */
export function filterView(s: {
    readonly analysis: Analysis | null;
    readonly filters: Filters;
    readonly showDone: boolean;
}): FilterView {
    const model = s.analysis?.model;
    if (model === undefined) return s.showDone ? EMPTY_DONE : EMPTY;
    const last = viewMemo.get(model);
    if (last !== undefined && last.filters === s.filters && last.showDone === s.showDone) return last.view;
    const list = facetsOf(model.input);
    const ranges = rangesOf(model.input);
    const view: FilterView = {
        facets: list,
        ranges,
        matches: matching(model, list, s.filters, ranges),
        showDone: s.showDone || asksForClosed(model.input, s.filters),
    };
    viewMemo.set(model, { filters: s.filters, showDone: s.showDone, view });
    return view;
}

/** A source's saved filters, checked against this input, with a note for any picks dropped. */
export function restoreFilters(
    storage: Storage | undefined,
    model: Model,
): Pick<FilterState, "filters" | "filterNote"> {
    let saved: unknown = null;
    try {
        const raw = storage?.getItem(filtersKey(model.input));
        if (raw !== null && raw !== undefined) saved = JSON.parse(raw);
    } catch {
        saved = null;
    }
    const { filters, dropped } = sanitize(saved, facetsOf(model.input), model, rangesOf(model.input));
    return { filters, filterNote: droppedNote(dropped) };
}

export function saveFilters(storage: Storage | undefined, input: Input, filters: Filters): void {
    try {
        storage?.setItem(filtersKey(input), JSON.stringify(filters));
    } catch {
        // A full or refused store only loses the memory of the filters.
    }
}

export const NO_FILTER_STATE: Pick<FilterState, "filters" | "filterNote"> = { filters: NO_FILTERS, filterNote: null };
