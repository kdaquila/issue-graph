// The store's edit slice (#361): the snapshot as loaded (`base`), the pending edits laid over it
// with undo and redo, and what follows from them: the input and analysis on screen, the verdict
// that gates export, and the marks the graph draws. Pending edits are kept in localStorage per
// source with the snapshot each was made on (.claude/rules/page.md).
import { Value } from "typebox/value";
import type { StoreApi } from "zustand";
import { Op } from "../../schema/changeset.ts";
import type { Input } from "../../schema/input.ts";
import { analyse, type Analysis } from "../core/analyse.ts";
import { applyOps, type Applied } from "../core/apply.ts";
import {
    changeMarks,
    clearEdits,
    fold,
    judge,
    NO_MARKS,
    opKey,
    linkRefusal,
    mayBringError,
    newErrors,
    parentRefusal,
    withdraw,
    type Change,
    type Edit,
    type Marks,
    type Verdict,
} from "./edits.ts";
import type { GraphState } from "./store.ts";

/** The last export: when, and each op it held (by `opKey`), for "Clear exported edits". */
export interface Exported {
    readonly at: string;
    readonly keys: readonly string[];
}

export interface EditState {
    /** The snapshot as loaded, before any edit. `input` is it with the edits applied. */
    readonly base: Input | null;
    readonly edits: readonly Edit[];
    /** The edits' ops, one array per change (applyOps is memoised on it). */
    readonly ops: readonly Op[];
    readonly applied: Applied | null;
    readonly verdict: Verdict;
    readonly marks: Marks;
    /** Earlier edit lists, the last the most recent, for undo; and the undone ones, for redo. */
    readonly past: readonly (readonly Edit[])[];
    readonly future: readonly (readonly Edit[])[];
    readonly exported: Exported | null;
    /** Whether the Changes dialog is open (#52): the bar's Changes (n) opens it. */
    readonly changesOpen: boolean;

    /** Folds a change into the edits, as one step to undo. */
    edit(change: Change): void;
    /**
     * Adds a link dragged on the graph (#376): `blocker` now blocks `item`, as one undo step, unless
     * it's a self-link, already there, or brings in an error the edits didn't have (a cycle, an
     * ancestor or descendant link). Returns why it was refused, or null once added.
     *
     * `amend`: the edit list a dangling arrow's removal made (#63). While it's still the current one,
     * the link joins that step rather than making its own, so a move finished from a dangling arrow
     * is one undo step, as a move dropped on a card is; and where the two fold to nothing (an end let
     * go on empty canvas, then dropped back on its own card), the step is gone.
     */
    link(blocker: string, item: string, amend?: readonly Edit[]): string | null;
    /**
     * Why `link` would refuse a link from `blocker` to `item`, without adding it, or null if it
     * wouldn't (#2). The blocker picker asks it of the options it shows, judging in full only those
     * `mayBringError` flags; `link` itself always judges in full.
     */
    linkRefused(blocker: string, item: string): string | null;
    /**
     * Moves `item` under `parent` (null: to the top level), as one undo step: the panel's Parent
     * picker, and Children's "Add a child" (#82). Refused, saying why, if it's where it already is,
     * would loop, or brings in an error the edits didn't have (past the source's depth or children
     * limits, a link to an ancestor or descendant, a cycle). Returns why, or null once moved.
     */
    reparent(item: string, parent: string | null): string | null;
    /** Why `reparent` would refuse, without moving anything, or null if it wouldn't (#82). */
    parentRefused(item: string, parent: string | null): string | null;
    /** Removes a blocked-by link, as one undo step: a selected arrow's Delete or × (#31). */
    unlink(blocker: string, item: string): void;
    /**
     * Moves a link to new ends, an arrow's end dragged to another card (#31): the old link removed
     * and the new one added, as one undo step, judged as `link` judges a drop. Returns why it was
     * refused, or null once moved.
     */
    relink(from: { blocker: string; item: string }, to: { blocker: string; item: string }): string | null;
    /** Takes back one pending op. */
    withdrawEdit(index: number): void;
    undo(): void;
    redo(): void;
    /** Records that the edits as they are now were exported. */
    markExported(at: string): void;
    /** Drops the ops last exported, unchanged since. */
    clearExported(): void;
    discardAll(): void;
    /** Opens or closes the Changes dialog; the selection, the view and the panel stay as they are. */
    setChangesOpen(open: boolean): void;
}

const EDITS_KEY = "issue-graph:edits:1:";
const HISTORY = 200;

/** The localStorage key for a source's pending edits, as the view's (`viewKey`). */
export function editsKey(input: Input): string {
    return `${EDITS_KEY}${input.source.kind}:${input.source.name ?? ""}`;
}

interface SavedEdits {
    edits: Edit[];
    exported: Exported | null;
}

