// The graph: the view laid out by ELK, drawn by React Flow. Cards and boxes are React Flow nodes
// (a box's children carry its `parentId`); links are drawn along ELK's routes. Laying out runs in
// the engine (a Web Worker on the page); the last picture stays up until the next one is ready.
import Tooltip from "@mui/material/Tooltip";
import {
    Background,
    ControlButton,
    Controls,
    EdgeLabelRenderer,
    Handle,
    Position,
    ReactFlow,
    ReactFlowProvider,
    useReactFlow,
    useViewportStore,
    type Edge,
    type EdgeProps,
    type Node,
    type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
    memo,
    useCallback,
    type MouseEvent,
    type ReactElement,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import { label } from "../core/model.ts";
import type { Swatch } from "./card-chip.ts";
import { CardChipSet, itemClass, statusName } from "./chips.tsx";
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
import { cardChipsOf, useGraph, type GraphState, type SelectedArrow } from "./store.ts";
import { filterView } from "./filter-store.ts";
import { STATUS, type Facet } from "./filters.ts";
import { CHEVRON_DOWN, CHEVRON_UP, COLLAPSE, EXPAND, Glyph } from "./glyph.tsx";
import { buildView, selectedNode, type View, type ViewEdge } from "./view.ts";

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
/** `selected`: the selected arrow (#31). */
type LinkData = {
    points: readonly Point[];
    edge: ViewEdge;
    selected: boolean;
};
type LinkEdge = Edge<LinkData, "link">;

type AnyNode = CardNode | BoxNode;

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
    const { matches, showDone, under } = useGraph(filterView);
    const selected = useGraph((s) => s.selected);
    const select = useGraph((s) => s.select);
    const arrow = useGraph((s) => s.arrow);
    const selectArrow = useGraph((s) => s.selectArrow);
    const followArrow = useGraph((s) => s.followArrow);
    // A box's right-click menu (#131), while one is open.
    const [boxMenu, setBoxMenu] = useState<BoxMenuAt | null>(null);

    const view = useMemo(
        () => (analysis === null ? null : buildView(analysis, { expanded, showDone, matches, under })),
        [analysis, expanded, showDone, matches, under],
    );
    const input = useGraph((s) => s.input);
    const [laid, setLaid] = useState<Laid | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (view === null) return;
        let live = true;
        engine(toElk(view)).then(
            (result) => {
                if (!live) return;
                setLaid({ view, layout: fromElk(result), input });
                setError(null);
            },
            (e: unknown) => {
                if (live) setError(String(e));
            },
        );
        return () => {
            live = false;
        };
        // A new snapshot always makes a new view, so `input` lays nothing out by itself.
    }, [view, input, engine]);

    const pending = laid === null || laid.view !== view;
    const shown = laid?.view ?? null;
    const nodes = useMemo(
        (): AnyNode[] =>
            laid === null ? [] : toNodes(laid.view, laid.layout, selectedNode(laid.view, selected), matches, arrow),
        [laid, selected, matches, arrow],
    );
    const edges = useMemo(
        (): LinkEdge[] => (laid === null ? [] : toEdges(laid.view, laid.layout, arrow?.id ?? null)),
        [laid, arrow],
    );

    // The selected arrow follows what's drawn (#31): the same edge, or, once a box opens or closes
    // round it, the one drawn for its first link now; gone with it, it's cleared.
    useEffect(() => {
        if (arrow === null || pending || shown === null) return;
        const first = arrow.links[0];
        const edge =
            shown.edges.find((e) => e.id === arrow.id) ??
            shown.edges.find((e) => e.links.some((l) => l.blocker === first?.blocker && l.item === first?.item));
        const next = edge === undefined ? null : arrowOf(edge);
        if (next === null || !sameArrow(arrow, next)) followArrow(next);
    }, [arrow, pending, shown, followArrow]);

    // A click on an arrow selects it, and a click on the selected one clears it, as a card's does.
    const edgeClick = useCallback(
        (_: MouseEvent, e: LinkEdge) => {
            if (shown === null || e.data === undefined) return;
            selectArrow(arrow?.id === e.id ? null : arrowOf(e.data.edge));
        },
        [shown, arrow, selectArrow],
    );
    // React Flow gives a node that's neither draggable nor selectable an inline `pointer-events:
    // none` unless the flow has a node mouse handler, and the cards' buttons inherit it (#19). The
    // buttons handle their own clicks (with selecting off, React Flow's click only calls this);
    // what's left is an open box's empty inside, which clears the selection as the pane does.
    const nodeClick = useCallback(
        (e: MouseEvent, node: AnyNode) => {
            if (node.type === "box" && !(e.target as Element).closest(".box-hd")) select(null);
        },
        [select],
    );
    // A right-click on a card or an open box (or Shift+F10 or the context-menu key on its main
    // button, which dispatch a contextmenu there, `openFromKey`) opens its menu (#131), the browser's
    // own kept from it; the empty canvas keeps the browser's. The main button takes the focus first,
    // so the menu gives it back as it closes.
    const nodeMenu = useCallback((e: MouseEvent, node: AnyNode) => {
        const el = (e.target as Element).closest(".react-flow__node");
        if (el === null) return;
        e.preventDefault();
        mainOf(el)?.focus({ preventScroll: true });
        setBoxMenu({ id: node.id, ...menuPoint(el, e.clientX, e.clientY) });
    }, []);

    if (analysis === null) return null;
    return (
        <div className="graph" data-pending={pending ? "" : undefined}>
            <ReactFlow<AnyNode, LinkEdge>
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                minZoom={0.05}
                maxZoom={2}
                nodesDraggable={false}
                nodesConnectable={false}
                edgesReconnectable={false}
                onEdgeClick={edgeClick}
                deleteKeyCode={null}
                nodesFocusable={false}
                edgesFocusable={false}
                elementsSelectable={false}
                onNodeClick={nodeClick}
                onNodeContextMenu={nodeMenu}
                onPaneClick={() => select(null)}
                proOptions={{ hideAttribution: true }}
                aria-label="The issues' graph"
            >
                <Background gap={24} size={1} />
                <Controls showInteractive={false} position="top-left">
                    <ToggleAll view={view} />
                </Controls>
                <Markers />
                <ZoomVariable />
                <FocusOnRequest laid={pending ? null : laid} />
                <PanToFocused laid={laid} />
            </ReactFlow>
            <BoxMenu at={boxMenu} onClose={() => setBoxMenu(null)} />
            {/* Not for a refresh (#165): no one asked for a new picture, so it comes unannounced. */}
            {pending && (laid === null || laid.input === input) ? (
                <p className="graph-status" role="status">
                    Laying out…
                </p>
            ) : null}
            {error !== null ? (
                <p className="graph-status bad" role="alert">
                    The layout failed: {error}
                </p>
            ) : null}
        </div>
    );
}

