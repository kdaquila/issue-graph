// The side panel: what's selected, an item's or an arrow's details (`Details.tsx`), under a plain
// "Details" heading (#141; one of two views beside the pending edits from #103 until then). Always
// docked at the graph's right since #73: a resizable, collapsible side panel (`Dock.tsx` lays it
// out), which stays with nothing selected and then says how to fill it, and collapses to a strip, one
// button with the word "Details". Under 900px it's drawn below the graph (style.css), folding to its
// title bar. MUI's Paper and buttons (#394); the dock's glyphs are the address row's `Glyph`.
import ButtonBase from "@mui/material/ButtonBase";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import type { ReactNode } from "react";
import type { Analysis } from "../core/analyse.ts";
import { label } from "../core/model.ts";
import { ArrowDetails, ItemDetails } from "./Details.tsx";
import { Glyph } from "./glyph.tsx";
import { useAnalysis } from "./snapshot.ts";
import { useGraph, type SelectedArrow } from "./store.ts";

/** The dock's glyphs (#55): the chevrons that collapse and expand it. */
const COLLAPSE = "M6.5 3.5 11 8l-4.5 4.5";
const EXPAND = "M9.5 3.5 5 8l4.5 4.5";
/** The empty dock's picture: a card, and a pointer clicking it. */
const PICK = "M1.5 2.5h10v6.5h-10z M8.5 7.5l1.6 6 1.2-2.3 2.4 2.4 1-1-2.4-2.4 2.3-1.2z";

/** What's selected, as the panel shows it: its body, and `name`, it in words, for the strip's accessible name. */
interface Shown {
    readonly name: string;
    readonly body: ReactNode;
    readonly clear: () => void;
}

/** What's selected; null with nothing selected, or a selection the input no longer holds. */
function useSelection(): Shown | null {
    const analysis = useAnalysis();
    const selected = useGraph((s) => s.selected);
    const select = useGraph((s) => s.select);
    const arrow = useGraph((s) => s.arrow);
    const selectArrow = useGraph((s) => s.selectArrow);
    if (analysis === null) return null;
    if (arrow !== null)
        return {
            name: arrowName(analysis, arrow),
            body: <ArrowDetails analysis={analysis} arrow={arrow} />,
            clear: () => selectArrow(null),
        };
    const item = selected === null ? undefined : analysis.model.items.get(selected);
    if (item === undefined) return null;
    return {
        name: `${label(analysis.model, item.id)} ${item.title}`,
        body: <ItemDetails analysis={analysis} id={item.id} />,
        clear: () => select(null),
    };
}

/** The title bar: "Details", × to clear the selection, and the panel's own button (`children`). */
function TitleBar({ shown, children }: { shown: Shown | null; children: ReactNode }) {
    return (
        <header className="panel-hd">
            <Typography component="h2" className="panel-title">
                Details
            </Typography>
            {shown === null ? null : (
                <IconButton size="small" aria-label="Clear the selection" onClick={shown.clear}>
                    ×
                </IconButton>
            )}
            {children}
        </header>
    );
}

/** The panel's body: the details, or how to fill it. */
function PanelBody({ shown }: { shown: Shown | null }) {
    if (shown === null)
        return (
            <div className="dock-empty" id="panel-body">
                <Glyph d={PICK} size={48} />
                <Typography color="text.secondary">Select a card or an arrow to see its details</Typography>
            </div>
        );
    return (
        <div className="panel-body" id="panel-body">
            {shown.body}
        </div>
    );
}

/** The panel under 900px, always below the graph, folding to its title bar (▾, the store's `panelOpen`). */
export function Panel() {
    const ready = useAnalysis() !== null;
    const open = useGraph((s) => s.panelOpen);
    const setOpen = useGraph((s) => s.setPanelOpen);
    const shown = useSelection();
    if (!ready) return null;
    return (
        <Paper
            component="aside"
            elevation={6}
            className="panel"
            data-open={open ? "" : undefined}
            aria-label="Side panel"
        >
            <TitleBar shown={shown}>
                <IconButton
                    size="small"
                    aria-expanded={open}
                    aria-controls="panel-body"
                    aria-label={open ? "Collapse the panel" : "Open the panel"}
                    onClick={() => setOpen(!open)}
                >
                    {open ? "▾" : "▴"}
                </IconButton>
            </TitleBar>
            {open ? <PanelBody shown={shown} /> : null}
        </Paper>
    );
}

/**
 * The docked panel (#55), filling the side panel `Dock.tsx` sizes. Collapsed (#73), one button fills
 * the strip: the ‹ and the word "Details" turned to read bottom to top, a dot under it while
 * something is selected; a click anywhere on it expands the panel.
 */
export function DockedPanel({
    collapsed,
    onCollapse,
    onExpand,
}: {
    collapsed: boolean;
    onCollapse: () => void;
    onExpand: () => void;
}) {
    const shown = useSelection();
    if (collapsed) {
        const expand = shown === null ? "Expand the details panel" : `Expand the details panel: ${shown.name}`;
        return (
            <aside className="dock-panel" aria-label="Side panel (collapsed)">
                <ButtonBase
                    className="dock-strip-btn"
                    aria-expanded={false}
                    aria-label={expand}
                    title={expand}
                    onClick={onExpand}
                >
                    <Glyph d={EXPAND} />
                    <span className="dock-strip-word">Details</span>
                    {shown === null ? null : <span className="dock-strip-dot" />}
                </ButtonBase>
            </aside>
        );
    }
    return (
        <aside className="dock-panel" aria-label="Side panel">
            <TitleBar shown={shown}>
                <IconButton
                    size="small"
                    aria-expanded={true}
                    aria-label="Collapse the side panel"
                    title="Collapse the side panel"
                    onClick={onCollapse}
                >
                    <Glyph d={COLLAPSE} />
                </IconButton>
            </TitleBar>
            <PanelBody shown={shown} />
        </aside>
    );
}

/** A selected arrow in words: "#a blocks #b", or how many links a merged one holds. */
function arrowName(analysis: Analysis, arrow: SelectedArrow): string {
    const only = arrow.links.length === 1 ? arrow.links[0] : undefined;
    if (only === undefined) return `${arrow.links.length} links`;
    return `${label(analysis.model, only.blocker)} blocks ${label(analysis.model, only.item)}`;
}
