// What the graph shows for a set of open boxes: the visible items (the top level, and the children
// of every open box), each item's visible stand-in, and the blocked-by links drawn between stand-ins,
// merged with a count. Pure: no DOM, no React (.claude/rules/page.md; #354, section 9).
import type { Analysis } from "../core/analyse.ts";
import { isAncestor, isClosed, type Model } from "../core/model.ts";
import { subtree } from "./filters.ts";

export interface ViewOptions {
    /** The parents opened into boxes. */
    readonly expanded: ReadonlySet<string>;
    /** Whether closed items are shown; an open item's closed ancestors always are. */
    readonly showDone: boolean;
    /** The items the filters keep (null: no filter). The rest are hidden, unless they hold a kept item. */
    readonly matches?: ReadonlySet<string> | null;
    /**
     * Under's item (#130), or null: it's drawn at the top level, and nothing outside its subtree is,
     * its ancestors included, though they hold kept items.
     */
    readonly under?: string | null;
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
 * with a shown descendant; with Under (#130), only those in its item's subtree, so its ancestors
 * never show.
 */
export function shownItems(
    model: Model,
    showDone: boolean,
    matches: ReadonlySet<string> | null = null,
    under: string | null = null,
): Set<string> {
    const shown = new Set<string>();
    const inside = under === null ? null : subtree(model, under);
    const ids = [...model.items.keys()].toSorted((a, b) => (model.depth.get(b) ?? 0) - (model.depth.get(a) ?? 0));
    for (const id of ids) {
        if (inside !== null && !inside.has(id)) continue;
        const kids = model.children.get(id) ?? NONE;
        const own = (showDone || !isClosed(model, id)) && (matches === null || matches.has(id));
        if (own || kids.some((c) => shown.has(c))) shown.add(id);
    }
    return shown;
}

/**
 * The parents that can open: those with a shown child. Expand all opens these, so it never opens an
 * item the filters hide, nor (with Under, #130) one of Under's hidden ancestors.
 */
export function openable(
    model: Model,
    showDone: boolean,
    matches: ReadonlySet<string> | null = null,
    under: string | null = null,
): Set<string> {
    const shown = shownItems(model, showDone, matches, under);
    return new Set([...shown].filter((id) => (model.children.get(id) ?? NONE).some((c) => shown.has(c))));
}

export function buildView(analysis: Analysis, options: ViewOptions): View {
    const { model } = analysis;
    const under = options.under ?? null;
    const shown = shownItems(model, options.showDone, options.matches ?? null, under);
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
    // Under's item is the one top-level node (#130); else the tree's roots.
    const tops = under === null ? model.roots : [under];
    for (const r of tops) if (shown.has(r)) visit(r, null);

    const byId = new Map(nodes.map((n) => [n.id, n] as const));
    const merged = new Map<string, { source: string; target: string; links: Link[] }>();
    const draw = (link: Link): void => {
        const { blocker, item } = link;
        const t = standIn.get(item);
        const s = standIn.get(blocker);
        if (s === undefined || t === undefined || s === t) return; // hidden, or inside one closed box
        if (!options.showDone && (isClosed(model, blocker) || isClosed(model, item))) return;
        if (isAncestor(model, s, t) || isAncestor(model, t, s)) return; // inside an open box
        const id = `${s}->${t}`;
        const entry = merged.get(id) ?? { source: s, target: t, links: [] };
        entry.links.push(link);
        merged.set(id, entry);
    };
    for (const item of model.items.values()) {
        for (const blocker of item.blockedBy) draw({ blocker, item: item.id });
    }
    const edges: ViewEdge[] = [...merged].map(([id, e]) => ({
        id,
        source: e.source,
        target: e.target,
        links: e.links,
        crossing: e.links.some((l) => model.items.get(l.blocker)?.parent !== model.items.get(l.item)?.parent),
        met: e.links.every((l) => isClosed(model, l.blocker) || isClosed(model, l.item)),
    }));
    return { nodes, byId, standIn, edges };
}

/** What a visible node stands for: itself, and, for a card, every shown item under it. */
export function covers(view: View, id: string): string[] {
    return [...view.standIn].filter(([, s]) => s === id).map(([item]) => item);
}

/**
 * The node a selection draws on (#117: the only one it changes): the selected item's own, or the
 * closed box standing for it; none with nothing selected or the item not shown.
 */
export function selectedNode(view: View, selected: string | null): string | null {
    return selected === null ? null : (view.standIn.get(selected) ?? null);
}
