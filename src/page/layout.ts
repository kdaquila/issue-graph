// The view as an ELK graph, and ELK's answer as positions: one compound, layered, left-to-right
// layout, each open box laid out with what's in it (INCLUDE_CHILDREN), a fixed seed and the file's
// order, so the same view always gives the same picture (.claude/rules/page.md; #354, section 9).
// Pure: the ELK instance is passed in (a Web Worker on the page, elk.bundled in the tests).
import type { ElkExtendedEdge, ElkNode, LayoutOptions } from "elkjs/lib/elk-api.js";
import { selectedNode, type View } from "./view.ts";

/** A card's size, in the graph's units (CSS pixels at zoom 1): its two-line header (#64). */
export const CARD = { width: 248, height: 62 } as const;
/** An open box's two-line header's height (#64): `.box-hd` in `style.css`, its border included. */
export const BOX_HEADER = 56;
/** The room a box keeps round what's in it: its header and a gap of 8 on top. */
export const BOX_PADDING = { top: BOX_HEADER + 8, left: 20, bottom: 20, right: 20 } as const;

const SHARED: LayoutOptions = {
    "elk.algorithm": "layered",
    "elk.direction": "RIGHT",
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.randomSeed": "1",
    "elk.spacing.nodeNode": "24",
    "elk.layered.spacing.nodeNodeBetweenLayers": "56",
    "elk.spacing.edgeNode": "16",
    "elk.spacing.edgeEdge": "10",
    "elk.layered.spacing.edgeNodeBetweenLayers": "16",
    "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
};

const ROOT: LayoutOptions = {
    ...SHARED,
    "elk.hierarchyHandling": "INCLUDE_CHILDREN",
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    "elk.json.edgeCoords": "ROOT",
    "elk.spacing.componentComponent": "40",
    "elk.aspectRatio": "1.8",
    // Left-aligned (#20): an open box is one node in the root's layering, so its layer is as wide
    // as the box, and a card in that layer was centred in it. Compacting left moves every top-level
    // node as far left as its links and its neighbours allow. Root only: in a box, ELK throws
    // ("Invalid hitboxes for scanline constraint calculation").
    "elk.layered.compaction.postCompaction.strategy": "LEFT",
};

/** A box is at least this wide, so its header's key, state and title fit. */
export const BOX_MIN_WIDTH = 380;

const BOX: LayoutOptions = {
    ...SHARED,
    "elk.nodeSize.constraints": "MINIMUM_SIZE",
    "elk.nodeSize.minimum": `(${BOX_MIN_WIDTH}, ${BOX_PADDING.top + CARD.height + BOX_PADDING.bottom})`,
    "elk.padding": `[top=${BOX_PADDING.top},left=${BOX_PADDING.left},bottom=${BOX_PADDING.bottom},right=${BOX_PADDING.right}]`,
};

/**
 * ELK's ids: every item's and edge's own id behind a prefix, and the root's without one, so no
 * item id (they're the producer's strings, "root" included) can collide with the root or an edge.
 */
const ROOT_ID = "root";
const nodeId = (id: string) => `n:${id}`;
const edgeId = (id: string) => `e:${id}`;
const gridId = (box: string) => `g:${box}`;
const isGrid = (elkId: string) => elkId.startsWith("g:");
const ownId = (elkId: string) => elkId.slice(2);

/** The aspect ratio (width over height) a box's grid of unlinked children aims for. */
export const GRID_ASPECT_RATIO = 1;

/**
 * A box's unlinked children, packed into a grid: an ELK node of its own, drawn as nothing, laid out
 * by rectpacking. ELK ignores wrapping, component packing and aspect ratio on a nested graph under
 * INCLUDE_CHILDREN (#373), but lays a node with another algorithm out on its own, as one block.
 */
const GRID: LayoutOptions = {
    "elk.algorithm": "rectpacking",
    "elk.aspectRatio": String(GRID_ASPECT_RATIO),
    "elk.spacing.nodeNode": "24",
    "elk.padding": "[top=0,left=0,bottom=0,right=0]",
    "elk.rectpacking.trybox": "false",
};

