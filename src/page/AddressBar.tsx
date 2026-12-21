// The address row (#36), the page's first row since #103 folded the header into it: the mark and
// the name at its left (and, while the server has plans, the Showing picker), then an address bar in the manner of a file
// explorer's (Up one level, Refresh, then the selection's path: the source, each ancestor and the
// selected item, with a › after each node that lists its children), and Search at its right end.
// Picking anything here selects it as search does (`jump`: its ancestors open, it's centred, and a
// filter that hides it is cleared with a note); the source's button clears the selection. When the
// row is too narrow, the titles shrink first, then the path's middle nodes fold into a "…" menu,
// then the titles go, keeping the source, the parent and the selected item. A › or "…" opens a
// list you can type to narrow (#45), as Search's is. MUI's, in the page's own glyphs (mui.md).
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Popover from "@mui/material/Popover";
import type { PopperProps } from "@mui/material/Popper";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Analysis } from "../core/analyse.ts";
import { ancestors, label } from "../core/model.ts";
import { planInfo } from "../plan/plan.ts";
import { itemClass, statusName } from "./chips.tsx";
import { search } from "./describe.ts";
import { Picker } from "./Editors.tsx";
import { CHEVRON, Glyph, LENS, REFRESH, UP } from "./glyph.tsx";
import { Logo } from "./Logo.tsx";
import { useGraph } from "./store.ts";

export interface AddressRowProps {
    /** Reads the source again from the local server, in place; null when it didn't come from there. */
    onRefresh: (() => void) | null;
    /** Whether a refresh is under way. */
    refreshing: boolean;
}

/**
 * The page's top row (#103): the mark and "Issue Graph", `picker` (the plans' Showing, when there
 * are plans), then, once a graph is on screen, the address bar and Search. Without a graph (loading,
 * missing, refused) it holds the name and the picker only, so a plan can still be switched away from.
 */
export function AddressRow({ onRefresh, refreshing, picker }: AddressRowProps & { picker?: ReactNode }) {
    const ready = useGraph((s) => s.analysis !== null);
    return (
        <Box className="address-row" component="header">
            <div className="brand">
                <Logo />
                <Typography variant="h6" component="h1">
                    Issue Graph
                </Typography>
            </div>
            {picker}
            {ready ? (
                <>
                    <AddressBar onRefresh={onRefresh} refreshing={refreshing} />
                    <Search />
                </>
            ) : null}
        </Box>
    );
}

/**
 * Search by key or title; picking a match jumps to it (opening its ancestors). It reads "Search",
 * after a drawn magnifying glass (#51); its accessible name and tooltip say what it searches.
 */
function Search() {
    const analysis = useGraph((s) => s.analysis);
    const jump = useGraph((s) => s.jump);
    if (analysis === null) return null;
    return (
        <Picker
            analysis={analysis}
            className="search"
            label="Search by key or title"
            title="Search by key (#n) or title"
            placeholder="Search"
            icon={<Glyph d={LENS} />}
            onPick={jump}
        />
    );
}

/** The root of every path: the source, named as the status bar names it (a plan by its title). */
const ROOT = "";

/**
 * The selected item's path, from the top: its ancestors in the graph, then the item itself; empty
 * when nothing (or nothing the graph has) is selected. An ancestor outside the graph isn't a node.
 */
export function pathTo(analysis: Analysis, selected: string | null): string[] {
    const { model } = analysis;
    if (selected === null || !model.items.has(selected)) return [];
    return [
        ...ancestors(model, selected)
            .filter((id) => model.items.has(id))
            .toReversed(),
        selected,
    ];
}

/** A node's children: the top-level items under the root, else the item's own, in the model's order. */
function childrenOf(analysis: Analysis, node: string): readonly string[] {
    return node === ROOT ? analysis.model.roots : (analysis.model.children.get(node) ?? []);
}

