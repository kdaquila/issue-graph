// Click-to-trace and the highlights, as marks on the visible nodes and edges. Pure: no DOM, no React.
// The trace walks the analysis' item graph, so inherited edges (an ancestor's blockers wait on every
// descendant) and the hierarchy's own (a child before its parent) are in it (.claude/rules/page.md).
import type { Analysis } from "../core/analyse.ts";
import { ancestors, isClosed } from "../core/model.ts";
import { coverMap, type View } from "./view.ts";

export type Highlight = "none" | "ready" | "critical" | "stalled";

export const HIGHLIGHTS: readonly { readonly id: Highlight; readonly name: string }[] = [
    { id: "none", name: "Nothing" },
    { id: "ready", name: "Ready" },
    { id: "critical", name: "Longest chain" },
    { id: "stalled", name: "Not ready, holding work up" },
];

export interface Trace {
    /** The selected item and its open descendants: what was clicked. */
    readonly seeds: ReadonlySet<string>;
    /** What they wait on, at any distance. */
    readonly up: ReadonlySet<string>;
    /** What waits on them, at any distance. */
    readonly down: ReadonlySet<string>;
    /** The selected item's ancestors: links into them count as waits of the selection's too. */
    readonly lineage: ReadonlySet<string>;
}

/** Everything upstream and downstream of an item (and, for a parent, of its open descendants). */
export function trace(analysis: Analysis, id: string): Trace {
    const { model, graph } = analysis;
    const seeds = new Set([id]);
    if (!isClosed(model, id)) {
        const stack = [...(model.children.get(id) ?? [])];
        for (let c = stack.pop(); c !== undefined; c = stack.pop()) {
            if (isClosed(model, c) || seeds.has(c)) continue;
            seeds.add(c);
            stack.push(...(model.children.get(c) ?? []));
        }
    }
    const walk = (next: ReadonlyMap<string, readonly string[]>): Set<string> => {
        const found = new Set<string>();
        const stack = [...seeds];
        for (let v = stack.pop(); v !== undefined; v = stack.pop()) {
            for (const w of next.get(v) ?? []) {
                if (seeds.has(w) || found.has(w)) continue;
                found.add(w);
                stack.push(w);
            }
        }
        return found;
    };
    return { seeds, up: walk(graph.pred), down: walk(graph.succ), lineage: new Set(ancestors(model, id)) };
}

/** A visible node's mark: selected, upstream, downstream, lit by a highlight, or faded. */
export type NodeMark = "selected" | "up" | "down" | "lit" | "faded" | "plain";
export type EdgeMark = "up" | "down" | "faded" | "plain";

export interface Marks {
    readonly nodes: ReadonlyMap<string, NodeMark>;
    readonly edges: ReadonlyMap<string, EdgeMark>;
}

/** The items a highlight lights: work items for Ready, the chain, or the stalled items and what they hold. */
export function highlighted(analysis: Analysis, highlight: Highlight): Set<string> {
    switch (highlight) {
        case "none":
            return new Set();
        case "ready":
            return new Set(analysis.ready);
        case "critical":
            return new Set(analysis.critical.path);
        case "stalled":
            return new Set(analysis.stalled.flatMap((s) => [s.item, ...s.folded, ...s.held]));
    }
}

/**
 * The marks for a view: a selection's trace wins over a highlight; with neither, everything is plain.
 * A node takes the mark of anything it stands for (a closed box's hidden descendants included).
 */
export function marks(analysis: Analysis, view: View, selected: string | null, highlight: Highlight): Marks {
    const nodes = new Map<string, NodeMark>();
    const edges = new Map<string, EdgeMark>();
    const cover = coverMap(view);
    if (selected !== null && view.standIn.has(selected)) {
        const t = trace(analysis, selected);
        const selfAndLineage = (id: string) => t.seeds.has(id) || t.lineage.has(id);
        for (const n of view.nodes) {
            const items = cover.get(n.id) ?? [n.id];
            const mark: NodeMark = items.includes(selected)
                ? "selected"
                : n.kind === "box" && t.lineage.has(n.id)
                  ? "plain"
                  : items.some((i) => t.up.has(i))
                    ? "up"
                    : items.some((i) => t.down.has(i) || (t.seeds.has(i) && i !== selected))
                      ? "down"
                      : n.kind === "box"
                        ? "plain"
                        : "faded";
            nodes.set(n.id, mark);
        }
        for (const e of view.edges) {
            const up = e.links.some((l) => t.up.has(l.blocker) && (t.up.has(l.item) || selfAndLineage(l.item)));
            const down = e.links.some((l) => t.down.has(l.item) && (t.down.has(l.blocker) || t.seeds.has(l.blocker)));
            edges.set(e.id, up ? "up" : down ? "down" : "faded");
        }
        return { nodes, edges };
    }
    if (highlight === "none") return { nodes, edges };
    const lit = highlighted(analysis, highlight);
    for (const n of view.nodes) {
        const items = cover.get(n.id) ?? [n.id];
        nodes.set(n.id, items.some((i) => lit.has(i)) ? "lit" : n.kind === "box" ? "plain" : "faded");
    }
    for (const e of view.edges) {
        edges.set(e.id, e.links.some((l) => lit.has(l.blocker) && lit.has(l.item)) ? "plain" : "faded");
    }
    return { nodes, edges };
}
