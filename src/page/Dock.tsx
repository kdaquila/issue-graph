// The graph and the panel, laid out (#55, #73). The panel is always docked on a wide window: the
// graph sits in the first pane of a react-resizable-panels `Group`, a splitter and a second pane
// holding the details (`DockedPanel`) beside it, its width set by dragging the splitter or by its
// arrow keys, collapsible to a strip by its button or by dragging it narrow, both remembered
// (dock-slice.ts). Under 900px the group holds the graph alone, and the panel is drawn below it
// (always, since #103). The graph's pane holds the status bar under the canvas
// (#94). The graph is always the group's first pane, so crossing 900px never mounts it again and
// the view stays where it was. Selecting a card or an arrow opens a collapsed panel.
import useMediaQuery from "@mui/material/useMediaQuery";
import { useEffect, useRef } from "react";
import { Group, Panel as Pane, Separator, usePanelRef } from "react-resizable-panels";
import { DOCK_COLLAPSED, DOCK_MIN } from "./dock-slice.ts";
import { Graph } from "./Graph.tsx";
import type { LayoutEngine } from "./layout.ts";
import { DockedPanel, Panel } from "./Panel.tsx";
import { RefreshFailed, StatusBar } from "./StatusBar.tsx";
import { useGraph } from "./store.ts";

/** Under this width the panel goes below the graph (style.css's breakpoint). */
export const NARROW = "(max-width: 899.98px)";

/** A pane clips rather than scrolls: the graph pans itself, and the panel scrolls its own body. */
const CLIP = { overflow: "hidden" } as const;

export function Main({ engine, now, retry }: { engine: LayoutEngine; now: () => number; retry: () => void }) {
    const width = useGraph((s) => s.dockWidth);
    const collapsed = useGraph((s) => s.dockCollapsed);
    const setDockSize = useGraph((s) => s.setDockSize);
    // noSsr: the first render already knows the width, so a narrow window never draws the dock first.
    const narrow = useMediaQuery(NARROW, { noSsr: true });
    const details = usePanelRef();
    const groupEl = useRef<HTMLDivElement>(null);
    const separator = useRef<HTMLDivElement>(null);
    // The store opened it (a selection, #73): the pane follows at the remembered width. The strip's ‹
    // and a drag have already moved the pane by the time the store hears of it, so they do nothing here.
    useEffect(() => {
        const pane = details.current;
        if (!collapsed && pane !== null && pane.isCollapsed()) pane.resize(width);
    }, [collapsed, width, details]);
    return (
        <main className="main">
            <Group
                orientation="horizontal"
                elementRef={groupEl}
                className="dock"
                // The group's own style sets its height to 100%; under 900px the graph takes 70vh, the panel below it.
                style={narrow ? { height: "70vh", flex: "none" } : undefined}
                onLayoutChanged={(layout, meta) => {
                    // A drag, or the splitter's arrow keys (which the library doesn't count as the user's, so
                    // they're told by the splitter having the focus): keep the width, and whether it was
                    // dragged shut. The buttons below record their own change; a window resize, which keeps
                    // the panel's pixels unless 70% of the window cuts it, saves nothing.
                    const group = groupEl.current;
                    const sep = separator.current;
                    const graph = layout["graph"];
                    if (group === null || sep === null || graph === undefined) return;
                    if (!meta.isUserInteraction && document.activeElement !== sep) return;
                    // The layout is in percent of the panes' room (the group less the splitter); the pane's
                    // own size isn't up to date yet when the keys move it.
                    const px = ((100 - graph) / 100) * (group.clientWidth - sep.offsetWidth);
                    if (px > 0) setDockSize(px, px <= DOCK_COLLAPSED + 1);
                }}
            >
                <Pane id="graph" minSize="30%" className="dock-graph" style={CLIP}>
                    <Graph engine={engine} />
                    <RefreshFailed retry={retry} />
                    <StatusBar now={now} />
                </Pane>
                {narrow ? null : (
                    <>
                        <Separator elementRef={separator} className="dock-sep" aria-label="Resize the details panel" />
                        {/* No id, so each return from under 900px is a new pane to the library, at the store's
                            size: with one, it gave the pane the share it had when it went, which stuck an open
                            panel at the strip's 40px when a selection had opened it below. */}
                        <Pane
                            panelRef={details}
                            collapsible
                            collapsedSize={DOCK_COLLAPSED}
                            minSize={DOCK_MIN}
                            maxSize="70%"
                            defaultSize={collapsed ? DOCK_COLLAPSED : width}
                            groupResizeBehavior="preserve-pixel-size"
                            className="dock-details"
                            style={CLIP}
                        >
                            <DockedPanel
                                collapsed={collapsed}
                                onCollapse={() => {
                                    details.current?.collapse();
                                    setDockSize(width, true);
                                }}
                                onExpand={() => {
                                    details.current?.resize(width);
                                    setDockSize(width, false);
                                }}
                            />
                        </Pane>
                    </>
                )}
            </Group>
            {narrow ? <Panel /> : null}
        </main>
    );
}
