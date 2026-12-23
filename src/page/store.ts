// The page's state, in one zustand store: the loaded input, what's open, the selection, the
// card's chip and the panel. Components read it through useGraph(selector); later steps add their own
// slices here (filters, #360; edits, #361) rather than keep state of their own (.claude/rules/page.md).
import { createContext, useContext } from "react";
import { createStore, useStore, type StoreApi } from "zustand";
import type { Input } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import { ancestors, label } from "../core/model.ts";
import { createDockSlice, type PanelView, type DockState } from "./dock-slice.ts";
import { createEditSlice, derive, loadEdits, type EditState } from "./edit-slice.ts";
import { cardChips, optionSwatches, type CardChips, type Swatch } from "./card-chip.ts";
import {
    carryFilters,
    facetsOf,
    filterView,
    NO_FILTER_STATE,
    restoreFilters,
    saveFilters,
    saveHidden,
    type FilterState,
} from "./filter-store.ts";
import { CORE_FIELDS } from "./fields.ts";
import { clearOne, STATUS, type Filters } from "./filters.ts";
import type { Loaded } from "./load.ts";
import { openable, shownItems, type Link } from "./view.ts";

/**
 * How the graph on screen stands with its source (#140): one `file`, never refreshed; or a
 * repository's snapshot, a newer one being fetched, the newest there was as the page loaded, or
 * one that couldn't be refreshed, and why.
 */
export type Freshness =
    | { readonly state: "file" }
    | { readonly state: "refreshing" }
    | { readonly state: "current" }
    | { readonly state: "failed"; readonly reason: string };

/**
 * A request to move the view once the next layout is up: the latest wins (`seq` tells two of the
 * same apart). `centre` brings `id` into view (a jump), `fit` shows the whole graph (a load, Reset
 * View, Expand all, Collapse all, a filter), and `keep` leaves `id` where it is on screen (opening or
 * closing its box, #26): the view pans by however far the new layout moved it, at the same zoom.
 */
export interface Focus {
    readonly id: string | null;
    readonly seq: number;
    readonly mode: "centre" | "fit" | "keep";
}

/**
 * A selected arrow (#31): the drawn edge (`id`, between the drawn nodes `source` and `target`, each an
 * item or the closed box standing in for it) and the links it stands for. `editable` when it's one
 * link, whatever its ends are drawn on (#40): only those are removed and moved
 * on the canvas, a merged one link by link in the panel. `grips`: which of its ends can be dragged
 * to another card, those drawn on a card (a closed box's included). The graph keeps it in step
 * with what's drawn (`Graph.tsx`).
 */
export interface SelectedArrow {
    readonly id: string;
    readonly source: string;
    readonly target: string;
    readonly links: readonly Link[];
    readonly editable: boolean;
    readonly grips: boolean | "source" | "target";
}

/** The page's state; the filters', the edits' and the dock's slices are their own (filter-store.ts, edit-slice.ts, dock-slice.ts). */
export interface GraphState extends FilterState, EditState, DockState {
    readonly loaded: Loaded;
    readonly freshness: Freshness;
    /** The input on screen, once one is loaded: the snapshot (`base`) with the pending edits applied. */
    readonly input: Input | null;
    readonly analysis: Analysis | null;
    readonly expanded: ReadonlySet<string>;
    readonly selected: string | null;
    /** The selected arrow, if any: an item and an arrow are never selected together (#31). */
    readonly arrow: SelectedArrow | null;
    /**
     * The facet whose values the cards show as coloured chips (#110; Color by, #39, until then), by
     * its id, Status by default, or null for none; saved with the view.
     */
    readonly cardChip: string | null;
    readonly focus: Focus;
    /** Whether the panel below the graph, under 900px, is open (it collapses to its title bar); the docked one's collapse is the dock's (#55, #73). */
    readonly panelOpen: boolean;

