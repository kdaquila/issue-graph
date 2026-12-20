// The analyses: the item graph, the critical path, the cycles and the checks, all from an input
// alone, memoised on it. No status is interpreted: open or closed is the status's category
// (.claude/rules/analysis.md; #354, sections 6 and 8; #8).
import type { Input } from "../../schema/input.ts";
import { findCycles, runChecks, type Check } from "./checks.ts";
import { buildGraph, topoOrder, type Graph } from "./graph.ts";
import { buildModel, openChildren, type Model } from "./model.ts";

export interface CriticalPath {
    /** The longest chain of open items, first to last; links inside a cycle are left out. */
    readonly path: readonly string[];
    /** Its length in items, a parent with open children counting 0 (its children count). */
    readonly length: number;
}

export interface Analysis {
    readonly model: Model;
    readonly graph: Graph;
    readonly critical: CriticalPath;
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
    const cycles = findCycles(model, graph);
    const analysis: Analysis = {
        model,
        graph,
        critical: criticalPath(model, graph),
        cycles,
        checks: runChecks(model, cycles),
    };
    memo.set(input, analysis);
    return analysis;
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
