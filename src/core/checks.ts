// The checks: what can never work (errors), what can go (warnings), and what's worth knowing
// (notes), from the model alone (.claude/rules/analysis.md; #354, section 8).
import type { Graph } from "./graph.ts";
import { ancestors, byOrder, isAncestor, isClosed, label, type Model } from "./model.ts";

export type CheckLevel = "error" | "warning" | "note";

export type CheckKind =
    | "selfLink" // an item blocked by itself
    | "ancestorLink" // a blocked-by link between an item and its own ancestor or descendant
    | "cycle" // items that wait on each other, through links or the hierarchy
    | "tooDeep" // past the profile's maxDepth
    | "sourceDepth" // past the source's limits.maxDepth
    | "tooManyChildren" // past the source's limits.maxChildren
    | "tooManyLinks" // past the source's limits.maxLinks, either way
    | "redundantLink" // a link a parent's link already implies
    | "crossingLink"; // a link between items under different parents

export interface Check {
    readonly level: CheckLevel;
    readonly kind: CheckKind;
    /** The items it's about, the one it's reported on first. */
    readonly items: readonly string[];
    readonly message: string;
}

const LEVELS: readonly CheckLevel[] = ["error", "warning", "note"];

/**
 * Every check, errors first, then warnings, then notes; within each, in the file's order of the
 * item each is reported on. The links checked are the open items' open links: a closed one waits on
 * nothing. Depth past the profile's convention is checked on open items, the source's limits on all.
 */
export function runChecks(model: Model, cycles: readonly (readonly string[])[]): Check[] {
    const found: Check[] = [];
    const add = (level: CheckLevel, kind: CheckKind, items: string[], message: string) =>
        found.push({ level, kind, items, message });
    const k = (id: string) => label(model, id);
    const limits = model.input.source.limits;
    const maxDepth = model.input.profile?.maxDepth;

    for (const [id, item] of model.items) {
        const open = !isClosed(model, id);
        const depth = model.depth.get(id) ?? 1;
        const under = () =>
            ancestors(model, id)
                .toReversed()
                .map((a) => k(a))
                .join(" › ");
        if (open && maxDepth !== undefined && depth > maxDepth) {
            add("error", "tooDeep", [id], `${k(id)} is at level ${depth}, under ${under()}: past ${maxDepth} levels.`);
        }
        if (limits?.maxDepth !== undefined && depth > limits.maxDepth) {
            add(
                "error",
                "sourceDepth",
                [id],
                `${k(id)} is at level ${depth}, under ${under()}: past the source's limit of ${limits.maxDepth}.`,
            );
        }
        const children = model.children.get(id)?.length ?? 0;
        if (limits?.maxChildren !== undefined && children > limits.maxChildren) {
            add(
                "error",
                "tooManyChildren",
                [id],
                `${k(id)} has ${children} children, past the source's limit of ${limits.maxChildren}.`,
            );
        }
        const blocks = model.blocks.get(id)?.length ?? 0;
        if (limits?.maxLinks !== undefined) {
            if (item.blockedBy.length > limits.maxLinks) {
                add(
                    "error",
                    "tooManyLinks",
                    [id],
                    `${k(id)} is blocked by ${item.blockedBy.length} items, past the source's limit of ${limits.maxLinks}.`,
                );
            }
            if (blocks > limits.maxLinks) {
                add(
                    "error",
                    "tooManyLinks",
                    [id],
                    `${k(id)} blocks ${blocks} items, past the source's limit of ${limits.maxLinks}.`,
                );
            }
        }
        if (!open) continue;

        for (const b of item.blockedBy) {
            if (isClosed(model, b)) continue;
            if (b === id) {
                add("error", "selfLink", [id], `${k(id)} is blocked by itself: it can never start.`);
                continue;
            }
            if (isAncestor(model, b, id) || isAncestor(model, id, b)) {
                const which = isAncestor(model, b, id) ? "ancestor" : "descendant";
                add(
                    "error",
                    "ancestorLink",
                    [id, b],
                    `${k(id)} is blocked by ${k(b)}, its own ${which}: it can never start.`,
                );
                continue;
            }
            const implied = impliedBy(model, b, id);
            if (implied !== undefined) {
                add(
                    "warning",
                    "redundantLink",
                    [id, b],
                    `${k(id)}'s blocker ${k(b)} is implied by ${k(implied.item)} blocked by ${k(implied.blocker)}: the link can go.`,
                );
            }
            const pa = item.parent;
            const pb = model.items.get(b)?.parent ?? null;
            if (pa !== pb) {
                add(
                    "note",
                    "crossingLink",
                    [id, b],
                    `${k(b)} (under ${pb === null ? "the top" : k(pb)}) blocks ${k(id)} (under ${pa === null ? "the top" : k(pa)}): a link across parents.`,
                );
            }
        }
    }

    for (const cycle of cycles) {
        add("error", "cycle", [...cycle], `These wait on each other, so none can finish: ${cycle.map(k).join(", ")}.`);
    }

    const first = (c: Check) => model.order.get(c.items[0] ?? "") ?? 0;
    return found.toSorted((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || first(a) - first(b));
}

/**
 * The link that already implies "`blocker` blocks `item`", if one does: some ancestor-or-self of
 * the item is blocked by some ancestor-or-self of the blocker, other than the link itself. An item
 * waits on its ancestors' blockers, and a parent finishes after its children.
 */
function impliedBy(model: Model, blocker: string, item: string): { item: string; blocker: string } | undefined {
    const ups = [blocker, ...ancestors(model, blocker)];
    for (const y of [item, ...ancestors(model, item)]) {
        const by = model.items.get(y)?.blockedBy ?? [];
        for (const x of ups) {
            if (x === blocker && y === item) continue;
            if (by.includes(x)) return { item: y, blocker: x };
        }
    }
    return undefined;
}

/** The cycles: each strongly connected component of more than one open item, in the file's order. */
export function findCycles(model: Model, graph: Graph): string[][] {
    const groups = new Map<string, string[]>();
    for (const v of graph.vertices) {
        const c = graph.component.get(v) ?? v;
        const list = groups.get(c);
        if (list === undefined) groups.set(c, [v]);
        else list.push(v);
    }
    const cycles = [...groups.values()].filter((g) => g.length > 1).map((g) => byOrder(model, g));
    return cycles.toSorted((a, b) => (model.order.get(a[0] ?? "") ?? 0) - (model.order.get(b[0] ?? "") ?? 0));
}
