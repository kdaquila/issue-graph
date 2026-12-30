// The page's view, in one zustand store: what's open, the selection, the card's chip and the panel;
// never what the server answered, which is react-query's (snapshot.ts, #167). Components read it through
// useGraph(selector), fitted to the snapshot on screen (`seen`); the filters' and the dock's state are
// slices of their own here (.claude/rules/page.md).
import type { QueryClient } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { createStore, useStore, type StoreApi } from "zustand";
import type { Input } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import { ancestors, label } from "../core/model.ts";
import { createDockSlice, type DockState } from "./dock-slice.ts";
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
import { clearOne, LABELS, STATUS, type Filters, withNotUnder } from "./filters.ts";
import { analysisAt, AnswerContext, createClient } from "./snapshot.ts";
import { openable, shownItems, type Link } from "./view.ts";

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
 * item or the closed box standing in for it) and the links it stands for. The graph keeps it in step
 * with what's drawn (`Graph.tsx`).
 */
export interface SelectedArrow {
    readonly id: string;
    readonly source: string;
    readonly target: string;
    readonly links: readonly Link[];
}

/** The page's view; the filters' and the dock's slices are their own (filter-store.ts, dock-slice.ts). */
export interface GraphState extends FilterState, DockState {
    readonly expanded: ReadonlySet<string>;
    readonly selected: string | null;
    /** The selected arrow, if any: an item and an arrow are never selected together (#31). */
    readonly arrow: SelectedArrow | null;
    /**
     * The facet whose values the cards show as coloured chips (#110; Color by, #39, until then), by
     * its id, Status by default, or null for none; saved with the view.
     */
    readonly cardChip: string | null;
    /**
     * The labels the cards show while Card chip is on Labels (#161), or null for every one, the
     * default, a label the tracker adds later included; saved with the view. It hides no card.
     */
    readonly chipLabels: ReadonlySet<string> | null;
    readonly focus: Focus;
    /** Whether the panel below the graph, under 900px, is open (it collapses to its title bar); the docked one's collapse is the dock's (#55, #73). */
    readonly panelOpen: boolean;