/** The view as an ELK graph; each edge is placed in the innermost box holding both its ends. */
export function toElk(view: View): ElkNode {
    const root: ElkNode = { id: ROOT_ID, layoutOptions: ROOT, children: [], edges: [] };
    const elk = new Map<string | null, ElkNode>([[null, root]]);
    for (const n of view.nodes) {
        const node: ElkNode =
            n.kind === "box"
                ? { id: nodeId(n.id), layoutOptions: BOX, children: [], edges: [] }
                : { id: nodeId(n.id), width: CARD.width, height: CARD.height };
        elk.set(n.id, node);
        elk.get(n.parent)?.children?.push(node);
    }
    const chain = (id: string): string[] => {
        const up: string[] = [];
        for (let p = view.byId.get(id)?.parent ?? null; p !== null; p = view.byId.get(p)?.parent ?? null) up.push(p);
        return up;
    };
    // What a drawn link touches from outside: each end and its boxes below the link's own box.
    const linked = new Set<string>();
    for (const e of view.edges) {
        const above = new Set(chain(e.source));
        const holder = chain(e.target).find((p) => above.has(p)) ?? null;
        const edge: ElkExtendedEdge = { id: edgeId(e.id), sources: [nodeId(e.source)], targets: [nodeId(e.target)] };
        elk.get(holder)?.edges?.push(edge);
        for (const end of [e.source, e.target]) {
            linked.add(end);
            for (const p of chain(end)) {
                if (p === holder) break;
                linked.add(p);
            }
        }
    }
    // Wrap each box's unlinked children (no drawn link reaches them, or anything in them, from
    // outside) into a grid; linked siblings keep their layers beside it.
    for (const n of view.nodes) {
        if (n.kind !== "box") continue;
        const box = elk.get(n.id);
        const loose = n.children.filter((c) => view.byId.has(c) && !linked.has(c));
        if (box?.children === undefined || loose.length < 2) continue;
        const ids = new Set(loose.map(nodeId));
        const grid: ElkNode = { id: gridId(n.id), layoutOptions: GRID, children: [] };
        const kept: ElkNode[] = [];
        for (const c of box.children) {
            if (!ids.has(c.id)) kept.push(c);
            else {
                if (grid.children?.length === 0) kept.push(grid);
                grid.children?.push(c);
            }
        }
        box.children = kept;
    }
    return root;
}

