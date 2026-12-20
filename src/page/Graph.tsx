// The graph: the view laid out by ELK, drawn by React Flow. Cards and boxes are React Flow nodes
// (a box's children carry its `parentId`); links are drawn along ELK's routes. Laying out runs in
// the engine (a Web Worker on the page); the last picture stays up until the next one is ready.
import Alert from "@mui/material/Alert";
import {
    Background,
    Controls,
    EdgeLabelRenderer,
    Handle,
    MiniMap,
    Position,
    ReactFlow,
    ReactFlowProvider,
    useConnectionStore,
    useReactFlow,
    useViewportStore,
    type Connection,
    type Edge,
    type EdgeProps,
    type Node,
    type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { memo, useCallback, type MouseEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Analysis } from "../core/analyse.ts";
import { label } from "../core/model.ts";
import { ChangeChip, itemClass, LeafBar, StatusChip, statusName } from "./chips.tsx";
import { editsInside, linkRefusal } from "./edits.ts";
import {
    absolute,
    fromElk,
    keepInPlace,
    toElk,
    type Box,
    type Layout,
    type LayoutEngine,
    type Point,
} from "./layout.ts";
import { useGraph } from "./store.ts";
import { marks, type EdgeMark, type NodeMark } from "./trace.ts";
import { filterView } from "./filter-store.ts";
import { buildView, matchCounts, type View, type ViewEdge } from "./view.ts";

/**
 * `match`: with a filter on, how many kept items the node stands for (null with none); a node that
 * holds kept items but isn't kept itself is drawn as context.
 */
type ItemData = { mark: NodeMark; children: number; open: boolean; match: number | null; context: boolean };
type CardNode = Node<ItemData, "card">;
type BoxNode = Node<ItemData, "box">;
type LinkData = { points: readonly Point[]; edge: ViewEdge; mark: EdgeMark };
type LinkEdge = Edge<LinkData, "link">;

const nodeTypes = { card: memo(Card), box: memo(BoxHeader) };
const edgeTypes = { link: memo(Link) };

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
    const { matches, showDone } = useGraph(filterView);
    const selected = useGraph((s) => s.selected);
    const highlight = useGraph((s) => s.highlight);
    const select = useGraph((s) => s.select);
    const changes = useGraph((s) => s.marks);
    const link = useGraph((s) => s.link);
    // A link held by a drag, or started by a click on a handle (React Flow's click-to-connect).
    const connecting = useConnectionStore((c) => c.connection.inProgress || c.connectionClickStartHandle !== null);
    const [notice, setNotice] = useState<string | null>(null);

    const view = useMemo(
        () =>
            analysis === null
                ? null
                : buildView(analysis, {
                      expanded,
                      showDone,
                      matches,
                      links: { added: changes.added, removed: changes.removed },
                  }),
        [analysis, expanded, showDone, matches, changes],
    );
    const [laid, setLaid] = useState<{ view: View; layout: Layout } | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (view === null) return;
        let live = true;
        engine(toElk(view)).then(
            (result) => {
                if (!live) return;
                setLaid({ view, layout: fromElk(result) });
                setError(null);
            },
            (e: unknown) => {
                if (live) setError(String(e));
            },
        );
        return () => {
            live = false;
        };
    }, [view, engine]);

    const pending = laid === null || laid.view !== view;
    const shown = laid?.view ?? null;
    const m = useMemo(
        () => (analysis === null || shown === null ? null : marks(analysis, shown, selected, highlight)),
        [analysis, shown, selected, highlight],
    );
    const nodes = useMemo(
        () => (laid === null || m === null ? [] : toNodes(laid.view, laid.layout, m.nodes, matches)),
        [laid, m, matches],
    );
    const edges = useMemo(
        () => (laid === null || m === null ? [] : toEdges(laid.view, laid.layout, m.edges)),
        [laid, m],
    );

    // Drag to link (#376): from a card's right handle (the blocker) to another's left (what it
    // blocks). A self-link or one already there is refused while held; a cycle when dropped.
    const valid = useCallback(
        (c: Connection | Edge) => analysis !== null && linkRefusal(analysis.model, c.source, c.target) === null,
        [analysis],
    );
    const connect = useCallback((c: Connection) => setNotice(link(c.source, c.target)), [link]);
    // React Flow gives a node that's neither draggable nor selectable an inline `pointer-events:
    // none` unless the flow has a node mouse handler, and the cards' buttons inherit it (#19). The
    // buttons handle their own clicks (with selecting off, React Flow's click only calls this);
    // what's left is an open box's empty inside, which clears the selection as the pane does.
    const nodeClick = useCallback(
        (e: MouseEvent, node: CardNode | BoxNode) => {
            if (node.type === "box" && !(e.target as Element).closest(".box-hd")) select(null);
        },
        [select],
    );
    useEffect(() => {
        if (notice === null) return;
        const t = setTimeout(() => setNotice(null), 6000);
        return () => clearTimeout(t);
    }, [notice]);

    if (analysis === null) return null;
    return (
        <div className="graph" data-pending={pending ? "" : undefined} data-connecting={connecting ? "" : undefined}>
            <ReactFlow<CardNode | BoxNode, LinkEdge>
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
                connectionRadius={32}
                nodesFocusable={false}
                edgesFocusable={false}
                elementsSelectable={false}
                onNodeClick={nodeClick}
                onPaneClick={() => select(null)}
                proOptions={{ hideAttribution: true }}
                aria-label="The issues' graph"
            >
                <Background gap={24} size={1} />
                <Controls showInteractive={false} position="top-left" />
                <MiniMap pannable zoomable position="bottom-left" nodeClassName={(n) => miniClass(analysis, n)} />
                <Markers />
                <FocusOnRequest laid={pending ? null : laid} />
                <PanToFocused laid={laid} />
            </ReactFlow>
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

function miniClass(analysis: Analysis, n: Node): string {
    return n.type === "box" ? "mini-box" : `mini ${itemClass(analysis, n.id)}`;
}

function toNodes(
    view: View,
    layout: Layout,
    nodeMarks: ReadonlyMap<string, NodeMark>,
    matches: ReadonlySet<string> | null,
): (CardNode | BoxNode)[] {
    const out: (CardNode | BoxNode)[] = [];
    const counts = matches === null ? null : matchCounts(view, matches);
    for (const n of view.nodes) {
        const box = layout.nodes.get(n.id);
        if (box === undefined) continue;
        const mark = nodeMarks.get(n.id) ?? "plain";
        const node = {
            id: n.id,
            type: n.kind,
            position: { x: box.x, y: box.y },
            width: box.width,
            height: box.height,
            data: {
                mark,
                children: n.children.length,
                open: n.kind === "box",
                match: counts === null ? null : (counts.get(n.id) ?? 0),
                context: matches !== null && !matches.has(n.id),
            },
            draggable: false,
            selectable: false,
            focusable: false,
            connectable: n.kind === "card",
            ...(n.parent === null ? {} : { parentId: n.parent }),
            ...(n.kind === "box" ? { zIndex: 0 } : {}),
        };
        out.push(node as CardNode | BoxNode);
    }
    return out;
}

function toEdges(view: View, layout: Layout, edgeMarks: ReadonlyMap<string, EdgeMark>): LinkEdge[] {
    const out: LinkEdge[] = [];
    for (const e of view.edges) {
        const points = layout.edges.get(e.id);
        if (points === undefined || points.length < 2) continue;
        out.push({
            id: e.id,
            source: e.source,
            target: e.target,
            type: "link",
            data: { points, edge: e, mark: edgeMarks.get(e.id) ?? "plain" },
            selectable: false,
            focusable: false,
        });
    }
    return out;
}

/** The item's own card: its key, status, title and, for a parent, its leaves' bar and a ▸ to open it. */
function Card({ id, data }: NodeProps<CardNode>) {
    const analysis = useGraph((s) => s.analysis);
    const select = useGraph((s) => s.select);
    const selected = useGraph((s) => s.selected === id);
    const toggle = useGraph((s) => s.toggle);
    const pending = useGraph((s) => s.marks);
    if (analysis === null) return null;
    const item = analysis.model.items.get(id);
    const key = label(analysis.model, id);
    const inside = editsInside(analysis.model, pending, id);
    return (
        <div className={`card ${itemClass(analysis, id)} m-${data.mark}${data.context ? " ctx" : ""}`} data-item={id}>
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
                    ▸
                </button>
            ) : null}
            <button
                type="button"
                className="card-main"
                aria-pressed={selected}
                aria-label={`${key} ${item?.title ?? ""}, ${statusName(analysis, id)}`}
                onClick={() => select(selected ? null : id)}
            >
                <span className="hd">
                    <span className="key">{key}</span>
                    <StatusChip id={id} />
                    {data.children > 0 && data.match !== null ? (
                        <span className="count match" title="Items here the filters keep">
                            {data.match} match
                        </span>
                    ) : data.children > 0 ? (
                        <span className="count">{data.children} inside</span>
                    ) : null}
                    <ChangeChip id={id} />
                    {inside > 0 ? (
                        <span
                            className="chip change inside"
                            title={`${inside} ${inside === 1 ? "item" : "items"} inside with pending edits`}
                        >
                            {inside} edited
                        </span>
                    ) : null}
                </span>
                <span className="ti">{item?.title}</span>
            </button>
            {data.children > 0 ? <LeafBar id={id} /> : null}
            <Handle
                type="source"
                position={Position.Right}
                title={`Drag to another card: ${key} blocks it`}
                aria-label={`Link from ${key}`}
            />
        </div>
    );
}