    /** Shows what a page load found: a graph from its saved view, or what there is instead of one. */
    setLoaded(loaded: Loaded, freshness?: Freshness): void;
    /**
     * Swaps a fresh snapshot of the same source in under the view (#140): what's open, the filters,
     * the card chip, the pending edits and the selection stay as they are on screen, less what the
     * snapshot no longer has. No focus request: the graph holds its place (`Graph.tsx`).
     */
    refreshed(input: Input): void;
    setFreshness(freshness: Freshness): void;
    toggle(id: string): void;
    expandAll(): void;
    collapseAll(): void;
    resetView(): void;
    /** Selects an item, or with null clears the selection, an arrow's included. */
    select(id: string | null): void;
    /** Selects an arrow (clearing the item selection), or with null clears it. */
    selectArrow(arrow: SelectedArrow | null): void;
    /** Keeps the selected arrow in step with what's drawn, leaving the panel's tab as it is. */
    followArrow(arrow: SelectedArrow | null): void;
    /** Brings a drawn node into view, centred, selecting nothing (an arrow's end, #31). */
    reveal(id: string): void;
    /**
     * Opens the item's ancestors, selects it and brings it into view. One the filters hide is shown:
     * its status added to Status where Status leaves it out (a closed item, #77), and if that's not
     * enough, the other filters cleared, with a note.
     */
    jump(id: string): void;
    /**
     * As `jump`, but the side panel keeps its view (#103): the Changes list's items reveal theirs
     * this way, so the list stays to walk.
     */
    goTo(id: string): void;
    /** Shows a facet (its id) as the cards' chips, or with null no chip. */
    setCardChip(id: string | null): void;
    setPanelOpen(open: boolean): void;
}

/**
 * What's remembered per source, in the browser's localStorage. A view saved before #77 also holds
 * `showDone` (the Closed items switch): it's ignored, closed items being Status's now.
 */
interface Saved {
    expanded: string[];
    /**
     * The card chip's facet (#110), null for none; a view saved before it has none, and shows Status.
     * A `colorBy` saved by Color by (#39) is ignored: it meant a tint, and its default was none.
     */
    cardChip?: string | null;
}

const VIEW_KEY = "issue-graph:view:1:";

/** The localStorage key for a source's view: its kind and name, so every snapshot of it shares one. */
export function viewKey(input: Input): string {
    return `${VIEW_KEY}${input.source.kind}:${input.source.name ?? ""}`;
}

function readSaved(storage: Storage | undefined, input: Input): Saved | null {
    try {
        const raw = storage?.getItem(viewKey(input));
        if (raw === null || raw === undefined) return null;
        const v = JSON.parse(raw) as Partial<Saved>;
        return {
            expanded: Array.isArray(v.expanded) ? v.expanded.filter((x) => typeof x === "string") : [],
            ...(typeof v.cardChip === "string" || v.cardChip === null ? { cardChip: v.cardChip } : {}),
        };
    } catch {
        return null;
    }
}

function writeSaved(storage: Storage | undefined, input: Input, saved: Saved): void {
    try {
        storage?.setItem(viewKey(input), JSON.stringify(saved));
    } catch {
        // A full or refused store only loses the memory of what was open.
    }
}

function defaultStorage(): Storage | undefined {
    try {
        return globalThis.localStorage;
    } catch {
        return undefined;
    }
}

