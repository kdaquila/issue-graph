// The analyses: what's ready and in flight, the critical path, the not-ready items that hold work
// up, the cycles and the checks, all from an input alone, memoised on it
// (.claude/rules/analysis.md; #354, sections 4, 6 and 8).
import type { Input } from "../../schema/input.ts";
import { findCycles, runChecks, type Check } from "./checks.ts";
import { buildGraph, topoOrder, type Graph } from "./graph.ts";
import { buildModel, isClosed, openChildren, type Model } from "./model.ts";
import { deriveStates, type State } from "./states.ts";

/** A not-ready item and the work it holds up. */
export interface Stall {
    readonly item: string;
    /** The open work items downstream of it that aren't themselves not ready, in the file's order. */
    readonly held: readonly string[];
    /** Its not-ready descendants that hold up exactly what it does, listed with it instead of alone. */
    readonly folded: readonly string[];
}

export interface CriticalPath {
    /** The longest chain of open items, first to last; links inside a cycle are left out. */
    readonly path: readonly string[];
    /** Its length in items, a parent with open children counting 0 (its children count). */
    readonly length: number;
}

export interface Analysis {
    readonly model: Model;
    readonly graph: Graph;
    readonly states: ReadonlyMap<string, State>;
    /** The work items (open, with no open children) that are ready, in the order to take them. */
    readonly ready: readonly string[];
    /** The work items in progress, in the same order. */
    readonly inFlight: readonly string[];
    readonly critical: CriticalPath;
    /** The not-ready items holding work up, most held up first. */
    readonly stalled: readonly Stall[];
    /** Open items that wait on each other, each group in the file's order. */
    readonly cycles: readonly (readonly string[])[];
    readonly checks: readonly Check[];
}

const memo = new WeakMap<Input, Analysis>();

/**
 * Everything the report, the checks and the page show, from a valid input (validateInput has passed
 * it). Memoised on the input object: the same input gives the same analysis back, uncomputed.
 */
export function analyse(input: Input): Analysis {
    const known = memo.get(input);
    if (known !== undefined) return known;
    const model = buildModel(input);
    const graph = buildGraph(model);
    const states = deriveStates(model);
    const work = workItems(model);
    const order = takeOrder(model);
    const cycles = findCycles(model, graph);
    const analysis: Analysis = {
        model,
        graph,
        states,
        ready: order(work.filter((id) => states.get(id) === "ready")),
        inFlight: order(work.filter((id) => states.get(id) === "inProgress")),
        critical: criticalPath(model, graph),
        stalled: stalled(model, graph, states, new Set(work)),
        cycles,
        checks: runChecks(model, cycles),
    };
    memo.set(input, analysis);
    return analysis;
}

/** The open items with no open children: what gets built. */
function workItems(model: Model): string[] {
    return [...model.items.keys()].filter((id) => !isClosed(model, id) && openChildren(model, id).length === 0);
}

/**
 * The order to take items in: by the profile's sort field's option order (no value last), then
 * the file's order.
 */
function takeOrder(model: Model): (ids: string[]) => string[] {
    const sortField = model.input.profile?.sortField;
    const field = model.input.meta.fields?.find((f) => f.id === sortField);
    const options = new Map((field?.options ?? []).map((o, i) => [o.id, i] as const));
    const rank = (id: string) => {
        const value = sortField === undefined ? undefined : model.items.get(id)?.fields?.[sortField];
        return typeof value === "string" ? (options.get(value) ?? options.size) : options.size;
    };
    const place = (id: string) => model.order.get(id) ?? 0;
    return (ids) => ids.toSorted((a, b) => rank(a) - rank(b) || place(a) - place(b));
}

/**
 * The longest path through the open items, links inside a cycle left out, counted in items (a
 * parent with open children counts 0, as its children are counted). Of equal ones, the one ending,
 * then passing, earliest in the file.
 */
function criticalPath(model: Model, graph: Graph): CriticalPath {
    const best = new Map<string, number>();
    const back = new Map<string, string | null>();
    const place = (id: string) => model.order.get(id) ?? 0;
    const better = (a: string, b: string) =>
        (best.get(a) ?? 0) > (best.get(b) ?? 0) || ((best.get(a) ?? 0) === (best.get(b) ?? 0) && place(a) < place(b));
    for (const v of topoOrder(model, graph)) {
        let top: string | null = null;
        for (const u of graph.pred.get(v) ?? []) {
            if (graph.component.get(u) === graph.component.get(v)) continue;
            if (top === null || better(u, top)) top = u;
        }
        back.set(v, top);
        const weight = openChildren(model, v).length > 0 ? 0 : 1;
        best.set(v, weight + (top === null ? 0 : (best.get(top) ?? 0)));
    }
    let end: string | null = null;
    for (const v of best.keys()) if (end === null || better(v, end)) end = v;
    if (end === null) return { path: [], length: 0 };
    const length = best.get(end) ?? 0;
    const path: string[] = [];
    for (let at: string | null = end; at !== null; at = back.get(at) ?? null) path.push(at);
    return { path: path.toReversed(), length };
}

/** Whether two sets hold the same items. */
function same(a: ReadonlySet<string>, b: ReadonlySet<string> | undefined): boolean {
    return b !== undefined && a.size === b.size && [...a].every((x) => b.has(x));
}

/**
 * Each not-ready open item with work downstream of it that isn't itself not ready, most held up
 * first, then in the file's order. A not-ready item holding up exactly what its not-ready parent
 * does is folded into the parent's entry (and on up, to the highest such ancestor), so a parent of
 * not-ready items reads once.
 */
function stalled(model: Model, graph: Graph, states: ReadonlyMap<string, State>, work: ReadonlySet<string>): Stall[] {
    const heldBy = new Map<string, Set<string>>();
    for (const n of graph.vertices) {
        if (states.get(n) !== "notReady") continue;
        const seen = new Set<string>();
        const todo = [n];
        for (let v = todo.pop(); v !== undefined; v = todo.pop()) {
            for (const w of graph.succ.get(v) ?? []) {
                if (w !== n && !seen.has(w)) {
                    seen.add(w);
                    todo.push(w);
                }
            }
        }
        const held = new Set([...seen].filter((w) => work.has(w) && states.get(w) !== "notReady"));
        if (held.size > 0) heldBy.set(n, held);
    }
    // Each folded item's entry: its parent's, or where its parent is folded to.
    const target = new Map<string, string>();
    const top = (id: string): string => {
        const known = target.get(id);
        if (known !== undefined) return known;
        const parent = model.items.get(id)?.parent ?? null;
        const held = heldBy.get(id);
        const to = parent !== null && held !== undefined && same(held, heldBy.get(parent)) ? top(parent) : id;
        target.set(id, to);
        return to;
    };
    const folded = new Map<string, string[]>();
    for (const n of heldBy.keys()) {
        const to = top(n);
        if (to !== n) folded.set(to, [...(folded.get(to) ?? []), n]);
    }
    const place = (id: string) => model.order.get(id) ?? 0;
    const byPlace = (ids: Iterable<string>) => [...ids].toSorted((a, b) => place(a) - place(b));
    const found: Stall[] = [];
    for (const [n, held] of heldBy) {
        if (top(n) !== n) continue;
        found.push({ item: n, held: byPlace(held), folded: byPlace(folded.get(n) ?? []) });
    }
    return found.toSorted((a, b) => b.held.length - a.held.length || place(a.item) - place(b.item));
}
