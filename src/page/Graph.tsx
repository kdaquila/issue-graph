// The graph: the view laid out by ELK, drawn by React Flow. Cards and boxes are React Flow nodes
// (a box's children carry its `parentId`); links are drawn along ELK's routes. Laying out runs in
// the engine (a Web Worker on the page); the last picture stays up until the next one is ready.
import Alert from "@mui/material/Alert";
import Tooltip from "@mui/material/Tooltip";
import {
    Background,
    Controls,
    EdgeLabelRenderer,
    getBezierPath,
    Handle,
    Position,
    ReactFlow,
    ReactFlowProvider,
    useConnectionStore,
    useReactFlow,
    useViewportStore,
    type Connection,
    type Edge,
    type EdgeProps,
    type FinalConnectionState,
    type Node,
    type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
    memo,
    useCallback,
    useContext,
    type MouseEvent,
    type ReactElement,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import { label, type Model } from "../core/model.ts";
import type { Swatch } from "./card-chip.ts";
import { CardChipSet, itemClass, statusName } from "./chips.tsx";
import { linkRefusal, type Edit } from "./edits.ts";
import type { Input } from "../../schema/input.ts";
import {
    absolute,
    BOX_MIN_WIDTH,
    BOX_PADDING,
    fromElk,
    holdView,
    keepInPlace,
    toElk,
    type Box,
    type Layout,
    type LayoutEngine,
    type Point,
} from "./layout.ts";
import { BoxMenu, mainOf, menuPoint, openFromKey, type BoxMenuAt } from "./BoxMenu.tsx";
import { typing } from "./EditControls.tsx";
import { cardChipsOf, GraphStoreContext, useGraph, type GraphState, type SelectedArrow } from "./store.ts";
import { filterView } from "./filter-store.ts";
import { STATUS, type Facet } from "./filters.ts";
import { CHEVRON_DOWN, CHEVRON_UP, Glyph } from "./glyph.tsx";
import { buildView, selectedNode, type Link as LinkPair, type View, type ViewEdge } from "./view.ts";

/**
 * `selected`: the selected item's node, it or the closed box standing for it (#117: the only one a
 * selection changes); `children`: its shown children (the toggle's badge, #110); `context`: with a
 * filter on, a node that holds kept items but isn't kept itself, drawn quieter.
 */
type ItemData = {
    selected: boolean;
    children: number;
    open: boolean;
    context: boolean;
    /** Whether it's an end of the selected arrow (#31). */
    end: boolean;
};
type CardNode = Node<ItemData, "card">;
type BoxNode = Node<ItemData, "box">;
/**
 * `selected`: the selected arrow (#31); `editable`: it stands for one link, removed with Delete or
 * the panel's Remove link (#40, #59); `grips`: which of its ends can be dragged, as React Flow's `reconnectable` takes it.
 */
type LinkData = {
    points: readonly Point[];
    edge: ViewEdge;
    selected: boolean;
    editable: boolean;
    grips: Grips;
};
/** Which ends of an arrow have a grip: both, its start (`source`), its end (`target`), or none. */
export type Grips = boolean | "source" | "target";
type LinkEdge = Edge<LinkData, "link">;

/**
 * A dangling arrow (#63): a link, new or with an end moved, let go on empty canvas, drawn from its
 * fixed end to a ghost end where it was let go, until its loose end is dropped on a card or it's
 * discarded. Page state only: it's never an op, never saved, and a reload discards it.
 */
export interface Dangling {
    /** The drawn node at its fixed end: a card, or a closed box standing in for the real item. */
    readonly node: string;
    /** Which end is fixed: the blocker's (`source`, the loose end is what it blocks) or the blocked item's. */
    readonly fixed: "source" | "target";
    /** The real item at the fixed end: the card's own, or a moved link's, even drawn on a closed box (#40). */
    readonly item: string;
    /** Where the loose end was let go, in the graph's units. */
    readonly at: Point;
    /**
     * For a moved end, the edit list its link's removal made, which finishing it amends (one undo
     * step); null for a new link, which adds nothing until it's finished.
     */
    readonly amend: readonly Edit[] | null;
}
/** The ghost node at a dangling arrow's loose end; `handle` is the type of the end it stands for. */
type GhostNode = Node<{ handle: "source" | "target" }, "ghost">;
type DanglingEdge = Edge<Record<string, never>, "dangling">;
type AnyNode = CardNode | BoxNode | GhostNode;
type AnyEdge = LinkEdge | DanglingEdge;
/** The ghost node's and the dangling arrow's ids: never an item's, which the graph's ids are. */
export const GHOST = "ig:ghost";
const DANGLING = "ig:dangling";

const nodeTypes = { card: memo(Card), box: memo(BoxHeader), ghost: memo(Ghost) };
const edgeTypes = { link: memo(Link), dangling: memo(DanglingLink) };

export function Graph({ engine }: { engine: LayoutEngine }) {
    return (
        <ReactFlowProvider>
            <GraphInner engine={engine} />
        </ReactFlowProvider>
    );
}

function GraphInner({ engine }: { engine: LayoutEngine }) {
    const analysis = useGraph((s) => s.analysis);
    const expanded = useGraph((s) => s.expanded);
    const { matches, showDone, under } = useGraph(filterView);
    const selected = useGraph((s) => s.selected);
    const select = useGraph((s) => s.select);
    const link = useGraph((s) => s.link);
    const arrow = useGraph((s) => s.arrow);
    const selectArrow = useGraph((s) => s.selectArrow);
    const followArrow = useGraph((s) => s.followArrow);
    const unlink = useGraph((s) => s.unlink);
    const relink = useGraph((s) => s.relink);
    const store = useContext(GraphStoreContext);
    const flow = useReactFlow();
    // A link let go on empty canvas (#63), at most one at a time.
    const [dangling, setDangling] = useState<Dangling | null>(null);
    // A link held by a drag, or started by a click on a handle (React Flow's click-to-connect), and
    // the kind of handle it's held from: an arrow's moved start is held from its target's (#31).
    const connecting = useConnectionStore((c) =>
        c.connection.inProgress ? c.connection.fromHandle.type : (c.connectionClickStartHandle?.type ?? null),
    );
    const [notice, setNotice] = useState<string | null>(null);
    // A box's right-click menu (#131), while one is open.
    const [boxMenu, setBoxMenu] = useState<BoxMenuAt | null>(null);

    const view = useMemo(
        () => (analysis === null ? null : buildView(analysis, { expanded, showDone, matches, under })),
        [analysis, expanded, showDone, matches, under],
    );
    const base = useGraph((s) => s.base);
    const [laid, setLaid] = useState<Laid | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (view === null) return;
        let live = true;
        engine(toElk(view)).then(
            (result) => {
                if (!live) return;
                setLaid({ view, layout: fromElk(result), base });
                setError(null);
                // A dangling arrow goes once its fixed end isn't drawn (a box opened round it, a filter, #63).
                setDangling((d) => (d !== null && !view.byId.has(d.node) ? null : d));
            },
            (e: unknown) => {
                if (live) setError(String(e));
            },
        );
        return () => {
            live = false;
        };
        // A new snapshot always makes a new view, so `base` lays nothing out by itself.
    }, [view, base, engine]);

    const pending = laid === null || laid.view !== view;
    const shown = laid?.view ?? null;
    const nodes = useMemo((): AnyNode[] => {
        if (laid === null) return [];
        const out: AnyNode[] = toNodes(
            laid.view,
            laid.layout,
            selectedNode(laid.view, selected),
            matches,
            arrow,
            dangling?.node ?? null,
        );
        return dangling === null ? out : [...out, ghostNode(dangling)];
    }, [laid, selected, matches, arrow, dangling]);
    const edges = useMemo((): AnyEdge[] => {
        if (laid === null) return [];
        const out: AnyEdge[] = toEdges(laid.view, laid.layout, arrow?.id ?? null);
        return dangling === null ? out : [...out, danglingEdge(dangling)];
    }, [laid, arrow, dangling]);

    // The dangling arrow is the selection (#63): selecting an item or an arrow discards it, as do a
    // new snapshot and an edit list other than the one its removal made (an undo brings the link
    // back: what's drawn matches what's pending).
    useEffect(
        () =>
            store?.subscribe((s, before) => {
                const chosen =
                    (s.selected !== before.selected && s.selected !== null) ||
                    (s.arrow !== before.arrow && s.arrow !== null);
                if (chosen || s.base !== before.base) setDangling(null);
                else if (s.edits !== before.edits)
                    setDangling((d) => (d !== null && d.amend !== null && d.amend !== s.edits ? null : d));
            }),
        [store],
    );
    // Escape, Delete or Backspace discards it (outside a text field for Delete and Backspace); a
    // moved end's removal stays pending.
    useEffect(() => {
        if (dangling === null) return;
        const onKey = (e: KeyboardEvent) => {
            const del = (e.key === "Delete" || e.key === "Backspace") && !typing(e.target);
            if (e.key !== "Escape" && !del) return;
            if (del) e.preventDefault();
            setDangling(null);
        };
        addEventListener("keydown", onKey);
        return () => removeEventListener("keydown", onKey);
    }, [dangling]);

    // The selected arrow follows what's drawn (#31): the same edge, or, once a box opens or closes
    // round it, the one drawn for its first link now; gone with it, it's cleared.
    useEffect(() => {
        if (arrow === null || pending || shown === null) return;
        const first = arrow.links[0];
        const edge =
            shown.edges.find((e) => e.id === arrow.id) ??
            shown.edges.find((e) => e.links.some((l) => l.blocker === first?.blocker && l.item === first?.item));
        const next = edge === undefined ? null : arrowOf(shown, edge);
        if (next === null || !sameArrow(arrow, next)) followArrow(next);
    }, [arrow, pending, shown, followArrow]);

    // Delete or Backspace removes the selected arrow's link, outside text fields (#31), and not while
    // the side panel shows Changes (#103), as the Changes dialog kept them from it (found by /code-review).
    const onChanges = useGraph((s) => s.panelView === "changes");
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.key !== "Delete" && e.key !== "Backspace") || typing(e.target) || onChanges) return;
            const only = arrow?.editable === true ? arrow.links[0] : undefined;
            if (only === undefined) return;
            e.preventDefault();
            unlink(only.blocker, only.item);
        };
        addEventListener("keydown", onKey);
        return () => removeEventListener("keydown", onKey);
    }, [arrow, unlink, onChanges]);

    // Drag to link (#376): from a card's right handle (the blocker) to another's left (what it
    // blocks). A self-link or one already there is refused while held; a cycle when dropped.
    // While an arrow's end is held (#40), what a drop would make is its link with that end moved,
    // not the drawn ends: an end drawn on a closed box stands for an item inside it.
    // The drop's target is the whole card under the pointer (#50): see `.react-flow__handle` in
    // style.css, which spreads the handle that takes the drop over its card while a link is held.
    const held = useRef<Pick<ViewEdge, "source" | "target" | "links"> | null>(null);
    // The edge whose end is held, while one is (#63): what a release on empty canvas makes dangling.
    const heldEdge = useRef<AnyEdge | null>(null);
    const valid = useCallback(
        (c: Connection | Edge) =>
            analysis !== null &&
            c.source !== GHOST &&
            c.target !== GHOST &&
            dropRefusal(analysis.model, held.current, c) === null,
        [analysis],
    );
    const connect = useCallback((c: Connection) => setNotice(link(c.source, c.target)), [link]);
    // A drop on a card that `isValidConnection` refused says why (#50), for a new link and for a
    // moved end alike (React Flow calls this for both, before `onReconnectEnd`, so the held edge is
    // still there). React Flow sets `toNode` only for a handle under the pointer or within
    // `connectionRadius`, and leaves `isValid` null, not false, for a refused one under the pointer
    // but outside the radius. A card or an open box counts (#68: a box takes a drop for its own
    // item); the ghost doesn't. A drop on empty canvas, or back on an end's own card, says nothing.
    // A release anywhere but on a card (#63) leaves the link dangling there: a new one from its card,
    // an arrow's moved end (its link removed, one undo step), or a dangling arrow's loose end, moved.
    const leave = useCallback(
        (s: FinalConnectionState) => {
            if (s.fromNode === null || s.fromHandle === null || s.pointer === null) return;
            const { x, y, zoom } = flow.getViewport();
            const at = { x: (s.pointer.x - x) / zoom, y: (s.pointer.y - y) / zoom };
            const edge = heldEdge.current;
            if (edge?.type === "dangling") {
                setDangling((d) => (d === null ? d : { ...d, at }));
                return;
            }
            // An arrow's start is held from its target's handle, its end from its source's (#31).
            const fixed = s.fromHandle.type;
            const node = s.fromNode.id;
            if (edge?.type === "link") {
                const only = edge.data?.editable === true ? edge.data.edge.links[0] : undefined;
                if (only === undefined || store === null) return;
                unlink(only.blocker, only.item);
                const amend = store.getState().edits;
                selectArrow(null);
                const item = fixed === "source" ? only.blocker : only.item;
                setDangling({ node, fixed, item, at, amend });
                return;
            }
            if (fixed !== "source" || s.fromNode.type !== "card") return;
            select(null);
            setDangling({ node, fixed, item: node, at, amend: null });
        },
        [flow, store, unlink, selectArrow, select],
    );
    const connectEnd = useCallback(
        (_: unknown, s: FinalConnectionState) => {
            if (analysis === null || s.isValid === true || s.fromNode === null) return;
            if (s.toNode?.type !== "card" && s.toNode?.type !== "box") {
                leave(s);
                return;
            }
            const from = s.fromNode.id;
            const to = s.toNode.id;
            const c = s.fromHandle?.type === "target" ? { source: to, target: from } : { source: from, target: to };
            const refused = dropRefusal(analysis.model, held.current, c);
            if (refused !== null && refused !== "") setNotice(refused);
        },
        [analysis, leave],
    );
    // Starting another link, by a drag or click-to-connect's first click, discards a dangling one
    // (#63): one at a time. A dangling arrow's own loose end picked up again starts a reconnect,
    // which React Flow begins before this.
    const connectStart = useCallback(() => {
        if (heldEdge.current?.type !== "dangling") setDangling(null);
    }, []);
    // A click on an arrow selects it, and a click on the selected one clears it, as a card's does.
    const edgeClick = useCallback(
        (_: MouseEvent, e: AnyEdge) => {
            if (shown === null || e.type !== "link" || e.data === undefined) return;
            selectArrow(arrow?.id === e.id ? null : arrowOf(shown, e.data.edge));
        },
        [shown, arrow, selectArrow],
    );
    // A dangling arrow's loose end dropped on a card (#63): the link is made there, judged as any drop
    // is; refused, it stays dangling with the reason. A moved end's removal and this add are one undo
    // step, and the arrow is selected on its new ends, as a move dropped on a card is.
    const finish = useCallback(
        (c: Connection) => {
            const d = dangling;
            if (d === null) return;
            const to = d.fixed === "source" ? { blocker: d.item, item: c.target } : { blocker: c.source, item: d.item };
            const refused = link(to.blocker, to.item, d.amend ?? undefined);
            setNotice(refused);
            if (refused !== null) return;
            setDangling(null);
            if (d.amend === null) return;
            const source = d.fixed === "source" ? d.node : c.source;
            const target = d.fixed === "source" ? c.target : d.node;
            selectArrow({
                id: `${source}->${target}`,
                source,
                target,
                links: [to],
                editable: true,
                grips: true,
            });
        },
        [dangling, link, selectArrow],
    );
    // An end of the selected arrow dropped on another card (#31): the link moves there, judged as a
    // drop is; the arrow stays selected on its new ends. An end drawn on a closed box stands for an
    // item inside it, and that item is what's replaced (#40).
    const reconnect = useCallback(
        (old: AnyEdge, c: Connection) => {
            held.current = null;
            if (old.type === "dangling") {
                finish(c);
                return;
            }
            const edge = old.data?.editable === true ? old.data.edge : undefined;
            const from = edge?.links[0];
            const to = edge === undefined ? null : movedLink(edge, c);
            if (from === undefined || to === null) return;
            const refused = relink(from, to);
            setNotice(refused);
            if (refused === null) {
                // Drawn between the card it was dropped on and the end that stayed; the graph
                // follows it to the edge it's drawn as once the new layout is up.
                const source = c.source === old.source ? old.source : c.source;
                const target = c.source === old.source ? c.target : old.target;
                selectArrow({
                    id: `${source}->${target}`,
                    source,
                    target,
                    links: [to],
                    editable: true,
                    grips: true,
                });
            }
        },
        [relink, selectArrow, finish],
    );
    // Whether an arrow's end is held, for the grabbing cursor (#41): React Flow's own `updating`
    // class on the edge means its anchor is hovered, not held.
    const [moving, setMoving] = useState(false);
    const reconnectStart = useCallback(
        (_: unknown, e: AnyEdge) => {
            heldEdge.current = e;
            held.current = e.type === "link" ? (e.data?.edge ?? null) : dangling === null ? null : heldOf(dangling);
            setMoving(true);
        },
        [dangling],
    );
    const reconnectEnd = useCallback(() => {
        held.current = null;
        heldEdge.current = null;
        setMoving(false);
    }, []);
    // React Flow gives a node that's neither draggable nor selectable an inline `pointer-events:
    // none` unless the flow has a node mouse handler, and the cards' buttons inherit it (#19). The
    // buttons handle their own clicks (with selecting off, React Flow's click only calls this);
    // what's left is an open box's empty inside, which clears the selection as the pane does.
    const nodeClick = useCallback(
        (e: MouseEvent, node: AnyNode) => {
            if (node.type === "box" && !(e.target as Element).closest(".box-hd")) {
                select(null);
                setDangling(null);
            }
        },
        [select],
    );
    // A right-click on a card or an open box (or Shift+F10 or the context-menu key on its main
    // button, which dispatch a contextmenu there, `openFromKey`) opens its menu (#131), the browser's
    // own kept from it; the empty canvas keeps the browser's. The main button takes the focus first,
    // so the menu gives it back as it closes.
    const nodeMenu = useCallback((e: MouseEvent, node: AnyNode) => {
        if (node.type !== "card" && node.type !== "box") return;
        const el = (e.target as Element).closest(".react-flow__node");
        if (el === null) return;
        e.preventDefault();
        mainOf(el)?.focus({ preventScroll: true });
        setBoxMenu({ id: node.id, ...menuPoint(el, e.clientX, e.clientY) });
    }, []);
    useEffect(() => {
        if (notice === null) return;
        const t = setTimeout(() => setNotice(null), 6000);
        return () => clearTimeout(t);
    }, [notice]);

    if (analysis === null) return null;
    return (
        <div
            className="graph"
            data-pending={pending ? "" : undefined}
            data-connecting={connecting ?? undefined}
            data-moving={moving ? "" : undefined}
            data-arrow={arrow === null ? undefined : ""}
            data-dangling={dangling === null ? undefined : ""}
        >
            <ReactFlow<AnyNode, AnyEdge>
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                minZoom={0.05}
                maxZoom={2}
                nodesDraggable={false}
                nodesConnectable
                isValidConnection={valid}
                onConnect={connect}
                onConnectStart={connectStart}
                onClickConnectStart={connectStart}
                onConnectEnd={connectEnd}
                connectionRadius={32}
                edgesReconnectable={false}
                onReconnect={reconnect}
                onReconnectStart={reconnectStart}
                onReconnectEnd={reconnectEnd}
                reconnectRadius={GRIP}
                onEdgeClick={edgeClick}
                deleteKeyCode={null}
                nodesFocusable={false}
                edgesFocusable={false}
                elementsSelectable={false}
                onNodeClick={nodeClick}
                onNodeContextMenu={nodeMenu}
                onPaneClick={() => {
                    select(null);
                    setDangling(null);
                }}
                proOptions={{ hideAttribution: true }}
                aria-label="The issues' graph"
            >
                <Background gap={24} size={1} />
                <Controls showInteractive={false} position="top-left" />
                <Markers />
                <ZoomVariable />
                <FocusOnRequest laid={pending ? null : laid} />
                <PanToFocused laid={laid} />
            </ReactFlow>
            <BoxMenu at={boxMenu} onClose={() => setBoxMenu(null)} />
            {pending ? (
                <p className="graph-status" role="status">
                    Laying out…
                </p>
            ) : null}
            {notice !== null ? (
                <Alert
                    severity="error"
                    variant="filled"
                    className="notice"
                    closeText="Dismiss"
                    onClose={() => setNotice(null)}
                >
                    {notice}
                </Alert>
            ) : null}
            {error !== null ? (
                <p className="graph-status bad" role="alert">
                    The layout failed: {error}
                </p>
            ) : null}
        </div>
    );
}