/**
 * Expand all and Collapse all as one button under Fit view (#159): it collapses while any box is
 * drawn open, else expands. Read from the view, so a box the filters hide doesn't count, and with
 * nothing shown that can open it's disabled.
 */
function ToggleAll({ view }: { view: View | null }) {
    const expandAll = useGraph((s) => s.expandAll);
    const collapseAll = useGraph((s) => s.collapseAll);
    const open = view?.nodes.some((n) => n.kind === "box") ?? false;
    const canOpen = view?.nodes.some((n) => n.children.length > 0) ?? false;
    const name = open ? "Collapse all" : "Expand all";
    return (
        <ControlButton
            className="toggle-all"
            title={name}
            aria-label={name}
            disabled={!canOpen}
            onClick={open ? collapseAll : expandAll}
        >
            <Glyph d={open ? COLLAPSE : EXPAND} />
        </ControlButton>
    );
}

function toNodes(
    view: View,
    layout: Layout,
    /** The node drawn selected: the selected item's, or the closed box standing for it. */
    picked: string | null,
    matches: ReadonlySet<string> | null,
    arrow: SelectedArrow | null,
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
                end: arrow !== null && (arrow.source === n.id || arrow.target === n.id),
            },
            draggable: false,
            selectable: false,
            focusable: false,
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
        out.push({
            id: e.id,
            source: e.source,
            target: e.target,
            type: "link",
            data: { points, edge: e, selected: sel },
            selectable: false,
            focusable: false,
            // On top of every other arrow, and of the cards (#31).
            ...(sel ? { zIndex: SELECTED_Z } : {}),
        });
    }
    return out;
}

