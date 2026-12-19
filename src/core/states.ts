// Each item's state, derived from its status's category and `startable`, its blockers and its
// ancestors' blockers, and for a parent from its children's. No status is named here
// (.claude/rules/analysis.md; #354, section 4).
import { ancestors, isClosed, openChildren, type Model } from "./model.ts";

/** done: closed; inProgress: active; notReady: open but not startable; waiting: blocked; ready. */
export type State = "done" | "inProgress" | "notReady" | "waiting" | "ready";

export const STATES: readonly State[] = ["ready", "inProgress", "waiting", "notReady", "done"];

/** A state's words, for text; notReady is shown under its status's own name instead (stateLabel). */
export const STATE_NAMES: Readonly<Record<State, string>> = {
    done: "Done",
    inProgress: "In progress",
    notReady: "Not ready",
    waiting: "Waiting",
    ready: "Ready",
};

/** One open blocker an item waits on: `blocker` blocks `who`, the item itself or one of its ancestors. */
export interface Wait {
    readonly who: string;
    readonly blocker: string;
}

/** The open blockers the item waits on: its own, then its parent's, and so on up. */
export function waitingOn(model: Model, id: string): Wait[] {
    const found: Wait[] = [];
    for (const who of [id, ...ancestors(model, id)]) {
        for (const blocker of model.items.get(who)?.blockedBy ?? []) {
            if (!isClosed(model, blocker)) found.push({ who, blocker });
        }
    }
    return found;
}

/** A leaf's state (or a parent's with no open children). */
function leafState(model: Model, id: string): State {
    const status = model.status.get(id);
    if (status?.category === "closed") return "done";
    if (status?.category === "active") return "inProgress";
    if (status?.startable === false) return "notReady";
    return waitingOn(model, id).length > 0 ? "waiting" : "ready";
}

/**
 * Every item's state. A closed item is done. An open parent's comes from its open children's: ready
 * if any is ready; not ready if all are; in progress if any is in progress (and none is ready);
 * waiting otherwise. A parent with no open children is read as a leaf.
 */
export function deriveStates(model: Model): Map<string, State> {
    const states = new Map<string, State>();
    // Deepest first, so a parent's children are settled before it.
    const ids = [...model.items.keys()].toSorted((a, b) => (model.depth.get(b) ?? 0) - (model.depth.get(a) ?? 0));
    for (const id of ids) {
        const open = isClosed(model, id) ? [] : openChildren(model, id);
        if (open.length === 0) {
            states.set(id, leafState(model, id));
            continue;
        }
        const kids = open.map((c) => states.get(c) ?? leafState(model, c));
        if (kids.includes("ready")) states.set(id, "ready");
        else if (kids.every((s) => s === "notReady")) states.set(id, "notReady");
        else if (kids.includes("inProgress")) states.set(id, "inProgress");
        else states.set(id, "waiting");
    }
    return states;
}

/**
 * A state as text: a not-ready item under its status's name (a parent under its first not-ready
 * child's), any other under the state's own.
 */
export function stateLabel(model: Model, states: ReadonlyMap<string, State>, id: string): string {
    const state = states.get(id) ?? "ready";
    if (state !== "notReady") return STATE_NAMES[state];
    let at = id;
    for (;;) {
        const child = openChildren(model, at).find((c) => states.get(c) === "notReady");
        if (child === undefined) return model.status.get(at)?.name ?? STATE_NAMES.notReady;
        at = child;
    }
}