/** The ghost node at a dangling arrow's loose end (#63), centred where it was let go. */
function ghostNode(d: Dangling): GhostNode {
    return {
        id: GHOST,
        type: "ghost",
        position: { x: d.at.x - GHOST_SIZE / 2, y: d.at.y - GHOST_SIZE / 2 },
        width: GHOST_SIZE,
        height: GHOST_SIZE,
        data: { handle: d.fixed === "source" ? "target" : "source" },
        draggable: false,
        selectable: false,
        focusable: false,
        connectable: false,
        zIndex: SELECTED_Z,
        // The arrow's reconnect anchor over it takes the press, not the node (#19's inline style).
        style: { pointerEvents: "none" },
    };
}

/** A dangling arrow (#63): from its fixed end to the ghost, reconnectable at the ghost's end only. */
function danglingEdge(d: Dangling): DanglingEdge {
    const loose = d.fixed === "source" ? "target" : "source";
    return {
        id: DANGLING,
        type: "dangling",
        source: d.fixed === "source" ? d.node : GHOST,
        target: d.fixed === "source" ? GHOST : d.node,
        data: {},
        selectable: false,
        focusable: false,
        reconnectable: loose,
        zIndex: SELECTED_Z,
        className: "sel dangling",
    };
}

/**
 * What a dangling arrow's held loose end would make (#63), as `dropRefusal` reads a held edge: its
 * one link, with the ghost at the loose end, so a drop replaces the ghost by the card dropped on.
 */
