// The panel's slice of the page's store (#32): which of the overview's sections are folded away.
// Every section starts open; what's folded is kept once for every source, in localStorage under
// `issue-graph:panel:1`, since it's about the panel rather than the data (.claude/rules/page.md).
import type { StoreApi } from "zustand";
import type { GraphState } from "./store.ts";

/** The overview's sections, in the order they're shown. */
export const OVERVIEW_SECTIONS = ["status", "critical", "cycles", "checks"] as const;
export type OverviewSection = (typeof OVERVIEW_SECTIONS)[number];

export interface PanelState {
    /** The overview's sections folded away; the rest are open. */
    readonly foldedSections: ReadonlySet<OverviewSection>;
    toggleSection(section: OverviewSection): void;
}

export const PANEL_KEY = "issue-graph:panel:1";

function readFolded(storage: Storage | undefined): Set<OverviewSection> {
    try {
        const raw = storage?.getItem(PANEL_KEY);
        if (raw === null || raw === undefined) return new Set();
        const v = JSON.parse(raw) as { folded?: unknown } | null;
        const folded: unknown[] = Array.isArray(v?.folded) ? v.folded : [];
        return new Set(OVERVIEW_SECTIONS.filter((s) => folded.includes(s)));
    } catch {
        return new Set();
    }
}

function writeFolded(storage: Storage | undefined, folded: ReadonlySet<OverviewSection>): void {
    try {
        if (folded.size === 0) storage?.removeItem(PANEL_KEY);
        else storage?.setItem(PANEL_KEY, JSON.stringify({ folded: [...folded] }));
    } catch {
        // A full or refused store only loses the memory of what was folded.
    }
}

export function createPanelSlice(
    set: StoreApi<GraphState>["setState"],
    get: StoreApi<GraphState>["getState"],
    storage: Storage | undefined,
): PanelState {
    return {
        foldedSections: readFolded(storage),
        toggleSection(section) {
            const folded = new Set(get().foldedSections);
            if (folded.has(section)) folded.delete(section);
            else folded.add(section);
            set({ foldedSections: folded });
            writeFolded(storage, folded);
        },
    };
}
