// The panel's dock (#55): whether the details panel floats over the graph (the default) or is docked
// at its right, and the docked panel's width and whether it's collapsed. Kept once for every source,
// in localStorage under `issue-graph:dock:1`, since it's about the page rather than the data
// (.claude/rules/page.md). The old overview's folds (`issue-graph:panel:1`, #32) are another key,
// left alone (#54).
import type { StoreApi } from "zustand";
import type { GraphState } from "./store.ts";

/** The docked panel's width, in pixels: its first width, its least and the strip it collapses to. */
export const DOCK_WIDTH = 400;
export const DOCK_MIN = 280;
export const DOCK_COLLAPSED = 40;

export interface DockState {
    /** Whether the details panel is docked at the graph's right, rather than floating over it. */
    readonly docked: boolean;
    /** The docked panel's width in pixels, while it isn't collapsed. */
    readonly dockWidth: number;
    /** Whether the docked panel is collapsed to its strip. */
    readonly dockCollapsed: boolean;
    setDocked(docked: boolean): void;
    /** Records the docked panel's size after the user changes it: its width (unless collapsed) and whether it's collapsed. */
    setDockSize(width: number, collapsed: boolean): void;
}

export const DOCK_KEY = "issue-graph:dock:1";

interface SavedDock {
    docked: boolean;
    width: number;
    collapsed: boolean;
}

const DEFAULT: SavedDock = { docked: false, width: DOCK_WIDTH, collapsed: false };

/** The saved dock, each value checked; anything missing or malformed falls back to the default. */
export function readDock(storage: Storage | undefined): SavedDock {
    try {
        const raw = storage?.getItem(DOCK_KEY);
        if (raw === null || raw === undefined) return DEFAULT;
        const v = JSON.parse(raw) as Partial<Record<keyof SavedDock, unknown>> | null;
        const width = v?.width;
        return {
            docked: v?.docked === true,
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
    const save = () => {
        const { docked, dockWidth, dockCollapsed } = get();
        writeDock(storage, { docked, width: dockWidth, collapsed: dockCollapsed });
    };
    return {
        docked: saved.docked,
        dockWidth: saved.width,
        dockCollapsed: saved.collapsed,
        setDocked(docked) {
            set({ docked });
            save();
        },
        setDockSize(width, collapsed) {
            const { dockWidth } = get();
            const next = !collapsed && Number.isFinite(width) && width >= DOCK_MIN ? Math.round(width) : dockWidth;
            set({ dockWidth: next, dockCollapsed: collapsed });
            save();
        },
    };
}