export function heldOf(d: Dangling): Pick<ViewEdge, "source" | "target" | "links"> {
    return d.fixed === "source"
        ? { source: d.node, target: GHOST, links: [{ blocker: d.item, item: GHOST }] }
        : { source: GHOST, target: d.node, links: [{ blocker: GHOST, item: d.item }] };
}

/** The ghost end's size, in graph units. */
const GHOST_SIZE = 12;

function toNodes(
    view: View,
    layout: Layout,
    /** The node drawn selected: the selected item's, or the closed box standing for it. */
    picked: string | null,
    matches: ReadonlySet<string> | null,
    arrow: SelectedArrow | null,
    /** A dangling arrow's fixed end (#63), outlined as an arrow's end is. */
    danglingEnd: string | null,
): (CardNode | BoxNode)[] {
    const out: (CardNode | BoxNode)[] = [];
    for (const n of view.nodes) {
        const box = layout.nodes.get(n.id);
        if (box === undefined) continue;
        const node = {
            id: n.id,
            type: n.kind,
            position: { x: box.x, y: box.y },
            width: box.width,
            height: box.height,
            data: {
                selected: n.id === picked,
                children: n.children.length,
                open: n.kind === "box",
                context: matches !== null && !matches.has(n.id),
                end: (arrow !== null && (arrow.source === n.id || arrow.target === n.id)) || danglingEnd === n.id,
            },
            draggable: false,
            selectable: false,
            focusable: false,
            connectable: true,
            ...(n.parent === null ? {} : { parentId: n.parent }),
            ...(n.kind === "box" ? { zIndex: 0 } : {}),
        };
        out.push(node as CardNode | BoxNode);
    }
    return out;
}