/** An open box: its header (▾ to close it, key, status, title, leaves' bar); React Flow draws what's in it. */
function BoxHeader({ id, data }: NodeProps<BoxNode>) {
    const analysis = useGraph((s) => s.analysis);
    const select = useGraph((s) => s.select);
    const selected = useGraph((s) => s.selected === id);
    const toggle = useGraph((s) => s.toggle);
    if (analysis === null) return null;
    const item = analysis.model.items.get(id);
    const key = label(analysis.model, id);
    return (
        <div className={`box ${itemClass(analysis, id)} m-${data.mark}${data.context ? " ctx" : ""}`} data-item={id}>
            <Handle type="target" position={Position.Left} isConnectable={false} />
            <div className="box-hd">
                <button
                    type="button"
                    className="toggle nopan"
                    aria-expanded="true"
                    aria-label={`Close ${key}`}
                    title={`Close ${key}`}
                    onClick={() => toggle(id)}
                >
                    ▾
                </button>
                <button
                    type="button"
                    className="box-main"
                    aria-pressed={selected}
                    aria-label={`${key} ${item?.title ?? ""}, ${statusName(analysis, id)}`}
                    onClick={() => select(selected ? null : id)}
                >
                    <span className="key">{key}</span>
                    <StatusChip id={id} />
                    <ChangeChip id={id} />
                    <span className="ti">{item?.title}</span>
                </button>
                <LeafBar id={id} />
            </div>
            <Handle type="source" position={Position.Right} isConnectable={false} />
        </div>
    );
}

