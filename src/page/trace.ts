// Click-to-trace, as marks on the visible nodes and edges. Pure: no DOM, no React.
// The trace walks the analysis' item graph, so inherited edges (an ancestor's blockers wait on every
// descendant) and the hierarchy's own (a child before its parent) are in it (.claude/rules/page.md).
import type { Analysis } from "../core/analyse.ts";
import { ancestors, isClosed } from "../core/model.ts";
import { coverMap, type View } from "./view.ts";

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

/**
 * A visible node's mark (#39): `selected` (the clicked item, or the node standing for it), `up` (in
 * the selection's set: what it waits on, and a selected parent's open descendants), or `plain`.
 * The first two draw the selected state, the last the unselected one:
 * nothing is faded, and what waits on the selection is plain like the rest.
 */
export type NodeMark = "selected" | "up" | "plain";
/** An edge's mark: on the selection's upstream, or plain. */
export type EdgeMark = "up" | "plain";

export interface Marks {
    readonly nodes: ReadonlyMap<string, NodeMark>;
    readonly edges: ReadonlyMap<string, EdgeMark>;
}

/**
 * The marks for a view: a selection's trace; with nothing selected, everything is plain.
 * A node takes the mark of anything it stands for (a closed box's hidden descendants included); an
 * open box that's an ancestor of the selection stays plain, its contents marked for themselves.
 */
export function marks(analysis: Analysis, view: View, selected: string | null): Marks {
    const nodes = new Map<string, NodeMark>();
    const edges = new Map<string, EdgeMark>();
    if (selected === null || !view.standIn.has(selected)) return { nodes, edges };
    const cover = coverMap(view);
    const t = trace(analysis, selected);
    const selfAndLineage = (id: string) => t.seeds.has(id) || t.lineage.has(id);
    for (const n of view.nodes) {
        const items = cover.get(n.id) ?? [n.id];
        const mark: NodeMark = items.includes(selected)
            ? "selected"
            : n.kind === "box" && t.lineage.has(n.id)
              ? "plain"
              : items.some((i) => t.up.has(i) || t.seeds.has(i))
                ? "up"
                : "plain";
        nodes.set(n.id, mark);
    }
    for (const e of view.edges) {
        const up = e.links.some((l) => t.up.has(l.blocker) && (t.up.has(l.item) || selfAndLineage(l.item)));
        edges.set(e.id, up ? "up" : "plain");
    }
    return { nodes, edges };
}