function toEdges(view: View, layout: Layout, selected: string | null): LinkEdge[] {
    const out: LinkEdge[] = [];
    for (const e of view.edges) {
        const points = layout.edges.get(e.id);
        if (points === undefined || points.length < 2) continue;
        const sel = e.id === selected;
        const editable = sel && isEditable(e);
        const ends = sel ? grips(view, e) : false;
        out.push({
            id: e.id,
            source: e.source,
            target: e.target,
            type: "link",
            data: { points, edge: e, selected: sel, editable, grips: ends },
            selectable: false,
            focusable: false,
            // Only the selected arrow, if it stands for one link, has ends to drag: those on cards.
            reconnectable: ends,
            // On top of every other arrow, and of the cards, so its ends take the pointer (#31).
            ...(sel ? { zIndex: SELECTED_Z, className: "sel" } : {}),
        });
    }
    return out;
}

/** Above every card and box, however deep: React Flow lifts a child node one level per box. */
const SELECTED_Z = 1000;

/**
 * Whether an arrow can be edited on the canvas: one link (#31), whatever its ends
 * are drawn on, its own cards, a closed box standing in for an item inside it, or an open box (#40).
 * A merged arrow is edited link by link in the panel.
 */
export function isEditable(e: ViewEdge): boolean {
    return e.links.length === 1;
}

