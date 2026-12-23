// The docked panel's size (#55): its width and whether it's collapsed. Kept once for every source, in
// localStorage under `issue-graph:dock:1`, since it's about the page rather than the data
// (.claude/rules/page.md). Selecting a card or an arrow opens a collapsed panel (#73, `openDock`,
// called by the store's `select`, `selectArrow` and `jump`). The panel is always docked since #73: a
// `docked` value saved before (floating was #55's default) is ignored on load and dropped on the next
// save. The old overview's folds (`issue-graph:panel:1`, #32) are another key, left alone (#54).
import type { StoreApi } from "zustand";
import type { GraphState } from "./store.ts";

/** The docked panel's width, in pixels: its first width, its least and the strip it collapses to. */
export const DOCK_WIDTH = 400;
export const DOCK_MIN = 280;
export const DOCK_COLLAPSED = 40;

export interface DockState {
    /** The docked panel's width in pixels, while it isn't collapsed. */
    readonly dockWidth: number;
    /** Whether the docked panel is collapsed to its strip. */
    readonly dockCollapsed: boolean;
    /** Records the docked panel's size after the user changes it: its width (unless collapsed) and whether it's collapsed. */
    setDockSize(width: number, collapsed: boolean): void;
    /** Opens the collapsed panel at its remembered width (a selection does, #73); nothing if it's open. */
    openDock(): void;
}

export const DOCK_KEY = "issue-graph:dock:1";

interface SavedDock {
    width: number;
    collapsed: boolean;
}

const DEFAULT: SavedDock = { width: DOCK_WIDTH, collapsed: false };

/** The saved dock, each value checked; anything missing or malformed falls back to the default. */
export function readDock(storage: Storage | undefined): SavedDock {
    try {
        const raw = storage?.getItem(DOCK_KEY);
        if (raw === null || raw === undefined) return DEFAULT;
        const v = JSON.parse(raw) as Partial<Record<keyof SavedDock, unknown>> | null;
        const width = v?.width;
        return {
            width:
                typeof width === "number" && Number.isFinite(width) && width >= DOCK_MIN
                    ? Math.round(width)
                    : DOCK_WIDTH,
            collapsed: v?.collapsed === true,
        };
    } catch {
        return DEFAULT;
    }
}

function writeDock(storage: Storage | undefined, dock: SavedDock): void {
    try {
        storage?.setItem(DOCK_KEY, JSON.stringify(dock));
    } catch {
        // A full or refused store only loses the memory of the dock.
    }
}

export function createDockSlice(
    set: StoreApi<GraphState>["setState"],
    get: StoreApi<GraphState>["getState"],
    storage: Storage | undefined,
): DockState {
    const saved = readDock(storage);
    return {
        dockWidth: saved.width,
        dockCollapsed: saved.collapsed,
        setDockSize(width, collapsed) {
            const { dockWidth } = get();
            // Rounded first: at the least width, the splitter's rounded share gives a hair under it.
            const px = Math.round(width);
            const next = !collapsed && Number.isFinite(px) && px >= DOCK_MIN ? px : dockWidth;
            set({ dockWidth: next, dockCollapsed: collapsed });
            writeDock(storage, { width: next, collapsed });
        },
        openDock() {
            const { dockWidth, dockCollapsed } = get();
            if (!dockCollapsed) return;
            set({ dockCollapsed: false });
            writeDock(storage, { width: dockWidth, collapsed: false });
        },
    };
}