/** Above every card and box, however deep: React Flow lifts a child node one level per box. */
const SELECTED_Z = 1000;

/** What the store keeps of a selected arrow. */
function arrowOf(e: ViewEdge): SelectedArrow {
    return { id: e.id, source: e.source, target: e.target, links: e.links };
}

function sameArrow(a: SelectedArrow, b: SelectedArrow): boolean {
    return (
        a.id === b.id &&
        a.source === b.source &&
        a.target === b.target &&
        a.links.length === b.links.length &&
        a.links.every((l, i) => l.blocker === b.links[i]?.blocker && l.item === b.links[i]?.item)
    );
}

/**
 * The item's own card (#64): a two-line header, its title over its key and the card chip's chips
 * (#110), with a down chevron to open it at its left end (#116), so it stays under the pointer as the
 * card opens (#95), carrying its child count. Its two handles, and a box's, are only what React Flow
 * needs to draw an edge: hidden, and taking no pointer (style.css).
 */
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
            <Handle type="target" position={Position.Left} isConnectable={false} />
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
            <Handle type="source" position={Position.Right} isConnectable={false} />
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
            <Handle type="target" position={Position.Left} isConnectable={false} />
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
            <Handle type="source" position={Position.Right} isConnectable={false} />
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
    const { points, edge, selected } = data;
    const d = pathOf(points);
    const tip = edge.links
        .map((l) => `${label(analysis.model, l.blocker)} blocks ${label(analysis.model, l.item)}`)
        .join("\n");
    const mid = middle(points);
    const cls = `link${edge.crossing ? " crossing" : ""}${edge.met ? " met" : ""}${selected ? " sel" : ""}${
        hover ? " hover" : ""
    }`;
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
            </g>
            {edge.links.length > 1 ? (
                <EdgeLabelRenderer>
                    <span
                        className={`link-count${selected ? " sel" : ""}`}
                        style={{
                            // A selected arrow's pill sits just above its line.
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
 * are sized in user space, not by the stroke, so a thicker line (hovered, selected) never enlarges its head (#59).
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

type Laid = { view: View; layout: Layout; input: Input | null };

/**
 * Moves the view as the latest focus request asks, once the layout that answers it is up: keeps
 * the toggled item still on screen (`keep`, #26), centres one node (`centre`), or fits the graph.
 * With no request waiting, a fresh snapshot (#140) holds what's on screen where it is (`holdView`):
 * no one asked for the view to move. The first picture is simply there, not moved to (#165).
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
    /** Whether a view has been set: the page's first isn't animated. */
    const opened = useRef(false);
    // The picture on screen when a request is made: a `keep` request is measured against it.
    const shown = useRef<Laid | null>(null);
    // Before the browser paints the new layout, so a kept item never shows a frame elsewhere.
    useLayoutEffect(() => {
        if (laid === null) return;
        const before = shown.current;
        shown.current = laid;
        if (done.current === focus.seq) {
            if (before === null || before.input === laid.input) return;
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
            const first = !opened.current;
            opened.current = true;
            const ms = first ? 0 : 250;
            moving.current = performance.now() + ms;
            const box = focus.id === null ? undefined : absolute(laid.layout, laid.view, focus.id);
            if (focus.mode === "fit" || box === undefined) {
                void flow.setViewport(overview(laid.layout, laid.view, width, height), {
                    duration: first ? 0 : 200,
                });
                return;
            }
            const zoom = Math.max(flow.getZoom(), 0.6);
            const tall = box.height > 400 || box.width > 900;
            if (tall) void flow.fitBounds(box, { padding: 0.1, duration: ms });
            else
                void flow.setCenter(box.x + box.width / 2 + panelShift(zoom), box.y + box.height / 2, {
                    zoom,
                    duration: ms,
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