/**
 * Which ends of an editable arrow can be dragged to another card (#40): those drawn on a card, a
 * closed box's included. An open box's grip would sit at the middle of its side, far from where the
 * arrow meets it, so an end there stays put.
 */
export function grips(view: View, e: ViewEdge): Grips {
    if (!isEditable(e)) return false;
    const source = view.byId.get(e.source)?.kind === "card";
    const target = view.byId.get(e.target)?.kind === "card";
    return source && target ? true : source ? "source" : target ? "target" : false;
}

/**
 * The link an arrow's end dropped on a card makes (#40): the arrow's one link with the item at the
 * moved end replaced by the card dropped on. The end that stayed keeps its real item, even where
 * it's drawn on a closed box. Null for a drop back on the same ends, or for a merged arrow.
 */
export function movedLink(
    edge: Pick<ViewEdge, "source" | "target" | "links">,
    c: { source: string; target: string },
): LinkPair | null {
    const only = edge.links.length === 1 ? edge.links[0] : undefined;
    if (only === undefined || (c.source === edge.source && c.target === edge.target)) return null;
    if (c.source === edge.source) return { blocker: only.blocker, item: c.target };
    if (c.target === edge.target) return { blocker: c.source, item: only.item };
    return null;
}

/**
 * Why a link held and released over a card is refused (#50), or null when it's taken: a new link
 * (`held` null) from `c.source` to `c.target`, or the held arrow's link with an end moved there
 * (`movedLink`). A self-link or a link already there says why (`linkRefusal`); a moved end back on
 * its own card is refused with nothing to say (""), since nothing changes. A cycle isn't judged here:
 * the drop is taken, and `link` or `relink` refuses it with its reason.
 */
export function dropRefusal(
    model: Model,
    held: Pick<ViewEdge, "source" | "target" | "links"> | null,
    c: { source: string; target: string },
): string | null {
    const to = held === null ? { blocker: c.source, item: c.target } : movedLink(held, c);
    return to === null ? "" : linkRefusal(model, to.blocker, to.item);
}

/** What the store keeps of a selected arrow. */
export function arrowOf(view: View, e: ViewEdge): SelectedArrow {
    return {
        id: e.id,
        source: e.source,
        target: e.target,
        links: e.links,
        editable: isEditable(e),
        grips: grips(view, e),
    };
}

function sameArrow(a: SelectedArrow, b: SelectedArrow): boolean {
    return (
        a.id === b.id &&
        a.source === b.source &&
        a.target === b.target &&
        a.editable === b.editable &&
        a.grips === b.grips &&
        a.links.length === b.links.length &&
        a.links.every((l, i) => l.blocker === b.links[i]?.blocker && l.item === b.links[i]?.item)
    );
}

/**
 * The radius of a selected arrow's grips, in graph units. React Flow sets each a radius outside its
 * card's handle, and two cards in neighbouring layers have 46 between their handles, so at 11 the
 * grips of the shortest arrow don't overlap (#31).
 */
const GRIP = 11;

/** The item's own card (#64): a two-line header, its title over its key and the card chip's chips (#110), with a down chevron to open it at its left end (#116), so it stays under the pointer as the card opens (#95), carrying its child count. */
function Card({ id, data, width }: NodeProps<CardNode>) {
    const analysis = useGraph((s) => s.analysis);
    const select = useGraph((s) => s.select);
    const selected = useGraph((s) => s.selected === id);
    const toggle = useGraph((s) => s.toggle);
    const chips = useGraph((s) => chipsFor(s, id));
    const chipName = useGraph((s) => cardChipsOf(s)?.facet);
    if (analysis === null) return null;
    const item = analysis.model.items.get(id);
    const key = label(analysis.model, id);
    return (
        <div
            className={`card ${itemClass(analysis, id)}${data.selected ? " m-selected" : ""}${data.context ? " ctx" : ""}${
                data.end ? " arrow-end" : ""
            }`}
            data-item={id}
        >
            <Handle
                type="target"
                position={Position.Left}
                title={`Drop a link here: ${key} waits on it`}
                aria-label={`Link into ${key}`}
            />
            {data.children > 0 ? (
                <button
                    type="button"
                    className="toggle nopan"
                    aria-expanded="false"
                    aria-label={`Open ${key} (${data.children} inside)`}
                    title={`Open ${key}: ${data.children} inside`}
                    onClick={() => toggle(id)}
                >
                    <Glyph d={CHEVRON_DOWN} />
                    <Kids n={data.children} />
                </button>
            ) : null}
            <TitleTip label={key} title={item?.title ?? ""}>
                <button
                    type="button"
                    className="card-main"
                    aria-pressed={selected}
                    aria-label={nodeName(key, item?.title, statusName(analysis, id), chipName, chips)}
                    onClick={() => select(selected ? null : id)}
                    onKeyDown={openFromKey}
                >
                    <span className="ti">{item?.title}</span>
                    <span className="hd">
                        <span className="key">{key}</span>
                        <CardChipSet chips={chips} room={`${width}`} />
                    </span>
                </button>
            </TitleTip>
            <Handle
                type="source"
                position={Position.Right}
                title={`Drag to another card: ${key} blocks it`}
                aria-label={`Link from ${key}`}
            />
        </div>
    );
}

const NO_CHIPS: readonly Swatch[] = [];

/** An item's chips under the card chip's field (#110); none with None. */
function chipsFor(s: GraphState, id: string): readonly Swatch[] {
    return cardChipsOf(s)?.chips(id) ?? NO_CHIPS;
}

/**
 * A node's main button's name: its key, title and status, and the card chip's values where its
 * field isn't Status (the status is always said).
 */
function nodeName(
    key: string,
    title: string | undefined,
    status: string,
    facet: Facet | undefined,
    chips: readonly Swatch[],
): string {
    const field =
        facet === undefined || facet.id === STATUS || chips.length === 0
            ? ""
            : `, ${facet.name}: ${chips.map((c) => c.name).join(", ")}`;
    return `${key} ${title ?? ""}, ${status}${field}`;
}

/** The child count's badge at the toggle's top right corner (#110, #116): the toggle's name already says it. */
function Kids({ n }: { n: number }) {
    return (
        <span className="kids" aria-hidden="true">
            {n}
        </span>
    );
}

/** How long the pointer or keyboard focus rests on a node before its hover card shows (#64). */
const TIP_DELAY = 500;