    toggle(id: string): void;
    expandAll(): void;
    collapseAll(): void;
    resetView(): void;
    /** Selects an item, or with null clears the selection, an arrow's included. */
    select(id: string | null): void;
    /** Selects an arrow (clearing the item selection), or with null clears it. */
    selectArrow(arrow: SelectedArrow | null): void;
    /** Keeps the selected arrow in step with what's drawn, leaving the panel as it is. */
    followArrow(arrow: SelectedArrow | null): void;
    /** Brings a drawn node into view, centred, selecting nothing (an arrow's end, #31). */
    reveal(id: string): void;
    /**
     * Opens the item's ancestors, selects it and brings it into view. One the filters hide is shown:
     * its status added to Status where Status leaves it out (a closed item, #77), and if that's not
     * enough, the other filters cleared, with a note.
     */
    jump(id: string): void;
    /** Shows a facet (its id) as the cards' chips, or with null no chip. */
    setCardChip(id: string | null): void;
    /** Picks the labels the cards show (#161); every one of them is the default again. */
    setChipLabels(ids: readonly string[]): void;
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
    /** The labels picked for the cards (#161); left out while it's every one. */
    chipLabels?: string[];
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
            ...(Array.isArray(v.chipLabels) ? { chipLabels: v.chipLabels.filter((x) => typeof x === "string") } : {}),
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

/** The view as components read it: fitted to the snapshot on screen, with its analysis beside it. */
export type Seen = GraphState & { readonly analysis: Analysis | null };

export interface GraphStore extends StoreApi<GraphState> {
    /** The page's cache of the server's answers, which the actions read the snapshot from. */
    readonly client: QueryClient;
    /**
     * The view `s` fitted to the snapshot on screen at `path`, before `adopt` has kept it: a component
     * never sees a selection, an open box or a filter that the snapshot doesn't have.
     */
    seen(s: GraphState, analysis: Analysis | null, path: string): Seen;
    /** Keeps the view fitted to a snapshot, and saves what that changed: once for each. */
    adopt(analysis: Analysis, path: string): void;
}

export function createGraphStore(
    storage: Storage | undefined = defaultStorage(),
    client: QueryClient = createClient(),
): GraphStore {
    /** The address whose snapshots the view was last fitted to, and those snapshots. */
    let place: string | null = null;
    let adopted = new WeakSet<Analysis>();
    const fit = (s: GraphState, analysis: Analysis, path: string): GraphState => {
        // Another address starts from its saved view; a fresh snapshot of the same one carries it over.
        if (path !== place) return { ...s, ...opened(s, analysis, storage) };
        return adopted.has(analysis) ? s : { ...s, ...carried(s, analysis) };
    };
    // Every component asks for the same one, and `adopt` keeps that very one: worked out once. Fitted
    // again, its sets would be new objects, and the graph would be laid out twice.
    let last: { s: GraphState; analysis: Analysis; path: string; fitted: GraphState; seen: Seen } | null = null;
    const fittedTo = (s: GraphState, analysis: Analysis, path: string) => {
        if (last === null || last.s !== s || last.analysis !== analysis || last.path !== path) {
            const fitted = fit(s, analysis, path);
            last = { s, analysis, path, fitted, seen: { ...fitted, analysis } };
        }
        return last;
    };

    const store = createStore<GraphState>()((set, get) => {
        // The snapshot on screen, read from the cache as an action needs it.
        const now = () => ({
            analysis: place === null ? null : analysisAt(client, place),
            filters: get().filters,
        });
        const input = () => now().analysis?.model.input ?? null;
        const focus = (id: string | null, mode: Focus["mode"] = "centre"): Focus => ({
            id,
            seq: get().focus.seq + 1,
            mode,
        });
        const save = () => {
            const { expanded, cardChip, chipLabels } = get();
            const doc = input();
            if (doc === null) return;
            writeSaved(storage, doc, {
                expanded: [...expanded],
                cardChip,
                ...(chipLabels === null ? {} : { chipLabels: [...chipLabels] }),
            });
        };
        const saveF = () => {
            const { filters, defaultFilters } = get();
            const doc = input();
            if (doc !== null) saveFilters(storage, doc, filters, defaultFilters);
        };
        return {
            ...createDockSlice(set, get, storage),
            expanded: new Set(),
            selected: null,
            arrow: null,
            cardChip: STATUS,
            chipLabels: null,
            focus: { id: null, seq: 0, mode: "fit" },
            panelOpen: true,
            ...NO_FILTER_STATE,

            toggle(id) {
                const expanded = new Set(get().expanded);
                if (expanded.has(id)) expanded.delete(id);
                else expanded.add(id);
                set({ expanded, focus: focus(id, "keep") });
                save();
            },
            expandAll() {
                const { analysis, filters } = now();
                if (analysis === null) return;
                // Only what the filters show can open (`openable`): never a hidden item, nor Under's
                // hidden ancestors (#130).
                const { matches, showDone, under } = filterView({ analysis, filters });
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
                    chipLabels: null,
                    focus: focus(null, "fit"),
                    filters: get().defaultFilters,
                    filterNote: null,
                });
                save();
                saveF();
            },
            // A selection opens a collapsed panel (#73); clearing it leaves the panel as it is.
            select(id) {
                set({ selected: id, arrow: null });
                if (id !== null) get().openDock();
            },
            selectArrow(arrow) {
                set(arrow === null ? { arrow } : { arrow, selected: null });
                if (arrow !== null) get().openDock();
            },
            followArrow(arrow) {
                set({ arrow });
            },
            reveal(id) {
                set({ focus: focus(id) });
            },
            jump(id) {
                const { analysis, filters } = now();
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
                    ...(next === filters ? {} : { filters: next }),
                    ...(cleared ? { filterNote: `Filters cleared to show ${label(model, id)}.` } : {}),
                });
                save();
                if (next !== filters) saveF();
                get().openDock();
            },
            setCardChip(id) {
                const doc = input();
                set({ cardChip: doc === null ? STATUS : chipFacet(doc, get().hiddenFields, id) });
                save();
            },
            setChipLabels(ids) {
                const doc = input();
                if (doc === null) return;
                const picked = labelsShown(doc, ids);
                const every = picked?.size === (doc.meta.labels?.length ?? 0);
                set({ chipLabels: every ? null : picked });
                save();
            },
            setPanelOpen(panelOpen) {
                set({ panelOpen });
            },

            openFilterMenu(id) {
                set({ filterMenu: { id, seq: (get().filterMenu?.seq ?? 0) + 1 } });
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
                const { analysis, filters } = now();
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
            setNotUnder(ids) {
                const { analysis, filters } = now();
                if (analysis === null) return;
                const known = [...new Set(ids)].filter((id) => analysis.model.items.has(id));
                set({ filters: withNotUnder(filters, known), filterNote: null, focus: focus(null, "fit") });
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
                const { hiddenFields, filters, cardChip } = get();
                const doc = input();
                if (doc === null || CORE_FIELDS.has(id) || hiddenFields.has(id) !== shown) return;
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
                saveHidden(storage, doc, hidden);
                if (wasSet) saveF();
                if (unchip) save();
            },
            dismissFilterNote() {
                set({ filterNote: null });
            },
        };
    });
    return Object.assign(store, {
        client,
        seen(s: GraphState, analysis: Analysis | null, path: string): Seen {
            // Not kept: a component outside the graph would drop the one the graph shares.
            if (analysis === null) return { ...s, analysis };
            return fittedTo(s, analysis, path).seen;
        },
        adopt(analysis: Analysis, path: string) {
            const before = store.getState();
            const after = fittedTo(before, analysis, path).fitted;
            // Picks that were dropped stay dropped, so the note is said once.
            const dropped = after.filterNote !== null && (path !== place || after.filterNote !== before.filterNote);
            if (path !== place) adopted = new WeakSet();
            place = path;
            adopted.add(analysis);
            if (after === before) return;
            store.setState(after);
            if (dropped) saveFilters(storage, analysis.model.input, after.filters, after.defaultFilters);
        },
    });
}