export function createGraphStore(storage: Storage | undefined = defaultStorage()): StoreApi<GraphState> {
    return createStore<GraphState>()((set, get) => {
        let seq = 0;
        const focus = (id: string | null, mode: Focus["mode"] = "centre"): Focus => ({ id, seq: ++seq, mode });
        const save = () => {
            const { input, expanded, cardChip } = get();
            if (input !== null) writeSaved(storage, input, { expanded: [...expanded], cardChip });
        };
        const saveF = () => {
            const { input, filters, defaultFilters } = get();
            if (input !== null) saveFilters(storage, input, filters, defaultFilters);
        };
        // A jump (Search, the address bar, a chip) and the Changes list's reveal (#103), `view` the
        // panel's view after it.
        const go = (id: string, view: PanelView) => {
            const { analysis, filters } = get();
            if (analysis === null || !analysis.model.items.has(id)) return;
            const model = analysis.model;
            const expanded = new Set(get().expanded);
            for (const a of ancestors(model, id)) expanded.add(a);
            const shows = (f: Filters) => {
                const { matches, showDone, under } = filterView({ analysis, filters: f });
                return matches === null || shownItems(model, showDone, matches, under).has(id);
            };
            // Where Status leaves the item's status out (a closed item under the default, which
            // the Closed items switch used to show), it's added (#77), as a tick in Status would.
            const status = model.items.get(id)?.status;
            const picked = filters.picks[STATUS] ?? [];
            let next = filters;
            if (status !== undefined && picked.length > 0 && !picked.includes(status))
                next = { ...filters, picks: { ...filters.picks, [STATUS]: [...picked, status] } };
            // Still hidden by another filter (Under among them, for an item outside its subtree,
            // #130): those are cleared, Status kept, with a note.
            const cleared = !shows(next);
            if (cleared)
                next = {
                    picks: next.picks[STATUS] === undefined ? {} : { [STATUS]: next.picks[STATUS] },
                    ranges: {},
                };
            set({
                expanded,
                selected: id,
                arrow: null,
                focus: focus(id),
                panelOpen: true,
                panelView: view,
                ...(next === filters ? {} : { filters: next }),
                ...(cleared ? { filterNote: `Filters cleared to show ${label(model, id)}.` } : {}),
            });
            save();
            if (next !== filters) saveF();
            get().openDock();
        };
        return {
            ...createEditSlice(set, get, storage),
            ...createDockSlice(set, get, storage),
            loaded: { state: "loading" },
            freshness: { state: "file" },
            input: null,
            analysis: null,
            expanded: new Set(),
            selected: null,
            arrow: null,
            cardChip: STATUS,
            focus: { id: null, seq: 0, mode: "fit" },
            panelOpen: true,
            ...NO_FILTER_STATE,

            setLoaded(loaded, freshness = { state: "file" }) {
                if (loaded.state !== "ready") {
                    set({
                        loaded,
                        freshness,
                        input: null,
                        analysis: null,
                        base: null,
                        selected: null,
                        arrow: null,
                        ...NO_FILTER_STATE,
                    });
                    return;
                }
                const edits = loadEdits(storage, loaded.input);
                const { input, analysis } = edits;
                const saved = readSaved(storage, input);
                const known = (ids: readonly string[]) => new Set(ids.filter((id) => analysis.model.items.has(id)));
                const restored = restoreFilters(storage, analysis.model);
                set({
                    ...edits,
                    loaded,
                    freshness,
                    expanded: known(saved?.expanded ?? []),
                    // A saved facet the input no longer offers, or whose field Manage fields turned off
                    // (#107), goes back to Status; None stays None.
                    cardChip: chipFacet(analysis.model.input, restored.hiddenFields, saved?.cardChip),
                    selected: null,
                    arrow: null,
                    focus: focus(null, "fit"),
                    ...restored,
                });
                // Picks that were dropped stay dropped, so the note is said once.
                if (get().filterNote !== null) saveF();
            },
            refreshed(fresh) {
                const s = get();
                if (s.input === null) {
                    s.setLoaded({ state: "ready", input: fresh }, { state: "current" });
                    return;
                }
                const next = derive(fresh, s.edits);
                const { items } = next.analysis.model;
                const carried = carryFilters(s, next.analysis.model);
                // A merged arrow stays selected on the links it has left.
                const links = s.arrow?.links.filter((l) => items.get(l.item)?.blockedBy.includes(l.blocker)) ?? [];
                set({
                    ...next,
                    base: fresh,
                    loaded: { state: "ready", input: fresh },
                    freshness: { state: "current" },
                    expanded: new Set([...s.expanded].filter((id) => items.has(id))),
                    cardChip: chipFacet(next.input, carried.hiddenFields, s.cardChip),
                    selected: s.selected !== null && items.has(s.selected) ? s.selected : null,
                    arrow: s.arrow === null || links.length === 0 ? null : { ...s.arrow, links },
                    ...carried,
                });
                if (carried.filterNote !== s.filterNote) saveF();
            },
            setFreshness(freshness) {
                set({ freshness });
            },
            toggle(id) {
                const expanded = new Set(get().expanded);
                if (expanded.has(id)) expanded.delete(id);
                else expanded.add(id);
                set({ expanded, focus: focus(id, "keep") });
                save();
            },
            expandAll() {
                const { analysis } = get();
                if (analysis === null) return;
                // Only what the filters show can open (`openable`): never a hidden item, nor Under's
                // hidden ancestors (#130).
                const { matches, showDone, under } = filterView(get());
                set({ expanded: openable(analysis.model, showDone, matches, under), focus: focus(null, "fit") });
                save();
            },
            collapseAll() {
                set({ expanded: new Set(), focus: focus(null, "fit") });
                save();
            },
            resetView() {
                // The filters go back to the source's default; what the menu lists (#77) is a
                // preference, not the view, and stays.
                set({
                    expanded: new Set(),
                    selected: null,
                    arrow: null,
                    cardChip: STATUS,
                    focus: focus(null, "fit"),
                    filters: get().defaultFilters,
                    filterNote: null,
                });
                save();
                saveF();
            },
            // A selection opens a collapsed panel (#73) on Details (#103); clearing it leaves the panel as it is.
            select(id) {
                set(id === null ? { selected: id, arrow: null } : { selected: id, arrow: null, panelView: "details" });
                if (id !== null) get().openDock();
            },
            selectArrow(arrow) {
                set(arrow === null ? { arrow } : { arrow, selected: null, panelView: "details" });
                if (arrow !== null) get().openDock();
            },
            followArrow(arrow) {
                set({ arrow });
            },
            reveal(id) {
                set({ focus: focus(id) });
            },
            jump(id) {
                go(id, "details");
            },
            goTo(id) {
                go(id, get().panelView);
            },
            setCardChip(id) {
                const { input, hiddenFields } = get();
                set({ cardChip: input === null ? STATUS : chipFacet(input, hiddenFields, id) });
                save();
            },
            setPanelOpen(panelOpen) {
                set({ panelOpen });
            },

            openFilterMenu(id) {
                set({ filterMenu: { id, seq: ++seq } });
            },
            setPicks(facet, ids) {
                const picks = { ...get().filters.picks };
                // Status keeps an empty pick, "Any": with none saved, the source's default would return.
                if (ids.length === 0 && facet !== STATUS) delete picks[facet];
                else picks[facet] = [...ids];
                set({ filters: { ...get().filters, picks }, filterNote: null, focus: focus(null, "fit") });
                saveF();
            },
            setRange(id, range) {
                const ranges = { ...get().filters.ranges };
                if (range.from === null && range.to === null) delete ranges[id];
                else ranges[id] = { from: range.from, to: range.to };
                set({ filters: { ...get().filters, ranges }, filterNote: null, focus: focus(null, "fit") });
                saveF();
            },
            setUnder(id) {
                const { analysis, filters } = get();
                if (analysis === null) return;
                if (id === null) {
                    if (filters.under == null) return;
                    const { under: _, ...rest } = filters;
                    set({ filters: rest, filterNote: null, focus: focus(null, "fit") });
                } else {
                    if ((analysis.model.children.get(id)?.length ?? 0) === 0) return;
                    // The item is opened, so its children show at once; its ancestors are hidden, so
                    // they're left as they are.
                    const expanded = new Set(get().expanded);
                    expanded.add(id);
                    set({ filters: { ...filters, under: id }, filterNote: null, expanded, focus: focus(null, "fit") });
                    save();
                }
                saveF();
            },
            clearFilter(id) {
                const { filters, defaultFilters } = get();
                set({ filters: clearOne(filters, id, defaultFilters), filterNote: null, focus: focus(null, "fit") });
                saveF();
            },
            clearFilters() {
                set({ filters: get().defaultFilters, filterNote: null, focus: focus(null, "fit") });
                saveF();
            },
            setFieldShown(id, shown) {
                const { input, hiddenFields, filters, cardChip } = get();
                if (input === null || CORE_FIELDS.has(id) || hiddenFields.has(id) !== shown) return;
                const hidden = new Set(hiddenFields);
                if (shown) hidden.delete(id);
                else hidden.add(id);
                // A set filter on a field turned off is cleared: nothing would show it's set (#92).
                const picks = { ...filters.picks };
                const ranges = { ...filters.ranges };
                const wasSet = !shown && (id in picks || id in ranges);
                delete picks[id];
                delete ranges[id];
                // The card chip on a field turned off goes back to Status (#107, #110), as its filter
                // is cleared.
                const unchip = !shown && cardChip === id;
                set({
                    hiddenFields: hidden,
                    ...(wasSet
                        ? { filters: { ...filters, picks, ranges }, filterNote: null, focus: focus(null, "fit") }
                        : {}),
                    ...(unchip ? { cardChip: STATUS } : {}),
                });
                saveHidden(storage, input, hidden);
                if (wasSet) saveF();
                if (unchip) save();
            },
            dismissFilterNote() {
                set({ filterNote: null });
            },
        };
    });
}