/**
 * A node's full title in a hover card (#64): after a short rest of the pointer, or keyboard focus,
 * on its main button, and only when the title is cut (its `.ti` narrower than its text). MUI's
 * `Tooltip` is rendered only while the card shows, anchored on an empty box over the button: a
 * Tooltip renders its styled popper on every render even while closed, and the graph draws hundreds
 * of nodes ([mui.md](mui.md): the cards stay plain). A press puts it away (and it waits for the
 * pointer to come back), as do a wheel, Escape and the pointer or focus leaving.
 */
function TitleTip({ label: key, title, children }: { label: string; title: string; children: ReactElement }) {
    const [open, setOpen] = useState(false);
    const anchor = useRef<HTMLSpanElement | null>(null);
    const timer = useRef<number | undefined>(undefined);
    const cancel = useCallback(() => {
        window.clearTimeout(timer.current);
        timer.current = undefined;
    }, []);
    const hide = useCallback(() => {
        cancel();
        setOpen(false);
    }, [cancel]);
    const show = () => {
        cancel();
        timer.current = window.setTimeout(() => {
            timer.current = undefined;
            const ti = anchor.current?.querySelector<HTMLElement>(".ti");
            if (ti !== null && ti !== undefined && isCut(ti)) setOpen(true);
        }, TIP_DELAY);
    };
    useEffect(() => cancel, [cancel]);
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") hide();
        };
        document.addEventListener("pointerdown", hide, true);
        document.addEventListener("wheel", hide, true);
        document.addEventListener("keydown", onKey, true);
        return () => {
            document.removeEventListener("pointerdown", hide, true);
            document.removeEventListener("wheel", hide, true);
            document.removeEventListener("keydown", onKey, true);
        };
    }, [open, hide]);
    return (
        <span
            ref={anchor}
            className="tip-anchor"
            onPointerEnter={show}
            onPointerLeave={hide}
            onPointerDown={hide}
            onFocus={(e) => {
                if (focusVisible(e.target)) show();
            }}
            onBlur={hide}
        >
            {children}
            {open ? (
                <Tooltip
                    title={`${key} ${title}`}
                    open
                    placement="top-start"
                    disableInteractive
                    slotProps={{ tooltip: { className: "title-tip" } }}
                >
                    <span className="tip-box" aria-hidden="true" />
                </Tooltip>
            ) : null}
        </span>
    );
}

/** Whether focus came from the keyboard (`:focus-visible`); false where the browser can't say. */
function focusVisible(el: Element): boolean {
    try {
        return el.matches(":focus-visible");
    } catch {
        return false;
    }
}

/** Whether a one-line title is cut: its text wider than its box (a pixel's rounding allowed). */
export function isCut(el: HTMLElement): boolean {
    return el.scrollWidth > el.clientWidth + 1;
}

/** An open box: its two-line header (title; key and the card chip's chips, #110) with an up chevron to close it at its left end (#64, #95, #116), carrying its child count; React Flow draws what's in it. */
function BoxHeader({ id, data, width }: NodeProps<BoxNode>) {
    const analysis = useGraph((s) => s.analysis);
    const select = useGraph((s) => s.select);
    const selected = useGraph((s) => s.selected === id);
    const toggle = useGraph((s) => s.toggle);
    const chips = useGraph((s) => chipsFor(s, id));
    const chipName = useGraph((s) => cardChipsOf(s)?.facet);
    if (analysis === null) return null;
    const item = analysis.model.items.get(id);
    const key = label(analysis.model, id);
    return (
        <div
            className={`box ${itemClass(analysis, id)}${data.selected ? " m-selected" : ""}${data.context ? " ctx" : ""}${
                data.end ? " arrow-end" : ""
            }`}
            data-item={id}
        >
            {/* An open box takes a dropped link for its own item, on its header or its empty inside
                (#68), but starts none: a link starts from a card's dot. */}
            <Handle
                type="target"
                position={Position.Left}
                isConnectableStart={false}
                title={`Drop a link here: ${key} waits on it`}
                aria-label={`Link into ${key}`}
            />
            <div className="box-hd">
                <button
                    type="button"
                    className="toggle nopan"
                    aria-expanded="true"
                    aria-label={`Close ${key} (${data.children} inside)`}
                    title={`Close ${key}: ${data.children} inside`}
                    onClick={() => toggle(id)}
                >
                    <Glyph d={CHEVRON_UP} />
                    <Kids n={data.children} />
                </button>
                <TitleTip label={key} title={item?.title ?? ""}>
                    <button
                        type="button"
                        className="box-main"
                        aria-pressed={selected}
                        aria-label={nodeName(key, item?.title, statusName(analysis, id), chipName, chips)}
                        onClick={() => select(selected ? null : id)}
                        onKeyDown={openFromKey}
                    >
                        <span className="ti">{item?.title}</span>
                        <span className="hd">
                            <span className="key">{key}</span>
                            <CardChipSet chips={chips} room={`${width}`} />
                        </span>
                    </button>
                </TitleTip>
            </div>
            <Handle
                type="source"
                position={Position.Right}
                isConnectableStart={false}
                title={`Drop a link's start here: ${key} blocks it`}
                aria-label={`Link from ${key}`}
            />
        </div>
    );
}

/** A link (or several merged) along ELK's route, dashed where it crosses parents, with its count. */
function Link({ id, data }: EdgeProps<LinkEdge>) {
    const analysis = useGraph((s) => s.analysis);
    // Hovered, the line and its head take the accent together (#63): the head is a marker, which
    // CSS can't recolour from the line's hover, so the hover is state, and picks the hover marker.
    const [hover, setHover] = useState(false);
    if (data === undefined || analysis === null) return null;
    const { points, edge, selected, grips: ends } = data;
    const d = pathOf(points);
    const tip = edge.links
        .map((l) => `${label(analysis.model, l.blocker)} blocks ${label(analysis.model, l.item)}`)
        .join("\n");
    const mid = middle(points);
    const cls = `link${edge.crossing ? " crossing" : ""}${edge.met ? " met" : ""}${selected ? " sel" : ""}${
        hover ? " hover" : ""
    }`;
    const first = points[0];
    const last = points.at(-1);
    return (
        <>
            <g className={cls} data-edge={id} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
                <title>{tip}</title>
                <path className="link-hit" d={d} />
                <path
                    className="link-line"
                    d={pathOf(trimEnd(points, LINE_INSET))}
                    markerEnd={`url(#ig-arrow-${selected ? "sel" : hover ? "hover" : "plain"})`}
                />
                {/* A dot at each end of the selected arrow that has no grip to drag. */}
                {selected && first !== undefined && ends !== true && ends !== "source" ? (
                    <circle className="link-end" cx={first.x} cy={first.y} r={5} />
                ) : null}
                {selected && last !== undefined && ends !== true && ends !== "target" ? (
                    <circle className="link-end" cx={last.x} cy={last.y} r={5} />
                ) : null}
            </g>
            {edge.links.length > 1 ? (
                <EdgeLabelRenderer>
                    <span
                        className={`link-count${selected ? " sel" : ""}`}
                        style={{
                            // A selected arrow's pill sits just above its line, clear of its grips.
                            transform: selected
                                ? `translate(-50%, -100%) translate(${mid.x}px, ${mid.y - 8}px)`
                                : `translate(-50%, -50%) translate(${mid.x}px, ${mid.y}px)`,
                        }}
                        title={tip}
                    >
                        {edge.links.length}
                    </span>
                </EdgeLabelRenderer>
            ) : null}
        </>
    );
}