/** An address's first graph: its view as it was saved, fitted on screen. */
function opened(s: GraphState, analysis: Analysis, storage: Storage | undefined): Partial<GraphState> {
    const { input, items } = analysis.model;
    const saved = readSaved(storage, input);
    const restored = restoreFilters(storage, analysis.model);
    return {
        expanded: new Set((saved?.expanded ?? []).filter((id) => items.has(id))),
        // A saved facet the input no longer offers, or whose field Manage fields turned off
        // (#107), goes back to Status; None stays None.
        cardChip: chipFacet(input, restored.hiddenFields, saved?.cardChip),
        chipLabels: labelsShown(input, saved?.chipLabels ?? null),
        selected: null,
        arrow: null,
        focus: { id: null, seq: s.focus.seq + 1, mode: "fit" },
        ...restored,
    };
}

/**
 * The view over a fresh snapshot of the same source (#140): what's open, the filters, the card chip
 * and the selection stay as they are on screen, less what the snapshot no longer has. No focus
 * request: the graph holds its place (`Graph.tsx`).
 */
function carried(s: GraphState, analysis: Analysis): Partial<GraphState> {
    const { input, items } = analysis.model;
    const filters = carryFilters(s, analysis.model);
    // A merged arrow stays selected on the links it has left.
    const links = s.arrow?.links.filter((l) => items.get(l.item)?.blockedBy.includes(l.blocker)) ?? [];
    return {
        expanded: new Set([...s.expanded].filter((id) => items.has(id))),
        cardChip: chipFacet(input, filters.hiddenFields, s.cardChip),
        chipLabels: labelsShown(input, s.chipLabels),
        selected: s.selected !== null && items.has(s.selected) ? s.selected : null,
        arrow: s.arrow === null || links.length === 0 ? null : { ...s.arrow, links },
        ...filters,
    };
}

/**
 * The card chip's facet: null (None) as it is, the id if the input offers it and Manage fields
 * leaves its field on (#107), else Status, the default (#110), as for a view saved with none.
 */
function chipFacet(input: Input, hidden: ReadonlySet<string>, id: string | null | undefined): string | null {
    if (id === null) return null;
    return id !== undefined && !hidden.has(id) && facetsOf(input).some((f) => f.id === id) ? id : STATUS;
}

/**
 * The labels picked for the cards (#161), less those the input no longer has: null, every one, where
 * every pick is gone. A pick of none stays none, and one that covers every label left stays a pick, so
 * a label added later still starts unticked: only ticking them all is the default (`setChipLabels`).
 */
function labelsShown(input: Input, ids: Iterable<string> | null): ReadonlySet<string> | null {
    if (ids === null) return null;
    const picked = new Set(ids);
    const kept = (input.meta.labels ?? []).filter((l) => picked.has(l.id));
    if (kept.length === 0 && picked.size > 0) return null;
    return new Set(kept.map((l) => l.id));
}

interface ChipsMemo {
    readonly id: string | null;
    readonly only: ReadonlySet<string> | null;
    readonly chips: CardChips | null;
}
const chipsMemo = new WeakMap<Analysis, ChipsMemo>();

/** The cards' chips for the input on screen (#110), memoised on the analysis, the facet and the labels picked (#161). */
export function cardChipsOf(s: {
    readonly analysis: Analysis | null;
    readonly cardChip: string | null;
    readonly chipLabels: ReadonlySet<string> | null;
}): CardChips | null {
    const { analysis, cardChip } = s;
    const only = cardChip === LABELS ? s.chipLabels : null;
    if (analysis === null || cardChip === null) return null;
    const last = chipsMemo.get(analysis);
    if (last !== undefined && last.id === cardChip && last.only === only) return last.chips;
    const c = cardChips(analysis.model, facetsOf(analysis.model.input), cardChip, only);
    chipsMemo.set(analysis, { id: cardChip, only, chips: c });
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

export const GraphStoreContext = createContext<GraphStore | null>(null);

/** Reads the page's view, as React state, fitted to the snapshot on screen. */
export function useGraph<T>(selector: (s: Seen) => T): T {
    const store = useContext(GraphStoreContext);
    if (store === null) throw new Error("useGraph needs a GraphStoreContext provider.");
    const { analysis, path } = useContext(AnswerContext);
    return useStore(store, (s) => selector(store.seen(s, analysis, path)));
}