/**
 * The card chip's facet: null (None) as it is, the id if the input offers it and Manage fields
 * leaves its field on (#107), else Status, the default (#110), as for a view saved with none.
 */
function chipFacet(input: Input, hidden: ReadonlySet<string>, id: string | null | undefined): string | null {
    if (id === null) return null;
    return id !== undefined && !hidden.has(id) && facetsOf(input).some((f) => f.id === id) ? id : STATUS;
}

const chipsMemo = new WeakMap<Analysis, { id: string | null; chips: CardChips | null }>();

/** The cards' chips for the input on screen (#110), memoised on the analysis and the facet. */
export function cardChipsOf(s: {
    readonly analysis: Analysis | null;
    readonly cardChip: string | null;
}): CardChips | null {
    const { analysis, cardChip } = s;
    if (analysis === null || cardChip === null) return null;
    const last = chipsMemo.get(analysis);
    if (last !== undefined && last.id === cardChip) return last.chips;
    const c = cardChips(analysis.model, facetsOf(analysis.model.input), cardChip);
    chipsMemo.set(analysis, { id: cardChip, chips: c });
    return c;
}

const swatchesMemo = new WeakMap<Input["meta"], Map<string, ReadonlyMap<string, Swatch> | null>>();

/**
 * The panel's swatches for one facet's options (#120, `optionSwatches`), by the facet's id (`status`,
 * `type`, `field:<id>`), memoised on the input's metadata; null for a facet without colours or not one
 * of the input's.
 */
export function swatchesOf(input: Input, facetId: string): ReadonlyMap<string, Swatch> | null {
    let known = swatchesMemo.get(input.meta);
    if (known === undefined) swatchesMemo.set(input.meta, (known = new Map()));
    if (!known.has(facetId)) {
        const facet = facetsOf(input).find((f) => f.id === facetId);
        known.set(facetId, facet === undefined ? null : optionSwatches(facet));
    }
    return known.get(facetId) ?? null;
}

export const GraphStoreContext = createContext<StoreApi<GraphState> | null>(null);

/** Reads the page's store, as React state. */
export function useGraph<T>(selector: (s: GraphState) => T): T {
    const store = useContext(GraphStoreContext);
    if (store === null) throw new Error("useGraph needs a GraphStoreContext provider.");
    return useStore(store, selector);
}