/**
 * A dangling arrow (#63): a curve from its fixed end to the ghost, dashed in the accent so it reads
 * as unfinished, its head at the blocked end as every arrow's is.
 */
function DanglingLink({
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
}: EdgeProps<DanglingEdge>) {
    const [d] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
    return (
        <g className="link dangling sel" data-edge={id}>
            <title>Unfinished: drop its loose end on a card, or press Escape to drop it</title>
            <path className="link-hit" d={d} />
            <path className="link-line" d={d} markerEnd="url(#ig-arrow-sel)" />
        </g>
    );
}

/** The ghost end of a dangling arrow (#63): a dot where it was let go, with the handle its edge needs. */
function Ghost({ data }: NodeProps<GhostNode>) {
    return (
        <div className="ghost" title="Drag onto a card to finish the link">
            <Handle
                type={data.handle}
                position={data.handle === "target" ? Position.Left : Position.Right}
                isConnectable={false}
            />
        </div>
    );
}

/** An SVG path along a route. */
function pathOf(points: readonly Point[]): string {
    return points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
}

/**
 * A route with its last segment shortened by `by`, at most to its start, so the drawn line ends
 * inside its head and a thick stroke doesn't show past the head's narrow tip (#59).
 */
export function trimEnd(points: readonly Point[], by: number): Point[] {
    const last = points.at(-1);
    const before = points.at(-2);
    if (last === undefined || before === undefined) return [...points];
    const len = Math.hypot(last.x - before.x, last.y - before.y);
    if (len === 0) return [...points];
    const k = Math.min(by, len) / len;
    return [...points.slice(0, -1), { x: last.x - (last.x - before.x) * k, y: last.y - (last.y - before.y) * k }];
}

/** The point halfway along a route. */
function middle(points: readonly Point[]): Point {
    const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - (points[i]?.x ?? 0), p.y - (points[i]?.y ?? 0)));
    let half = lengths.reduce((a, b) => a + b, 0) / 2;
    for (let i = 0; i < lengths.length; i++) {
        const len = lengths[i] ?? 0;
        const a = points[i];
        const b = points[i + 1];
        if (a === undefined || b === undefined) break;
        if (half <= len && len > 0) return { x: a.x + ((b.x - a.x) * half) / len, y: a.y + ((b.y - a.y) * half) / len };
        half -= len;
    }
    return points[0] ?? { x: 0, y: 0 };
}

/**
 * An arrowhead's size, in the graph's units: the plain arrow's head (7 × its 1.5 stroke). Heads
 * are sized in user space, not by the stroke, so a thicker line (upstream, added, hovered,
 * selected) never enlarges its head (#59).
 */
export const ARROWHEAD = 10.5;

/**
 * How far short of its route's end an arrow's line stops: 0.4 of the head, where the head is still
 * 5.25 wide, wider than the thickest stroke (4, selected). The marker's `refX` of 5 puts the tip
 * 5.25 past the line's end, so 1.05 past the route's: where it met the card before #59.
 */
export const LINE_INSET = ARROWHEAD * 0.4;

/** The arrowheads: the plain one, and the hovered and selected ones (#63), coloured by CSS. */
function Markers() {
    const ids = ["plain", "hover", "sel"] as const;
    return (
        <svg className="markers" aria-hidden="true" width="0" height="0">
            <defs>
                {ids.map((m) => (
                    <marker
                        key={m}
                        id={`ig-arrow-${m}`}
                        className={`arrow m-${m}`}
                        viewBox="0 0 10 10"
                        refX="5"
                        refY="5"
                        markerUnits="userSpaceOnUse"
                        markerWidth={ARROWHEAD}
                        markerHeight={ARROWHEAD}
                        orient="auto-start-reverse"
                    >
                        <path d="M0,0 L10,5 L0,10 z" />
                    </marker>
                ))}
            </defs>
        </svg>
    );
}

/**
 * Sets the zoom as `--zoom` on the graph, for what keeps a size on screen: an arrow's hit area (#31).
 * Only this component draws again as the view zooms, not the graph; Chrome hit-tests a stroke at
 * its scaled width whatever its `vector-effect`, so the width itself has to follow the zoom.
 */
function ZoomVariable() {
    const zoom = useViewportStore((v) => v.transform[2]);
    const ref = useRef<SVGSVGElement>(null);
    useLayoutEffect(() => {
        ref.current?.closest<HTMLElement>(".graph")?.style.setProperty("--zoom", String(zoom));
    }, [zoom]);
    return <svg ref={ref} className="markers" aria-hidden="true" width="0" height="0" />;
}

type Laid = { view: View; layout: Layout; base: Input | null };

/**
 * Moves the view as the latest focus request asks, once the layout that answers it is up: keeps
 * the toggled item still on screen (`keep`, #26), centres one node (`centre`), or fits the graph.
 * With no request waiting, a fresh snapshot (#140) holds what's on screen where it is (`holdView`):
 * no one asked for the view to move.
 */