export interface Box {
    /** Relative to the box it's in (or the graph, at the top level), as React Flow wants a child's. */
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

export interface Point {
    readonly x: number;
    readonly y: number;
}

export interface Layout {
    readonly nodes: ReadonlyMap<string, Box>;
    /** Each edge's route, in the graph's coordinates. */
    readonly edges: ReadonlyMap<string, readonly Point[]>;
    readonly width: number;
    readonly height: number;
}

/** ELK's answer as positions and routes. */
export function fromElk(result: ElkNode): Layout {
    const nodes = new Map<string, Box>();
    const edges = new Map<string, Point[]>();
    const walk = (node: ElkNode, dx = 0, dy = 0): void => {
        for (const c of node.children ?? []) {
            if (isGrid(c.id)) {
                // A grid is drawn as nothing: its children sit in its box, offset by its place.
                walk(c, dx + (c.x ?? 0), dy + (c.y ?? 0));
                continue;
            }
            nodes.set(ownId(c.id), {
                x: dx + (c.x ?? 0),
                y: dy + (c.y ?? 0),
                width: c.width ?? CARD.width,
                height: c.height ?? CARD.height,
            });
            walk(c);
        }
        for (const e of node.edges ?? []) {
            const points: Point[] = [];
            for (const s of (e as ElkExtendedEdge).sections ?? []) {
                points.push(s.startPoint, ...(s.bendPoints ?? []), s.endPoint);
            }
            edges.set(
                ownId(e.id),
                points.map(({ x, y }) => ({ x, y })),
            );
        }
    };
    walk(result);
    return { nodes, edges, width: result.width ?? 0, height: result.height ?? 0 };
}

/** Where a node sits in the graph's coordinates: its own place plus its boxes'. */
export function absolute(layout: Layout, view: View, id: string): Box | undefined {
    const own = layout.nodes.get(id);
    if (own === undefined) return undefined;
    let { x, y } = own;
    for (let p = view.byId.get(id)?.parent ?? null; p !== null; p = view.byId.get(p)?.parent ?? null) {
        const box = layout.nodes.get(p);
        if (box !== undefined) {
            x += box.x;
            y += box.y;
        }
    }
    return { x, y, width: own.width, height: own.height };
}

/** React Flow's viewport: the graph's origin on screen, and the zoom. */
export interface Viewport {
    readonly x: number;
    readonly y: number;
    readonly zoom: number;
}

/**
 * The viewport that leaves `id`'s ▸ or ▾ at the same place on screen in the picture `after` as it
 * had in `before`, at the same zoom (#26, #95): opening or closing a box moves what's beside it,
 * never the view, nor the toggle under the pointer. The toggle sits at the left end of a card or an
 * open box's header, the same distance in from the left (`style.css`), centred on its height: a
 * card's 62, a header's 56, so a card that opens keeps its top left 3 higher. Unchanged when the
 * item isn't in both.
 */
export function keepInPlace(
    id: string,
    before: { readonly layout: Layout; readonly view: View },
    after: { readonly layout: Layout; readonly view: View },
    viewport: Viewport,
): Viewport {
    const was = absolute(before.layout, before.view, id);
    const now = absolute(after.layout, after.view, id);
    if (was === undefined || now === undefined) return viewport;
    const { zoom } = viewport;
    const dy = toggleMiddle(before.view, id) - toggleMiddle(after.view, id);
    return { x: viewport.x + (was.x - now.x) * zoom, y: viewport.y + (was.y - now.y + dy) * zoom, zoom };
}

/**
 * The viewport that holds the picture still as a fresh snapshot replaces it (#140), at the same
 * zoom: one node of both pictures keeps its place on screen, the selected one (or the box standing
 * for it) if it's in view, else the one nearest the middle of the view. Unchanged when they share none.
 */
export function holdView(
    before: { readonly layout: Layout; readonly view: View },
    after: { readonly layout: Layout; readonly view: View },
    viewport: Viewport,
    size: { readonly width: number; readonly height: number },
    selected: string | null,
): Viewport {
    const { x, y, zoom } = viewport;
    const picked = selectedNode(before.view, selected);
    let best: string | null = null;
    let least = Infinity;
    for (const id of before.view.byId.keys()) {
        const box = absolute(before.layout, before.view, id);
        if (box === undefined || !after.view.byId.has(id)) continue;
        // By its toggle, the point `keepInPlace` keeps: an open box can be far wider than the view.
        const left = box.x * zoom + x;
        const top = (box.y + toggleMiddle(before.view, id)) * zoom + y;
        const inView = left >= 0 && left <= size.width && top >= 0 && top <= size.height;
        if (id === picked && inView) {
            best = id;
            break;
        }
        const away = Math.hypot(left - size.width / 2, top - size.height / 2);
        if (away < least) {
            least = away;
            best = id;
        }
    }
    if (best === null) return viewport;
    const held = keepInPlace(best, before, after, viewport);
    return held.x === x && held.y === y ? viewport : held;
}

/** How far down from a node's top its ▸ or ▾ is centred: a card's middle, or its box's header's. */
export function toggleMiddle(view: View, id: string): number {
    return view.byId.get(id)?.kind === "box" ? BOX_HEADER / 2 : CARD.height / 2;
}

/** Anything that lays an ELK graph out: the page's worker, or ELK itself in the tests. */
export type LayoutEngine = (graph: ElkNode) => Promise<ElkNode>;

const COMPACTION = "elk.layered.compaction.postCompaction.strategy";

/**
 * Lays a graph out, and if ELK refuses it with the root compacted left (#20), lays it out again
 * without: ELK's compactor throws in a box, and a centred picture beats none.
 */
export async function layOut(elk: LayoutEngine, graph: ElkNode): Promise<ElkNode> {
    try {
        return await elk(structuredClone(graph));
    } catch (error) {
        if (graph.layoutOptions?.[COMPACTION] === undefined) throw error;
        const { [COMPACTION]: _dropped, ...rest } = graph.layoutOptions;
        return elk({ ...structuredClone(graph), layoutOptions: rest });
    }
}