/** A link (or several merged) along ELK's route, dashed where it crosses parents, with its count. */
function Link({ id, data }: EdgeProps<LinkEdge>) {
    const analysis = useGraph((s) => s.analysis);
    if (data === undefined || analysis === null) return null;
    const { points, edge, mark } = data;
    const d = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
    const tip = edge.links
        .map((l) => `${label(analysis.model, l.blocker)} blocks ${label(analysis.model, l.item)}`)
        .join("\n")
        .concat(edge.removed ? "\n(removed by a pending edit)" : edge.added ? "\n(added by a pending edit)" : "");
    const mid = middle(points);
    const cls = `link m-${mark}${edge.crossing ? " crossing" : ""}${edge.met ? " met" : ""}${
        edge.added ? " added" : ""
    }${edge.removed ? " removed" : ""}`;
    return (
        <>
            <g className={cls} data-edge={id}>
                <title>{tip}</title>
                <path className="link-hit" d={d} />
                <path className="link-line" d={d} markerEnd={`url(#ig-arrow-${mark})`} />
            </g>
            {edge.links.length > 1 || edge.added ? (
                <EdgeLabelRenderer>
                    <span
                        className={`link-count m-${mark}${edge.added ? " added" : ""}`}
                        style={{ transform: `translate(-50%, -50%) translate(${mid.x}px, ${mid.y}px)` }}
                        title={tip}
                    >
                        {edge.added ? "+" : ""}
                        {edge.links.length > 1 ? edge.links.length : ""}
                    </span>
                </EdgeLabelRenderer>
            ) : null}
        </>
    );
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

/** The arrowheads, one per edge mark, coloured by CSS. */
function Markers() {
    const ids: EdgeMark[] = ["plain", "up", "down", "faded"];
    return (
        <svg className="markers" aria-hidden="true" width="0" height="0">
            <defs>
                {ids.map((m) => (
                    <marker
                        key={m}
                        id={`ig-arrow-${m}`}
                        className={`arrow m-${m}`}
                        viewBox="0 0 10 10"
                        refX="9"
                        refY="5"
                        markerWidth="7"
                        markerHeight="7"
                        orient="auto-start-reverse"
                    >
                        <path d="M0,0 L10,5 L0,10 z" />
                    </marker>
                ))}
            </defs>
        </svg>
    );
}

type Laid = { view: View; layout: Layout };

/**
 * Moves the view as the latest focus request asks, once the layout that answers it is up: keeps
 * the toggled item still on screen (`keep`, #26), centres one node (`centre`), or fits the graph.
 */
function FocusOnRequest({ laid }: { laid: Laid | null }) {
    const focus = useGraph((s) => s.focus);
    const flow = useReactFlow();
    const width = useViewportStore((s) => s.width);
    const height = useViewportStore((s) => s.height);
    const done = useRef(-1);
    // The picture on screen when a request is made: a `keep` request is measured against it.
    const shown = useRef<Laid | null>(null);
    // Before the browser paints the new layout, so a kept item never shows a frame elsewhere.
    useLayoutEffect(() => {
        if (laid === null) return;
        const before = shown.current;
        shown.current = laid;
        if (done.current === focus.seq) return;
        done.current = focus.seq;
        if (focus.mode === "keep") {
            // At once, not animated: the item doesn't move, what's beside it does.
            if (focus.id !== null && before !== null)
                void flow.setViewport(keepInPlace(focus.id, before, laid, flow.getViewport()));
            return;
        }
        // Let React Flow take the new nodes in before moving the viewport.
        const frame = requestAnimationFrame(() => {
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
    }, [laid, focus, flow, width, height]);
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

/** What keyboard focus needs in view: a card whole, an open box its header's first 380 (its least width). */
function headerOf(node: Box): Box {
    return { x: node.x, y: node.y, width: Math.min(node.width, 380), height: Math.min(node.height, 60) };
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
