// The item graph the analyses run on: the open items (status not closed) as vertices, and an edge
// from what must finish first to what waits: each open blocker to the item it blocks, each child to
// its parent, and each ancestor's open blockers to every descendant (.claude/rules/analysis.md).
import { ancestors, isClosed, type Model } from "./model.ts";

export interface Graph {
    /** The open items, in the file's order. */
    readonly vertices: readonly string[];
    /** Each open item → the open items that wait on it, in the file's order. */
    readonly succ: ReadonlyMap<string, readonly string[]>;
    /** Each open item → the open items it waits on, in the file's order. */
    readonly pred: ReadonlyMap<string, readonly string[]>;
    /** Each open item's strongly connected component, named by its first member in the file. */
    readonly component: ReadonlyMap<string, string>;
}

export function buildGraph(model: Model): Graph {
    const vertices = [...model.items.keys()].filter((id) => !isClosed(model, id));
    const open = new Set(vertices);
    const succ = new Map<string, Set<string>>(vertices.map((v) => [v, new Set()]));
    const pred = new Map<string, Set<string>>(vertices.map((v) => [v, new Set()]));
    const link = (first: string, then: string) => {
        if (first !== then && open.has(first) && open.has(then)) {
            succ.get(first)?.add(then);
            pred.get(then)?.add(first);
        }
    };
    for (const id of vertices) {
        const item = model.items.get(id);
        if (item === undefined) continue;
        for (const b of item.blockedBy) link(b, id);
        if (item.parent !== null) link(id, item.parent);
        for (const a of ancestors(model, id)) {
            for (const b of model.items.get(a)?.blockedBy ?? []) link(b, id);
        }
    }
    const sorted = (map: Map<string, Set<string>>) =>
        new Map([...map].map(([k, vs]) => [k, [...vs].toSorted((a, b) => rank(model, a) - rank(model, b))] as const));
    const s = sorted(succ);
    return { vertices, succ: s, pred: sorted(pred), component: components(vertices, s) };
}

function rank(model: Model, id: string): number {
    return model.order.get(id) ?? 0;
}

/**
 * Each vertex's strongly connected component (Tarjan's, without recursion, so a long chain can't
 * overflow the stack), named by its first member in `vertices`' order.
 */
export function components(
    vertices: readonly string[],
    succ: ReadonlyMap<string, readonly string[]>,
): Map<string, string> {
    const place = new Map(vertices.map((v, i) => [v, i] as const));
    const index = new Map<string, number>();
    const low = new Map<string, number>();
    const stack: string[] = [];
    const onStack = new Set<string>();
    const component = new Map<string, string>();
    let counter = 0;
    for (const root of vertices) {
        if (index.has(root)) continue;
        const frames: { v: string; next: number }[] = [{ v: root, next: 0 }];
        index.set(root, counter);
        low.set(root, counter++);
        stack.push(root);
        onStack.add(root);
        while (frames.length > 0) {
            const frame = frames[frames.length - 1];
            if (frame === undefined) break;
            const out = succ.get(frame.v) ?? [];
            const w = out[frame.next++];
            if (w !== undefined) {
                if (!index.has(w)) {
                    index.set(w, counter);
                    low.set(w, counter++);
                    stack.push(w);
                    onStack.add(w);
                    frames.push({ v: w, next: 0 });
                } else if (onStack.has(w)) {
                    low.set(frame.v, Math.min(low.get(frame.v) ?? 0, index.get(w) ?? 0));
                }
                continue;
            }
            frames.pop();
            const parent = frames[frames.length - 1];
            if (parent !== undefined) low.set(parent.v, Math.min(low.get(parent.v) ?? 0, low.get(frame.v) ?? 0));
            if (low.get(frame.v) === index.get(frame.v)) {
                const members: string[] = [];
                for (let m = stack.pop(); m !== undefined; m = stack.pop()) {
                    onStack.delete(m);
                    members.push(m);
                    if (m === frame.v) break;
                }
                const name = members.reduce((a, b) => ((place.get(a) ?? 0) <= (place.get(b) ?? 0) ? a : b));
                for (const m of members) component.set(m, name);
            }
        }
    }
    return component;
}

/**
 * The vertices in an order where each comes after everything with an edge to it, the first in the
 * file first at ties; edges inside a component are left out, so a cycle doesn't stop it.
 */
export function topoOrder(model: Model, graph: Graph): string[] {
    const indegree = new Map<string, number>();
    for (const v of graph.vertices) indegree.set(v, 0);
    for (const v of graph.vertices) {
        for (const w of graph.succ.get(v) ?? []) {
            if (graph.component.get(v) !== graph.component.get(w)) indegree.set(w, (indegree.get(w) ?? 0) + 1);
        }
    }
    const heap = new MinHeap((id: string) => rank(model, id));
    for (const v of graph.vertices) if (indegree.get(v) === 0) heap.push(v);
    const order: string[] = [];
    for (let v = heap.pop(); v !== undefined; v = heap.pop()) {
        order.push(v);
        for (const w of graph.succ.get(v) ?? []) {
            if (graph.component.get(v) === graph.component.get(w)) continue;
            const d = (indegree.get(w) ?? 0) - 1;
            indegree.set(w, d);
            if (d === 0) heap.push(w);
        }
    }
    return order;
}

/** A binary min-heap on a numeric key. */
class MinHeap<T> {
    private readonly items: T[] = [];
    private readonly key: (item: T) => number;

    constructor(key: (item: T) => number) {
        this.key = key;
    }

    push(item: T): void {
        const a = this.items;
        a.push(item);
        let i = a.length - 1;
        while (i > 0) {
            const up = (i - 1) >> 1;
            if (this.at(up) <= this.at(i)) break;
            this.swap(i, up);
            i = up;
        }
    }

    pop(): T | undefined {
        const a = this.items;
        const top = a[0];
        const last = a.pop();
        if (a.length > 0 && last !== undefined) {
            a[0] = last;
            let i = 0;
            for (;;) {
                const l = 2 * i + 1;
                const r = l + 1;
                let m = i;
                if (l < a.length && this.at(l) < this.at(m)) m = l;
                if (r < a.length && this.at(r) < this.at(m)) m = r;
                if (m === i) break;
                this.swap(i, m);
                i = m;
            }
        }
        return top;
    }

    private at(i: number): number {
        const item = this.items[i];
        return item === undefined ? Infinity : this.key(item);
    }

    private swap(i: number, j: number): void {
        const a = this.items;
        const t = a[i] as T;
        a[i] = a[j] as T;
        a[j] = t;
    }
}
