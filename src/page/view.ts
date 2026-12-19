// What the graph shows for a set of open boxes: the visible items (the top level, and the children
// of every open box), each item's visible stand-in, and the blocked-by links drawn between stand-ins,
// merged with a count. Pure: no DOM, no React (.claude/rules/page.md; #354, section 9).
import type { Analysis } from "../core/analyse.ts";
import { isAncestor, isClosed, type Model } from "../core/model.ts";

export interface ViewOptions {
    /** The parents opened into boxes. */
    readonly expanded: ReadonlySet<string>;
    /** Whether closed items are shown; an open item's closed ancestors always are. */
    readonly showDone: boolean;
    /** The items the filters keep (null: no filter). The rest are hidden, unless they hold a kept item. */
    readonly matches?: ReadonlySet<string> | null;
    /** The pending edits' links (#361): added ones are marked, removed ones drawn faded. */
    readonly links?: {
        /** Added links, as `blocker>item`. */
        readonly added: ReadonlySet<string>;
        readonly removed: readonly Link[];
    };
}

export interface ViewNode {
    readonly id: string;
    /** The box it's drawn in, or null at the top level. */
    readonly parent: string | null;
    /** A box shows its children; a card stands for itself and everything under it. */
    readonly kind: "card" | "box";
    /** Its shown children, whether or not it's open (a card with children has a ▸). */
    readonly children: readonly string[];
}

/** One blocked-by link: `blocker` must finish before `item`. */
export interface Link {
    readonly blocker: string;
    readonly item: string;
}

export interface ViewEdge {
    /** `source->target`, the two stand-ins. */
    readonly id: string;
    readonly source: string;
    readonly target: string;
    /** The links it stands for, in the file's order. */
    readonly links: readonly Link[];
    /** Whether any of its links runs between items under different parents (a crossing link). */
    readonly crossing: boolean;
    /** Whether every one of its links is met (its blocker, or the item, is closed). */
    readonly met: boolean;
    /** Whether any of its links is added by a pending edit. */
    readonly added: boolean;
    /** Whether it stands for links a pending edit removes (drawn faded, apart from the rest). */
    readonly removed: boolean;
}

export interface View {
    /** The visible items, each box before what's in it, siblings in their parent's order. */
    readonly nodes: readonly ViewNode[];
    readonly byId: ReadonlyMap<string, ViewNode>;
    /** Every shown item's stand-in: itself if visible, else its highest closed-box ancestor. */
    readonly standIn: ReadonlyMap<string, string>;
    readonly edges: readonly ViewEdge[];
}

const NONE: readonly string[] = [];

/**
 * The items shown at all: open ones (closed ones too if asked) that the filters keep, and any item
 * with a shown descendant.
 */
export function shownItems(model: Model, showDone: boolean, matches: ReadonlySet<string> | null = null): Set<string> {
    const shown = new Set<string>();
    const ids = [...model.items.keys()].toSorted((a, b) => (model.depth.get(b) ?? 0) - (model.depth.get(a) ?? 0));
    for (const id of ids) {
        const kids = model.children.get(id) ?? NONE;
        const own = (showDone || !isClosed(model, id)) && (matches === null || matches.has(id));
        if (own || kids.some((c) => shown.has(c))) shown.add(id);
    }
    return shown;
}

/** The parents that can open: those with a shown child. */
export function openable(model: Model, showDone: boolean, matches: ReadonlySet<string> | null = null): Set<string> {
    const shown = shownItems(model, showDone, matches);
    return new Set([...shown].filter((id) => (model.children.get(id) ?? NONE).some((c) => shown.has(c))));
}

export function buildView(analysis: Analysis, options: ViewOptions): View {
    const { model } = analysis;
    const shown = shownItems(model, options.showDone, options.matches ?? null);
    const nodes: ViewNode[] = [];
    const standIn = new Map<string, string>();

    // Depth first, so a box comes before what's in it.
    const visit = (id: string, parent: string | null): void => {
        const children = (model.children.get(id) ?? NONE).filter((c) => shown.has(c));
        const open = children.length > 0 && options.expanded.has(id);
        nodes.push({ id, parent, kind: open ? "box" : "card", children });
        standIn.set(id, id);
        if (open) for (const c of children) visit(c, id);
        else for (const c of children) hide(c, id);
    };
    const hide = (id: string, by: string): void => {
        standIn.set(id, by);
        for (const c of model.children.get(id) ?? NONE) if (shown.has(c)) hide(c, by);
    };
    for (const r of model.roots) if (shown.has(r)) visit(r, null);

    const byId = new Map(nodes.map((n) => [n.id, n] as const));
    const merged = new Map<string, { source: string; target: string; links: Link[]; removed: boolean }>();
    const draw = (link: Link, removed: boolean): void => {
        const { blocker, item } = link;
        const t = standIn.get(item);
        const s = standIn.get(blocker);
        if (s === undefined || t === undefined || s === t) return; // hidden, or inside one closed box
        if (!options.showDone && (isClosed(model, blocker) || isClosed(model, item))) return;
        if (isAncestor(model, s, t) || isAncestor(model, t, s)) return; // inside an open box
        const id = `${s}->${t}${removed ? ":removed" : ""}`;
        const entry = merged.get(id) ?? { source: s, target: t, links: [], removed };
        entry.links.push(link);
        merged.set(id, entry);
    };
    for (const item of model.items.values()) {
        for (const blocker of item.blockedBy) draw({ blocker, item: item.id }, false);
    }
    for (const link of options.links?.removed ?? []) {
        if (model.items.has(link.blocker) && model.items.has(link.item)) draw(link, true);
    }
    const added = options.links?.added;
    const edges: ViewEdge[] = [...merged].map(([id, e]) => ({
        id,
        source: e.source,
        target: e.target,
        links: e.links,
        crossing: e.links.some((l) => model.items.get(l.blocker)?.parent !== model.items.get(l.item)?.parent),
        met: e.links.every((l) => isClosed(model, l.blocker) || isClosed(model, l.item)),
        added: !e.removed && added !== undefined && e.links.some((l) => added.has(`${l.blocker}>${l.item}`)),
        removed: e.removed,
    }));
    return { nodes, byId, standIn, edges };
}

/** What a visible node stands for: itself, and, for a card, every shown item under it. */
export function covers(view: View, id: string): string[] {
    return [...view.standIn].filter(([, s]) => s === id).map(([item]) => item);
}

/** Each visible node's covered items, for every node at once. */
export function coverMap(view: View): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const [item, s] of view.standIn) {
        const list = map.get(s);
        if (list === undefined) map.set(s, [item]);
        else list.push(item);
    }
    return map;
}

/**
 * With a filter on, each visible node's count of the kept items it stands for (itself included), so
 * a closed box says "n match"; a node kept only for what's inside it counts 0 of its own.
 */
export function matchCounts(view: View, matches: ReadonlySet<string>): Map<string, number> {
    const out = new Map<string, number>();
    for (const [item, s] of view.standIn) if (matches.has(item)) out.set(s, (out.get(s) ?? 0) + 1);
    return out;
}