function readEdits(storage: Storage | undefined, input: Input): SavedEdits {
    try {
        const raw = storage?.getItem(editsKey(input));
        if (raw === null || raw === undefined) return { edits: [], exported: null };
        const v = JSON.parse(raw) as Partial<SavedEdits>;
        const saved: unknown[] = Array.isArray(v.edits) ? v.edits : [];
        // A `create` saved before the app stopped making new items (#9) is dropped below, so the
        // ops naming its `new:n` ref go with it, rather than staying to block export.
        const created = new Set(
            saved.flatMap((e) => {
                const op = (e as { op?: { op?: unknown; ref?: unknown } } | null)?.op;
                return op?.op === "create" && typeof op.ref === "string" ? [op.ref] : [];
            }),
        );
        const namesCreated = (op: Op) =>
            created.has(op.item) ||
            (op.op === "setParent" && op.parent !== null && created.has(op.parent)) ||
            ((op.op === "addBlocker" || op.op === "removeBlocker") && created.has(op.blocker));
        const edits = saved.filter(
            (e): e is Edit =>
                // Each op must be a whole changeset op: a malformed one (a hand edit, another
                // version) would throw in applyOps on every load, so it's dropped here.
                typeof e === "object" &&
                e !== null &&
                typeof (e as Edit).asOf === "string" &&
                !Number.isNaN(Date.parse((e as Edit).asOf)) &&
                Value.Check(Op, (e as Edit).op) &&
                !namesCreated((e as Edit).op),
        );
        const ex = v.exported;
        const exported =
            ex !== null && ex !== undefined && typeof ex.at === "string" && Array.isArray(ex.keys) ? ex : null;
        return { edits, exported };
    } catch {
        return { edits: [], exported: null };
    }
}

function writeEdits(storage: Storage | undefined, input: Input, saved: SavedEdits): void {
    try {
        if (saved.edits.length === 0 && saved.exported === null) storage?.removeItem(editsKey(input));
        else storage?.setItem(editsKey(input), JSON.stringify(saved));
    } catch {
        // A full or refused store loses the edits on reload only: they're still on the page.
    }
}

const NO_VERDICT: Verdict = { errors: [], warnings: [] };

/** Everything that follows from the snapshot and the edits. */
export function derive(
    base: Input,
    edits: readonly Edit[],
): Pick<EditState, "ops" | "applied" | "verdict" | "marks"> & { input: Input; analysis: Analysis } {
    const ops = edits.map((e) => e.op);
    const applied = applyOps(base, ops);
    const analysis = analyse(applied.input);
    const verdict = edits.length === 0 ? NO_VERDICT : judge(base, edits, applied, analyse(base), analysis);
    return { ops, applied, verdict, marks: changeMarks(edits), input: applied.input, analysis };
}

/**
 * Judges a link from `blocker` to `item` over the edits as they stand, for drag to link (#376), the
 * blocker picker (#2) and moving an arrow's end (#31) alike: why it's refused (a self-link, one
 * already there, or an error the edits didn't have, such as a cycle or an ancestor or descendant
 * link), or the edits with it. A move passes the link it replaces as `replacing`, folded in first.
 */
function judgeLink(
    state: Pick<EditState, "base" | "edits" | "verdict"> & { analysis: Analysis | null },
    blocker: string,
    item: string,
    replacing?: { blocker: string; item: string },
): { refused: string } | { edits: readonly Edit[] } {
    const { base, edits, analysis, verdict } = state;
    if (base === null || analysis === null) return { refused: "Nothing is loaded." };
    const refused = linkRefusal(analysis.model, blocker, item);
    if (refused !== null) return { refused };
    const before = replacing === undefined ? edits : fold(base, edits, { kind: "removeBlocker", ...replacing });
    const next = fold(base, before, { kind: "addBlocker", item, blocker });
    const brought = newErrors(verdict, derive(base, next).verdict);
    if (brought[0] !== undefined) return { refused: `Not linked: ${brought[0].message}` };
    return { edits: next };
}

/** Judges moving `item` under `parent` over the edits as they stand, as `judgeLink` judges a link (#82). */
function judgeParent(
    state: Pick<EditState, "base" | "edits" | "verdict"> & { analysis: Analysis | null },
    item: string,
    parent: string | null,
): { refused: string } | { edits: readonly Edit[] } {
    const { base, edits, analysis, verdict } = state;
    if (base === null || analysis === null) return { refused: "Nothing is loaded." };
    const refused = parentRefusal(analysis.model, item, parent);
    if (refused !== null) return { refused };
    const next = fold(base, edits, { kind: "setParent", item, parent });
    const brought = newErrors(verdict, derive(base, next).verdict);
    if (brought[0] !== undefined) return { refused: `Not moved: ${brought[0].message}` };
    return { edits: next };
}