function FocusOnRequest({ laid }: { laid: Laid | null }) {
    const focus = useGraph((s) => s.focus);
    const flow = useReactFlow();
    const width = useViewportStore((s) => s.width);
    const height = useViewportStore((s) => s.height);
    const selected = useGraph((s) => s.selected);
    const done = useRef(-1);
    /** When the last animated move ends, in `performance.now()`'s time. */
    const moving = useRef(0);
    // The picture on screen when a request is made: a `keep` request is measured against it.
    const shown = useRef<Laid | null>(null);
    // Before the browser paints the new layout, so a kept item never shows a frame elsewhere.
    useLayoutEffect(() => {
        if (laid === null) return;
        const before = shown.current;
        shown.current = laid;
        if (done.current === focus.seq) {
            if (before === null || before.base === laid.base) return;
            // One that lands while the view is still moving to the last request ends it there instead.
            if (performance.now() >= moving.current) {
                const now = flow.getViewport();
                const held = holdView(before, laid, now, { width, height }, selected);
                if (held !== now) void flow.setViewport(held);
                return;
            }
        }
        if (focus.mode === "keep") {
            done.current = focus.seq;
            // At once, not animated: the item doesn't move, what's beside it does.
            if (focus.id !== null && before !== null)
                void flow.setViewport(keepInPlace(focus.id, before, laid, flow.getViewport()));
            return;
        }
        // Let React Flow take the new nodes in before moving the viewport.
        const frame = requestAnimationFrame(() => {
            // Done only now: a new layout before this frame cancels it, and asks again.
            done.current = focus.seq;
            moving.current = performance.now() + 250;
            const box = focus.id === null ? undefined : absolute(laid.layout, laid.view, focus.id);
            if (focus.mode === "fit" || box === undefined) {
                void flow.setViewport(overview(laid.layout, laid.view, width, height), { duration: 200 });
                return;
            }
            const zoom = Math.max(flow.getZoom(), 0.6);
            const tall = box.height > 400 || box.width > 900;
            if (tall) void flow.fitBounds(box, { padding: 0.1, duration: 250 });
            else
                void flow.setCenter(box.x + box.width / 2 + panelShift(zoom), box.y + box.height / 2, {
                    zoom,
                    duration: 250,
                });
        });
        return () => cancelAnimationFrame(frame);
    }, [laid, focus, flow, width, height, selected]);
    return null;
}

/**
 * How far right of a node to centre the view, in graph units, so the node lands in the middle of
 * what the floating panel leaves uncovered (0 when the panel is docked below or collapsed).
 */
function panelShift(zoom: number): number {
    const panel = document.querySelector<HTMLElement>(".panel[data-open]");
    if (panel === null || getComputedStyle(panel).position !== "absolute") return 0;
    return (panel.offsetWidth + 16) / 2 / zoom;
}

/**
 * Pans a card or box header that keyboard focus lands on into view, if it's outside it, keeping the
 * zoom. Focus that a press gives (a click on ▸, ▾ or a card) is left alone: what was pressed is on
 * screen already, and moving the view under the pointer between its press and release lost the
 * click: a wide open box never fits on screen, so a press on its ▾ panned it away (#26).
 */
function PanToFocused({ laid }: { laid: { view: View; layout: Layout } | null }) {
    const flow = useReactFlow();
    const width = useViewportStore((s) => s.width);
    const height = useViewportStore((s) => s.height);
    useEffect(() => {
        if (laid === null) return;
        let pressed = false;
        const onDown = () => {
            pressed = true;
        };
        const onUp = () => {
            pressed = false;
        };
        const onFocus = (e: FocusEvent) => {
            if (pressed) return;
            const el = e.target instanceof Element ? e.target.closest("[data-item]") : null;
            const id = el?.getAttribute("data-item");
            if (id === null || id === undefined) return;
            const node = absolute(laid.layout, laid.view, id);
            if (node === undefined) return;
            const box = headerOf(node);
            const { x, y, zoom } = flow.getViewport();
            const left = box.x * zoom + x;
            const top = box.y * zoom + y;
            const inside =
                left >= 0 && top >= 0 && left + box.width * zoom <= width && top + box.height * zoom <= height;
            if (!inside)
                void flow.setCenter(box.x + box.width / 2, box.y + box.height / 2, {
                    zoom,
                    duration: 150,
                });
        };
        document.addEventListener("pointerdown", onDown, true);
        document.addEventListener("pointerup", onUp, true);
        document.addEventListener("pointercancel", onUp, true);
        // A release outside the window never arrives; a key means the next focus is the keyboard's.
        document.addEventListener("keydown", onUp, true);
        document.addEventListener("focusin", onFocus);
        return () => {
            document.removeEventListener("pointerdown", onDown, true);
            document.removeEventListener("pointerup", onUp, true);
            document.removeEventListener("pointercancel", onUp, true);
            document.removeEventListener("keydown", onUp, true);
            document.removeEventListener("focusin", onFocus);
        };
    }, [laid, flow, width, height]);
    return null;
}

/**
 * What keyboard focus needs in view: a card whole; an open box its header's first 380 (its least
 * width), which holds its main button and its ▾, at the header's left end (#95).
 */
function headerOf(node: Box): Box {
    const width = Math.min(node.width, BOX_MIN_WIDTH);
    return {
        x: node.x,
        y: node.y,
        width,
        height: Math.min(node.height, BOX_PADDING.top),
    };
}

/** The smallest zoom the overview drops to: below it a card's words can't be read. */
export const READABLE_ZOOM = 0.5;
const MARGIN = 24;
/** Room on the left for the zoom controls, so they don't sit on the first cards. */
const LEFT = 112;

/**
 * The view a load or a reset opens on: the whole graph if it fits at a readable zoom, centred;
 * else the readable zoom, anchored at the graph's top left, where the first work starts.
 */
export function overview(layout: Layout, view: View, width: number, height: number) {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const n of view.nodes) {
        const b = n.parent === null ? layout.nodes.get(n.id) : undefined;
        if (b === undefined) continue;
        left = Math.min(left, b.x);
        top = Math.min(top, b.y);
        right = Math.max(right, b.x + b.width);
        bottom = Math.max(bottom, b.y + b.height);
    }
    if (!Number.isFinite(left)) return { x: 0, y: 0, zoom: 1 };
    const w = right - left;
    const h = bottom - top;
    const fit = Math.min(1, (width - LEFT - MARGIN) / Math.max(w, 1), (height - 2 * MARGIN) / Math.max(h, 1));
    const zoom = Math.max(fit, READABLE_ZOOM);
    const x = (w * zoom <= width - LEFT - MARGIN ? (width + LEFT - MARGIN - w * zoom) / 2 : LEFT) - left * zoom;
    const y = (h * zoom <= height ? (height - h * zoom) / 2 : MARGIN) - top * zoom;
    return { x, y, zoom };
}