/**
 * How far a path of `length` items has folded to fit: 0 shows every node, each step up to `middle`
 * folds one more of the middle nodes (from the top) into "…", and one step past that drops the
 * titles too. The source, the parent and the selected item never fold.
 */
export function foldSteps(length: number): { middle: number; max: number } {
    const middle = Math.max(0, length - 2);
    return { middle, max: middle + 1 };
}

/** The least a title is cut to, in px, before the path folds a step instead. */
export const TITLE_FLOOR = 64;

/**
 * Whether the path doesn't fit its bar: its nodes overflow it, or a title (shrinking with an
 * ellipsis) has been cut below `TITLE_FLOOR` while its text is longer.
 */
function tooNarrow(path: HTMLElement): boolean {
    if (path.scrollWidth > path.clientWidth + 1) return true;
    for (const t of path.querySelectorAll<HTMLElement>(".addr-title"))
        if (t.clientWidth + 1 < Math.min(t.scrollWidth, TITLE_FLOOR)) return true;
    return false;
}

/** A menu takes Escape (MUI's Modal closes it) and it goes no further: not to the selection. */
function keepEscape(e: KeyboardEvent) {
    if (e.key === "Escape") {
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
    }
}

/** The Autocomplete's list shown in place, in the menu's own popover, not in a popper of its own. */
function InPlace({ open, children, className, role }: PopperProps) {
    if (!open) return null;
    return (
        <div className={`${className ?? ""} addr-list`} role={role}>
            {typeof children === "function" ? null : children}
        </div>
    );
}

/** An option, wrapped so the marked one can be the Autocomplete's value apart from the option itself. */
interface Opt {
    id: string;
}

/**
 * A › or "…" menu (#45): a popover holding a field, focused on open, over the list of `ids`, narrowed
 * as you type by key or title, ranked as Search ranks (`search`). Arrows move, Enter or a click
 * picks, Escape closes it and goes no further. `marked` (the next node on the path) is marked, and
 * highlighted while nothing's typed.
 */
function NodeMenu({
    analysis,
    anchor,
    name,
    ids,
    marked,
    onPick,
    onClose,
}: {
    analysis: Analysis;
    anchor: HTMLElement;
    /** The menu's name: "Under #n", or "More on the path". */
    name: string;
    ids: readonly string[];
    marked: string | undefined;
    onPick: (id: string) => void;
    onClose: () => void;
}) {
    const { model } = analysis;
    const [query, setQuery] = useState("");
    // One object per item for the menu's life: the list keeps its highlight across renders.
    const [options] = useState(() => new Map(ids.map((id) => [id, { id }])));
    const shown = search(analysis, query, Infinity, ids).flatMap((id) => options.get(id) ?? []);
    // A copy, not the option: picking the marked one is still a change, so it still picks.
    const value = query === "" && marked !== undefined && options.has(marked) ? { id: marked } : null;
    return (
        <Popover
            open
            anchorEl={anchor}
            onClose={onClose}
            onKeyDown={keepEscape}
            anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
            slotProps={{ paper: { className: "addr-menu", role: "dialog", "aria-label": name } }}
        >
            <Autocomplete<Opt, false, true, false>
                className="addr-narrow"
                open
                options={shown}
                // Null while something's typed, though not clearable: the field has no ×.
                value={value as Opt}
                inputValue={query}
                onInputChange={(_, v, reason) => {
                    if (reason === "input") setQuery(v);
                }}
                onChange={(_, opt) => onPick(opt.id)}
                onClose={(_, reason) => {
                    if (reason === "escape") onClose();
                }}
                onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                }}
                filterOptions={(opts) => opts}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                getOptionLabel={(o) => `${label(model, o.id)} ${model.items.get(o.id)?.title ?? ""}`}
                autoHighlight
                disableClearable
                forcePopupIcon={false}
                noOptionsText="No match"
                slots={{ popper: InPlace }}
                slotProps={{
                    listbox: { "aria-label": `${name}: items` },
                    paper: { elevation: 0, className: "addr-list-paper" },
                }}
                renderOption={(props, o) => {
                    const { key, ...rest } = props;
                    const mark = o.id === marked;
                    return (
                        <li
                            key={key}
                            {...rest}
                            className={`${rest.className ?? ""} pick-opt${mark ? " addr-marked" : ""}`}
                            data-marked={mark ? "" : undefined}
                        >
                            <span className="key">{label(model, o.id)}</span>
                            <span className="ti">{model.items.get(o.id)?.title}</span>
                            <span className={`chip ${itemClass(analysis, o.id)}`}>{statusName(analysis, o.id)}</span>
                        </li>
                    );
                }}
                renderInput={(params) => (
                    <TextField
                        {...params}
                        autoFocus
                        size="small"
                        placeholder="Type to narrow: #n or title"
                        slotProps={{
                            ...params.slotProps,
                            htmlInput: { ...params.slotProps.htmlInput, "aria-label": `${name}: narrow` },
                        }}
                    />
                )}
            />
        </Popover>
    );
}