/** The slice's initial state, and what `setLoaded` sets when a new snapshot comes in. */
export function loadEdits(storage: Storage | undefined, base: Input) {
    const saved = readEdits(storage, base);
    return { base, edits: saved.edits, exported: saved.exported, past: [], future: [], ...derive(base, saved.edits) };
}

export function createEditSlice(
    set: StoreApi<GraphState>["setState"],
    get: StoreApi<GraphState>["getState"],
    storage: Storage | undefined,
): EditState {
    /** Moves to a new edit list: recomputes, keeps the selection only if its item still exists, saves. */
    const commit = (
        edits: readonly Edit[],
        history: Pick<EditState, "past" | "future">,
        exported?: Exported | null,
    ) => {
        const { base, selected } = get();
        if (base === null) return;
        const next = derive(base, edits);
        const keep = selected !== null && next.analysis.model.items.has(selected);
        const ex = exported === undefined ? get().exported : exported;
        set({ edits, ...history, ...next, exported: ex, selected: keep ? selected : null });
        writeEdits(storage, base, { edits: [...edits], exported: ex });
    };
    const push = (edits: readonly Edit[], exported?: Exported | null) => {
        const { past, edits: now } = get();
        commit(edits, { past: [...past, now].slice(-HISTORY), future: [] }, exported);
    };
    return {
        base: null,
        edits: [],
        ops: [],
        applied: null,
        verdict: NO_VERDICT,
        marks: NO_MARKS,
        past: [],
        future: [],
        exported: null,
        changesOpen: false,

        edit(change) {
            const { base, edits } = get();
            if (base === null) return;
            const next = fold(base, edits, change);
            if (next.length === edits.length && next.every((e, i) => e === edits[i])) return;
            push(next);
        },
        link(blocker, item, amend) {
            const judged = judgeLink(get(), blocker, item);
            if ("refused" in judged) return judged.refused;
            const { past, edits } = get();
            const before = past.at(-1);
            if (amend === undefined || amend !== edits || before === undefined) {
                push(judged.edits);
                return null;
            }
            // Back to the list before the removal: the step is gone; else it replaces the removal.
            const same =
                before.length === judged.edits.length &&
                before.every((e, i) => {
                    const n = judged.edits[i];
                    return n !== undefined && opKey(e.op) === opKey(n.op);
                });
            if (same) commit(before, { past: past.slice(0, -1), future: [] });
            else commit(judged.edits, { past, future: [] });
            return null;
        },
        linkRefused(blocker, item) {
            const state = get();
            const { analysis } = state;
            const clear =
                analysis !== null &&
                linkRefusal(analysis.model, blocker, item) === null &&
                !mayBringError(analysis, blocker, item);
            if (clear) return null;
            const judged = judgeLink(state, blocker, item);
            return "refused" in judged ? judged.refused : null;
        },
        reparent(item, parent) {
            const judged = judgeParent(get(), item, parent);
            if ("refused" in judged) return judged.refused;
            push(judged.edits);
            return null;
        },
        parentRefused(item, parent) {
            const judged = judgeParent(get(), item, parent);
            return "refused" in judged ? judged.refused : null;
        },
        unlink(blocker, item) {
            get().edit({ kind: "removeBlocker", item, blocker });
        },
        relink(from, to) {
            const { analysis } = get();
            if (analysis?.model.items.get(from.item)?.blockedBy.includes(from.blocker) !== true) {
                return "That link is gone.";
            }
            const judged = judgeLink(get(), to.blocker, to.item, from);
            if ("refused" in judged) return judged.refused;
            push(judged.edits);
            return null;
        },
        withdrawEdit(index) {
            push(withdraw(get().edits, index));
        },
        undo() {
            const { past, future, edits } = get();
            const prev = past.at(-1);
            if (prev === undefined) return;
            commit(prev, { past: past.slice(0, -1), future: [edits, ...future] });
        },
        redo() {
            const { past, future, edits } = get();
            const next = future[0];
            if (next === undefined) return;
            commit(next, { past: [...past, edits], future: future.slice(1) });
        },
        markExported(at) {
            const { base, edits } = get();
            const exported = { at, keys: edits.map((e) => opKey(e.op)) };
            set({ exported });
            if (base !== null) writeEdits(storage, base, { edits: [...edits], exported });
        },
        clearExported() {
            const { exported, edits } = get();
            if (exported === null) return;
            const keys = new Set(exported.keys);
            push(
                clearEdits(edits, (e) => keys.has(opKey(e.op))),
                null,
            );
        },
        discardAll() {
            push([], null);
        },
        setChangesOpen(changesOpen) {
            set({ changesOpen });
        },
    };
}
