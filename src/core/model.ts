// The model: an input's items indexed, with what isn't stored derived from what is: children (from
// `parent`), "blocks" (from `blockedBy`), each item's level and its open or closed state (from its
// status's category). Plain TypeScript: no DOM, no network (.claude/rules/analysis.md).
import type { Input, Item, Status } from "../../schema/input.ts";

export interface Model {
    readonly input: Input;
    /** Every item, by id. */
    readonly items: ReadonlyMap<string, Item>;
    /** Each item's place in the file: the tie-break wherever an order is needed. */
    readonly order: ReadonlyMap<string, number>;
    /** Each item's status. */
    readonly status: ReadonlyMap<string, Status>;
    /** Each item's children, by `rank`, then the file's order (unranked ones last). */
    readonly children: ReadonlyMap<string, readonly string[]>;
    /** The items each one blocks: `blockedBy` inverted, in the file's order. */
    readonly blocks: ReadonlyMap<string, readonly string[]>;
    /** The top-level items, in the file's order. */
    readonly roots: readonly string[];
    /** Each item's level: 1 at the top, 2 under a level-1 item, and so on. */
    readonly depth: ReadonlyMap<string, number>;
}

const NONE: readonly string[] = [];

/** The model of a valid input (validateInput has passed it, so every reference resolves). */
export function buildModel(input: Input): Model {
    const items = new Map<string, Item>();
    const order = new Map<string, number>();
    input.items.forEach((item, i) => {
        if (!items.has(item.id)) {
            items.set(item.id, item);
            order.set(item.id, i);
        }
    });
    const statuses = new Map(input.meta.statuses.map((s) => [s.id, s] as const));
    const status = new Map<string, Status>();
    const children = new Map<string, string[]>();
    const blocks = new Map<string, string[]>();
    const roots: string[] = [];
    for (const item of items.values()) {
        const s = statuses.get(item.status);
        if (s !== undefined) status.set(item.id, s);
        if (item.parent === null || !items.has(item.parent)) roots.push(item.id);
        else push(children, item.parent, item.id);
        for (const b of item.blockedBy) if (items.has(b)) push(blocks, b, item.id);
    }
    for (const list of children.values()) {
        list.sort((a, b) => {
            const ra = items.get(a)?.rank ?? Infinity;
            const rb = items.get(b)?.rank ?? Infinity;
            return ra === rb ? (order.get(a) ?? 0) - (order.get(b) ?? 0) : ra < rb ? -1 : 1;
        });
    }
    // Levels, top down; an item on a parent loop (which the validator refuses) gets none.
    const depth = new Map<string, number>();
    const stack: [string, number][] = roots.map((id) => [id, 1]);
    for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
        const [id, d] = next;
        if (depth.has(id)) continue;
        depth.set(id, d);
        for (const c of children.get(id) ?? NONE) stack.push([c, d + 1]);
    }
    return { input, items, order, status, children, blocks, roots, depth };
}

function push(map: Map<string, string[]>, key: string, value: string): void {
    const list = map.get(key);
    if (list === undefined) map.set(key, [value]);
    else list.push(value);
}

/** Whether the item's status is closed (done, or won't be). */
export function isClosed(model: Model, id: string): boolean {
    return model.status.get(id)?.category === "closed";
}

/** The item's ancestors, its parent first; it stops at a loop rather than run forever. */
export function ancestors(model: Model, id: string): string[] {
    const found: string[] = [];
    const seen = new Set([id]);
    for (let up = model.items.get(id)?.parent ?? null; up !== null && !seen.has(up);) {
        found.push(up);
        seen.add(up);
        up = model.items.get(up)?.parent ?? null;
    }
    return found;
}

/** Whether `a` is `b`'s ancestor. */
export function isAncestor(model: Model, a: string, b: string): boolean {
    return ancestors(model, b).includes(a);
}

/** The item's children whose status isn't closed. */
export function openChildren(model: Model, id: string): string[] {
    return (model.children.get(id) ?? NONE).filter((c) => !isClosed(model, c));
}

/** How people refer to an item: its `key` (such as `#312`), else its id. */
export function label(model: Model, id: string): string {
    return model.items.get(id)?.key ?? id;
}

/** Sorts ids by their place in the file. */
export function byOrder(model: Model, ids: Iterable<string>): string[] {
    return [...ids].toSorted((a, b) => (model.order.get(a) ?? 0) - (model.order.get(b) ?? 0));
}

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