function AddressBar({ onRefresh, refreshing }: AddressRowProps) {
    const analysis = useGraph((s) => s.analysis);
    const input = useGraph((s) => s.input);
    const selected = useGraph((s) => s.selected);
    const select = useGraph((s) => s.select);
    const jump = useGraph((s) => s.jump);
    const ref = useRef<HTMLElement>(null);
    // The open menu: which node's children (or the folded nodes, "…"), and its button.
    const [opened, setMenu] = useState<{ node: string | "…"; anchor: HTMLElement; at: string } | null>(null);
    // The bar's width, as last seen; a new width starts the folding again.
    const [width, setWidth] = useState(0);
    // How far the path has folded, for the path and width it was worked out for (`at`).
    const [fold, setFold] = useState({ at: "", step: 0 });

    const path = analysis === null ? [] : pathTo(analysis, selected);
    const { middle, max } = foldSteps(path.length);
    const at = `${path.join(" ")}|${width}`;
    const step = fold.at === at ? fold.step : 0;

    useEffect(() => {
        const el = ref.current;
        if (el === null || typeof ResizeObserver === "undefined") return;
        const watch = new ResizeObserver((entries) => setWidth(Math.round(entries[0]?.contentRect.width ?? 0)));
        watch.observe(el);
        return () => watch.disconnect();
    }, []);
    // A new path, or a new width, starts unfolded; then each layout folds one more step while the
    // nodes overflow the bar, before anything is painted.
    useLayoutEffect(() => {
        const el = ref.current;
        if (el !== null && step < max && tooNarrow(el)) setFold({ at, step: step + 1 });
    }, [at, step, max]);

    // A new path or fold replaces the buttons a menu hangs from, so a menu opened before it is closed.
    const here = `${at}|${step}`;
    const menu = opened?.at === here ? opened : null;

    if (analysis === null || input === null) return null;
    const { model } = analysis;
    const plan = planInfo(input);
    const rootName = plan?.title ?? input.source.name ?? input.source.kind ?? "Input";
    const folded = Math.min(step, middle);
    const compact = step > middle;
    const parent = path.length >= 2 ? path[path.length - 2]! : null;

    const nodes = [ROOT, ...path];
    // The folded nodes are path[0 .. folded), nodes[1 .. folded].
    const hidden = path.slice(0, folded);
    const shown = nodes.filter((_, i) => i === 0 || i > folded);

    const pick = (node: string) => {
        setMenu(null);
        if (node === ROOT) select(null);
        else jump(node);
    };
    const up = () => {
        if (selected === null) return;
        if (parent === null) select(null);
        else jump(parent);
    };
    const nameOf = (node: string) => (node === ROOT ? rootName : label(model, node));
    const chevron = (node: string) => {
        if (childrenOf(analysis, node).length === 0) return null;
        const open = menu?.node === node;
        return (
            <IconButton
                className="addr-chev"
                size="small"
                aria-label={`Items under ${nameOf(node)}`}
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={(e) => setMenu({ node, anchor: e.currentTarget, at: here })}
            >
                <span className={open ? "addr-chev-glyph open" : "addr-chev-glyph"}>
                    <Glyph d={CHEVRON} />
                </span>
            </IconButton>
        );
    };

    // The node the open menu leads to, marked in its list: the next one on the path.
    const nextOnPath = (node: string): string | undefined => {
        const i = nodes.indexOf(node);
        return i < 0 ? undefined : nodes[i + 1];
    };
    const menuItems = menu === null ? [] : menu.node === "…" ? hidden : childrenOf(analysis, menu.node);
    const marked = menu === null || menu.node === "…" ? undefined : nextOnPath(menu.node);

    return (
        <Box className={compact ? "address compact" : "address"} role="group" aria-label="Address">
            <IconButton
                className="addr-btn"
                size="small"
                aria-label="Up one level"
                title={
                    selected === null
                        ? "Up one level: nothing is selected"
                        : parent === null
                          ? `Up one level: to ${rootName}`
                          : `Up one level: to ${label(model, parent)}`
                }
                disabled={selected === null}
                onClick={up}
            >
                <Glyph d={UP} />
            </IconButton>
            <IconButton
                className="addr-btn"
                size="small"
                aria-label="Refresh"
                title={
                    onRefresh === null
                        ? "Refresh: this input was opened or pasted, so there's nothing to read again"
                        : "Refresh: read the snapshot again from the local server, keeping the view and edits. It doesn't fetch from the tracker: ask the agent for a fresh snapshot."
                }
                disabled={onRefresh === null}
                aria-busy={refreshing}
                // Not disabled while busy: a disabled button drops the keyboard's focus.
                onClick={refreshing ? undefined : (onRefresh ?? undefined)}
            >
                <Glyph d={REFRESH} />
            </IconButton>
            <nav className="addr-path" aria-label="The selection's path" ref={ref}>
                {shown.map((node, i) => {
                    const current = node === (selected ?? ROOT);
                    const item = node === ROOT ? undefined : model.items.get(node);
                    return (
                        <Fragment key={node === ROOT ? "\u0000root" : node}>
                            {i === 1 && hidden.length > 0 ? (
                                <>
                                    <IconButton
                                        className="addr-chev"
                                        size="small"
                                        aria-label={`${hidden.length} more on the path`}
                                        aria-haspopup="dialog"
                                        aria-expanded={menu?.node === "…"}
                                        onClick={(e) => setMenu({ node: "…", anchor: e.currentTarget, at: here })}
                                    >
                                        <span aria-hidden="true">…</span>
                                    </IconButton>
                                    {chevron(hidden[hidden.length - 1]!)}
                                </>
                            ) : null}
                            <Button
                                className="addr-node"
                                size="small"
                                variant="text"
                                aria-current={current ? "location" : undefined}
                                title={item === undefined ? rootName : `${label(model, node)} ${item.title}`}
                                onClick={() => pick(node)}
                            >
                                {item === undefined ? (
                                    <span className="addr-title addr-root">{rootName}</span>
                                ) : (
                                    <>
                                        <span className="addr-key">{label(model, node)}</span>{" "}
                                        <span className="addr-title">{item.title}</span>
                                    </>
                                )}
                            </Button>
                            {chevron(node)}
                        </Fragment>
                    );
                })}
            </nav>
            {menu === null ? null : (
                <NodeMenu
                    // A new menu, or a new list under it (a refresh), starts afresh with an empty field.
                    key={`${menu.node}|${here}|${menuItems.join(" ")}`}
                    analysis={analysis}
                    anchor={menu.anchor}
                    name={menu.node === "…" ? "More on the path" : `Under ${nameOf(menu.node)}`}
                    ids={menuItems}
                    marked={marked}
                    onPick={pick}
                    onClose={() => setMenu(null)}
                />
            )}
        </Box>
    );
}
