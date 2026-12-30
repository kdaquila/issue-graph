// @vitest-environment jsdom
// The page's components in jsdom: loading (and refusing) an input, opening and closing a box, the
// selection, Escape, and what's remembered per source. Layout runs on ELK itself, without a worker.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ELK from "elkjs/lib/elk.bundled.js";
import { createElement } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import type { Input } from "../schema/input.ts";
import { App } from "../src/page/App.tsx";
import { textOn } from "../src/page/card-chip.ts";
import { DOCK_COLLAPSED, DOCK_KEY, DOCK_MIN, DOCK_WIDTH } from "../src/page/dock-slice.ts";
import { filterView } from "../src/page/filter-store.ts";
import { STATUS } from "../src/page/filters.ts";
import { CHEVRON_DOWN, CHEVRON_UP, COLLAPSE, EXPAND } from "../src/page/glyph.tsx";
import { sideBeyond, sideFor, submenuBox } from "../src/page/menus.tsx";
import { ChoiceList, menuLimit } from "../src/page/Filters.tsx";
import { BOX_HEADER, CARD, type LayoutEngine } from "../src/page/layout.ts";
import { loadInput } from "../src/page/load.ts";
import { createGraphStore, viewKey } from "../src/page/store.ts";
import { analysisOf, putSnapshot, otherWithFields, seen, showSnapshot } from "./helpers.ts";

// jsdom gives this file a URL that isn't a path, so read from the folder the tests run in.
const other = readFileSync(resolve("fixtures/other/input.json"), "utf8");
const sample = readFileSync(resolve("fixtures/sample/input.json"), "utf8");
const fielded = JSON.stringify(otherWithFields(JSON.parse(other)));
const elk = new ELK();
const engine: LayoutEngine = (g) => elk.layout(g);
const serve = (body: string, status = 200) => (async () => new Response(body, { status })) as typeof fetch;

beforeAll(() => {
    // What React Flow needs from a browser that jsdom lacks.
    globalThis.ResizeObserver ??= class {
        readonly callback: ResizeObserverCallback;
        constructor(callback: ResizeObserverCallback) {
            this.callback = callback;
        }
        observe(target: Element) {
            const size = [{ inlineSize: 1200, blockSize: 800 }];
            const entry = {
                target,
                contentRect: { width: 1200, height: 800 },
                borderBoxSize: size,
                contentBoxSize: size,
            } as unknown as ResizeObserverEntry;
            this.callback([entry], this as unknown as ResizeObserver);
        }
        unobserve() {}
        disconnect() {}
    } as unknown as typeof ResizeObserver;
    globalThis.DOMMatrixReadOnly ??= class {
        m22 = 1;
    } as unknown as typeof DOMMatrixReadOnly;
    // jsdom lays nothing out; give the graph's pane a size, so React Flow has one to lay the view out in.
    for (const [name, value] of [
        ["offsetWidth", 1200],
        ["offsetHeight", 800],
    ] as const) {
        Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
    }
});
afterEach(() => {
    cleanup();
    localStorage.clear();
});

/** Presses the canvas's one button for the whole graph (#159), which must be saying `name`. */
function toggleAll(name: "Expand all" | "Collapse all") {
    fireEvent.click(screen.getByRole("button", { name }));
}

/** Runs an item of the bar's View menu (#62): Reset view. */
async function viewItem(name: string) {
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "View" })).getByRole("menuitem", { name }));
    // The menu closes as the item runs; wait for it to go, so the next menu opens over a clear page.
    await waitFor(() => expect(document.querySelector(".vm")).toBeNull());
}

/** The View menu's Card chip row, stepping back to the rows if Card chip took their place. */
function cardChipRow(): HTMLElement {
    const back = screen.queryByRole("button", { name: "Back to the View menu" });
    if (back !== null) fireEvent.click(back);
    return screen.getByRole("menuitem", { name: /^Card chip/ });
}

/** React Flow's viewport, read from the transform it writes. */
function viewport(): { x: number; y: number; zoom: number } {
    const t = document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "";
    // jsdom writes translate(0px, 0px) as translate(0px).
    const m = /translate\(([-\d.e]+)px(?:,\s*([-\d.e]+)px)?\)\s*scale\(([-\d.e]+)\)/.exec(t);
    if (m === null) throw new Error(`no viewport in "${t}"`);
    return { x: Number(m[1]), y: Number(m[2] ?? 0), zoom: Number(m[3]) };
}

/** Where a node's top left sits on screen: its place in the graph through the viewport. */
function onScreen(id: string): { x: number; y: number } {
    const t = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)?.style.transform ?? "";
    const m = /translate\(([-\d.e]+)px(?:,\s*([-\d.e]+)px)?\)/.exec(t);
    if (m === null) throw new Error(`no node ${id}`);
    const v = viewport();
    return { x: v.x + Number(m[1]) * v.zoom, y: v.y + Number(m[2] ?? 0) * v.zoom };
}

/**
 * Where a node's ▸ or ▾ is centred on screen (#95): 11 in from its left side, 28 wide, and halfway
 * down a card or an open box's header.
 */
function toggleOnScreen(id: string): { x: number; y: number } {
    const at = onScreen(id);
    const { zoom } = viewport();
    const box = document.querySelector(`.react-flow__node[data-id="${id}"] > .box`) !== null;
    return { x: at.x + 25 * zoom, y: at.y + (box ? BOX_HEADER / 2 : CARD.height / 2) * zoom };
}

/** Lets the view's animations (at most 250 ms) and the frame before them finish. */
async function settled(): Promise<void> {
    await act(() => new Promise((r) => setTimeout(r, 400)));
}

/**
 * A press, a 3 px move and a release, then the click the browser sends after it: the path a real
 * mouse takes, through d3-zoom's listeners (its mousedown on the pane, its moves and release on
 * the window, and the click it swallows after a pan).
 */
function wobblyClick(el: Element): void {
    // d3-zoom listens for the move and release on the press's `view`, which must be jsdom's own
    // window: Vitest's global `window` stands in for it, and MouseEvent refuses that as a view.
    const view = (globalThis as unknown as { jsdom: { window: Window & typeof globalThis } }).jsdom.window;
    const mouse = (target: EventTarget, kind: string, clientX: number, clientY: number) =>
        target.dispatchEvent(
            new view.MouseEvent(kind, { bubbles: true, cancelable: true, button: 0, clientX, clientY, view }),
        );
    act(() => {
        fireEvent.pointerDown(el, { button: 0 });
        mouse(el, "mousedown", 100, 100);
        mouse(view, "mousemove", 103, 102);
        mouse(view, "mouseup", 103, 102);
        fireEvent.pointerUp(el, { button: 0 });
        mouse(el, "click", 103, 102);
    });
}

/** The dock's saved state (#55), its splitter, and the panel (docked, or below the graph under 900px). */
const savedDock = (): unknown => JSON.parse(localStorage.getItem(DOCK_KEY) ?? "null") as unknown;
const splitter = (): HTMLElement | null => screen.queryByRole("separator", { name: "Resize the details panel" });
const sidePanel = (): HTMLElement => screen.getByRole("complementary");
/**
 * Whether the docked pane is `px` wide, within 2 (a share is rounded): its share of the panes' room, which is
 * two panes of 1200 px, as every element here is (beforeAll).
 */
const paneIs = (px: number): boolean => {
    const pane = sidePanel().closest<HTMLElement>("[data-panel]")!;
    return Math.abs(Number(pane.style.flexGrow) * 2400 - px) < 2;
};
/** With nothing selected the docked panel (#73: always, on a wide window) shows only its placeholder. */
const placeholderOnly = (): boolean =>
    within(sidePanel()).queryByText("Select a card or an arrow to see its details") !== null &&
    within(sidePanel()).queryByRole("button", { name: "Clear the selection" }) === null;

function card(id: string): HTMLElement {
    const el = document.querySelector<HTMLElement>(`[data-item="${id}"]`);
    if (el === null) throw new Error(`no node ${id}`);
    return el;
}

/** Every link's classes, in order: what a selection must leave as it is (#117). */
function linkClasses(): (string | null)[] {
    return [...document.querySelectorAll(".link")].map((l) => l.getAttribute("class"));
}

describe("loading", () => {
    it("loads from the local server, and says when there's no file", async () => {
        expect(((await loadInput(serve(other))) as { state: string }).state).toBe("ready");
        expect(await loadInput(serve("", 404))).toEqual({ state: "missing" });
        expect(await loadInput(async () => new Response(null, { status: 204 }))).toEqual({ state: "home" });
        expect((await loadInput(serve("{"))).state).toBe("refused");
    });

    it("lists a refused input's problems with their paths, and copies them", async () => {
        const bad = JSON.parse(other) as { items: { parent: string | null }[] };
        if (bad.items[1] !== undefined) bad.items[1].parent = "NOPE";
        let copied = "";
        Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: { writeText: async (t: string) => void (copied = t) },
        });
        render(createElement(App, { engine, fetcher: serve(JSON.stringify(bad)) }));
        await screen.findByText(/The input was refused/);
        expect(screen.getByText("$.items[1].parent")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Copy the problems" }));
        await screen.findByText(/Copied/);
        expect(copied).toMatch(/^\$\.items\[1\]\.parent: /);
    });

    it("says when the developer's file isn't there", async () => {
        render(createElement(App, { engine, fetcher: serve("", 404) }));
        expect((await screen.findByText(/names isn't there/)).textContent).toMatch(/ISSUE_GRAPH_INPUT/);
        expect(screen.queryByRole("button")).toBeNull();
    });

    it("warns when the data is more than a day old", async () => {
        const asOf = (JSON.parse(other) as { source: { asOf: string } }).source.asOf;
        render(createElement(App, { engine, fetcher: serve(other), now: () => Date.parse(asOf) + 30 * 3600 * 1000 }));
        const warning = await screen.findByText(/more than a day old/);
        // At the status bar's right end (#103), apart from the source's text, which the ellipsis cuts first.
        expect(warning.closest(".status-bar")).not.toBeNull();
        expect(warning.parentElement?.classList.contains("source")).toBe(true);
        expect(warning.closest(".source-text")).toBeNull();
    });
});

describe("the graph", () => {
    it("opens collapsed to the top level, opens and closes a box, and remembers it per source", async () => {
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        expect(document.querySelector('[data-item="PLAT-2"]')).toBeNull();
        // No minimap (#78); the zoom controls stay.
        expect(document.querySelector(".react-flow__minimap")).toBeNull();
        expect(document.querySelector(".react-flow__controls-zoomin")).not.toBeNull();

        fireEvent.click(screen.getByRole("button", { name: /^Open PLAT-1 / }));
        await waitFor(() => card("PLAT-2"));
        expect(card("PLAT-1").classList.contains("box")).toBe(true);
        expect(document.querySelector('[data-item="PLAT-6"]')).toBeNull();
        expect(localStorage.length).toBe(1);

        // A fresh page on the same source opens the same boxes.
        cleanup();
        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
        await waitFor(() => card("PLAT-2"));

        fireEvent.click(screen.getByRole("button", { name: /^Close PLAT-1 / }));
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-2"]')).toBeNull());
        toggleAll("Expand all");
        await waitFor(() => card("PLAT-9"));
        toggleAll("Collapse all");
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-14"]')).toBeNull());
    });

    it("has no Highlight field, and loads a view saved with one cleanly (#46)", async () => {
        // A view saved while the field was there may carry its value: it's ignored, the rest kept.
        localStorage.setItem(
            viewKey(JSON.parse(other)),
            JSON.stringify({ expanded: ["PLAT-1"], showDone: false, highlight: "critical" }),
        );
        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
        await waitFor(() => card("PLAT-2"));
        const bar = screen.getByRole("toolbar", { name: "The view" });
        expect(within(bar).queryByLabelText(/Highlight/)).toBeNull();
        expect(within(bar).queryByRole("combobox")).toBeNull();
        // Nothing is marked until something is selected, and the panel shows its placeholder (#54, #73).
        expect(document.querySelector(":is(.card, .box):is(.m-selected)")).toBeNull();
        expect(placeholderOnly()).toBe(true);
    });

    it("shows each card's status as its plain name in its own colour, and no leaves' bar (#110)", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        expect(within(card("PLAT-1")).getByText("In Progress").classList.contains("cchip")).toBe(true);
        expect(card("PLAT-1").classList.contains("c-active")).toBe(true);
        expect(within(card("PLAT-12")).getByText("To Do")).toBeTruthy();
        expect(card("PLAT-12").classList.contains("c-open")).toBe(true);
        expect(document.querySelector(".leafbar")).toBeNull();
        expect(within(card("PLAT-1")).queryByRole("img")).toBeNull();
        // No Ready, In flight or holding-up sections in an item's details.
        fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
        const panel = screen.getByRole("complementary");
        expect(within(panel).queryByText("Ready")).toBeNull();
        expect(within(panel).queryByText("In flight")).toBeNull();
    });

    it("shows the placeholder with nothing selected, a card or an arrow's details, and ignores an old fold state (#54)", async () => {
        // The overview's folds (#32) were saved under this key: a page with one loads as any other.
        localStorage.setItem("issue-graph:panel:1", JSON.stringify({ folded: ["cycles", "checks"] }));
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        expect(placeholderOnly()).toBe(true);
        expect(screen.queryByText(/Status counts|Longest chain/)).toBeNull();

        fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
        expect(
            within(screen.getByRole("complementary")).getByText("Billing", { selector: ".title-text" }),
        ).toBeTruthy();
        // One heading over the item's details, "Details", and no tab (#141).
        expect(within(sidePanel()).getByRole("heading", { name: "Details" })).toBeTruthy();
        expect(within(sidePanel()).queryByRole("tab")).toBeNull();
        // × clears the selection, leaving the placeholder (#73; under 900px the panel goes with it).
        fireEvent.click(within(screen.getByRole("complementary")).getByRole("button", { name: "Clear the selection" }));
        expect(placeholderOnly()).toBe(true);

        // An arrow's details show in the panel too.
        const edge = document.querySelector<HTMLElement>('[data-edge="PLAT-1->PLAT-12"] .link-hit');
        expect(edge).not.toBeNull();
        fireEvent.click(edge!);
        await waitFor(() => expect(store.getState().arrow?.id).toBe("PLAT-1->PLAT-12"));
        expect(document.querySelector(".arrow-details li")?.textContent).toBe("PLAT-1 blocks PLAT-12");
        expect(within(sidePanel()).getByRole("heading", { name: "Details" })).toBeTruthy();
        // The old key is left alone: nothing reads it.
        expect(localStorage.getItem("issue-graph:panel:1")).not.toBeNull();
    });

    describe("the dock (#55)", () => {
        it("is always docked: no float button, the placeholder with nothing selected, and an old floating save loads docked", async () => {
            // Saved by #55 while floating: the old `docked` value is ignored.
            localStorage.setItem(DOCK_KEY, JSON.stringify({ docked: false, width: 520, collapsed: false }));
            render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
            await waitFor(() => card("PLAT-12"));
            // Docked at once, with nothing selected: the splitter, and the placeholder saying how to fill it.
            expect(splitter()?.getAttribute("tabindex")).toBe("0");
            expect(sidePanel().classList.contains("dock-panel")).toBe(true);
            expect(document.querySelector(".panel")).toBeNull();
            expect(within(sidePanel()).getByRole("heading", { name: "Details" })).toBeTruthy();
            expect(within(sidePanel()).getByText("Select a card or an arrow to see its details")).toBeTruthy();
            expect(within(sidePanel()).queryByRole("button", { name: "Clear the selection" })).toBeNull();
            expect(screen.queryByRole("button", { name: /float|dock the panel/i })).toBeNull();

            // A selection fills it, the graph's card marked, and Escape empties it again, the panel staying.
            fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
            expect(within(sidePanel()).getByText("Billing", { selector: ".title-text" })).toBeTruthy();
            expect(card("PLAT-12").classList.contains("m-selected")).toBe(true);
            expect(screen.queryByRole("button", { name: /float|dock the panel/i })).toBeNull();
            act(() => {
                fireEvent.keyDown(window, { key: "Escape" });
            });
            expect(within(sidePanel()).getByText("Select a card or an arrow to see its details")).toBeTruthy();

            // An arrow shows docked too.
            fireEvent.click(document.querySelector<HTMLElement>('[data-edge="PLAT-1->PLAT-12"] .link-hit')!);
            await waitFor(() =>
                expect(sidePanel().querySelector(".arrow-details li")?.textContent).toBe("PLAT-1 blocks PLAT-12"),
            );

            // The width is kept; the old value goes with the next save.
            expect(createGraphStore(localStorage).getState().dockWidth).toBe(520);
            act(() => {
                fireEvent.click(within(sidePanel()).getByRole("button", { name: "Collapse the side panel" }));
            });
            expect(savedDock()).toEqual({ width: 520, collapsed: true });
        });

        it("collapses and expands, keeping its width and whether it's collapsed over a reload", async () => {
            localStorage.setItem(DOCK_KEY, JSON.stringify({ width: 520, collapsed: false }));
            const store = createGraphStore(localStorage);
            expect(store.getState().dockWidth).toBe(520);
            render(createElement(App, { engine, store, fetcher: serve(other) }));
            await waitFor(() => card("PLAT-12"));
            const collapse = within(sidePanel()).getByRole("button", { name: "Collapse the side panel" });
            expect(collapse.getAttribute("aria-expanded")).toBe("true");
            fireEvent.click(collapse);
            // Collapsed (#73): the strip is one button reading "Details", and nothing else.
            expect(within(sidePanel()).queryByRole("heading")).toBeNull();
            expect(within(sidePanel()).getAllByRole("button")).toHaveLength(1);
            const strip = within(sidePanel()).getByRole("button", { name: "Expand the details panel" });
            expect(strip.getAttribute("aria-expanded")).toBe("false");
            expect(within(strip).getByText("Details").className).toBe("dock-strip-word");
            expect(strip.querySelector(".dock-strip-dot")).toBeNull();
            expect(savedDock()).toEqual({ width: 520, collapsed: true });

            // A selection opens it (#73, the owner's call), at its remembered width.
            fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
            await waitFor(() =>
                expect(within(sidePanel()).getByText("Billing", { selector: ".title-text" })).toBeTruthy(),
            );
            // jsdom lays nothing out, so the pane's width is checked by hand (page.md); the store's here.
            expect(savedDock()).toEqual({ width: 520, collapsed: false });

            // Collapsed again with the selection kept: the strip marks it with a dot and names it.
            fireEvent.click(within(sidePanel()).getByRole("button", { name: "Collapse the side panel" }));
            const marked = within(sidePanel()).getByRole("button", {
                name: "Expand the details panel: PLAT-12 Billing",
            });
            expect(marked.querySelector(".dock-strip-dot")).not.toBeNull();
            // Clearing the selection leaves it collapsed.
            act(() => {
                fireEvent.keyDown(window, { key: "Escape" });
            });
            expect(within(sidePanel()).getByRole("button", { name: "Expand the details panel" })).toBeTruthy();
            expect(savedDock()).toEqual({ width: 520, collapsed: true });

            // An arrow opens it too, and so does a jump.
            fireEvent.click(document.querySelector<HTMLElement>('[data-edge="PLAT-1->PLAT-12"] .link-hit')!);
            await waitFor(() =>
                expect(sidePanel().querySelector(".arrow-details li")?.textContent).toBe("PLAT-1 blocks PLAT-12"),
            );
            fireEvent.click(within(sidePanel()).getByRole("button", { name: "Collapse the side panel" }));
            act(() => store.getState().jump("PLAT-3"));
            await waitFor(() => expect(within(sidePanel()).getByRole("heading", { name: "Details" })).toBeTruthy());
            expect(savedDock()).toEqual({ width: 520, collapsed: false });
            fireEvent.click(within(sidePanel()).getByRole("button", { name: "Collapse the side panel" }));
            act(() => {
                fireEvent.keyDown(window, { key: "Escape" });
            });

            cleanup();
            render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
            await waitFor(() => card("PLAT-12"));
            // A click anywhere on the strip (here its word) expands it.
            fireEvent.click(within(sidePanel()).getByText("Details"));
            expect(within(sidePanel()).getByRole("heading", { name: "Details" })).toBeTruthy();
            expect(savedDock()).toEqual({ width: 520, collapsed: false });
        });

        it("keeps a dragged width, never one under the least, and falls back on a malformed save", () => {
            const store = createGraphStore(localStorage);
            store.getState().setDockSize(612.4, false);
            expect(savedDock()).toEqual({ width: 612, collapsed: false });
            // Dragged shut: collapsed, with the width it had kept for expanding.
            store.getState().setDockSize(DOCK_COLLAPSED, true);
            expect(savedDock()).toEqual({ width: 612, collapsed: true });
            store.getState().setDockSize(100, false);
            expect(store.getState().dockWidth).toBe(612);
            expect(createGraphStore(localStorage).getState().dockWidth).toBe(612);
            // Dragged to the least: the splitter's rounded share gives a hair under it.
            store.getState().setDockSize(279.996, false);
            expect(savedDock()).toEqual({ width: DOCK_MIN, collapsed: false });

            for (const bad of ["not json", "null", '{"docked":"yes","width":-5,"collapsed":1}', '{"width":"wide"}']) {
                localStorage.setItem(DOCK_KEY, bad);
                const s = createGraphStore(localStorage).getState();
                expect([s.dockWidth, s.dockCollapsed]).toEqual([DOCK_WIDTH, false]);
            }
        });

        it("under 900px shows the panel below the graph, with no splitter, and with nothing selected too (#103)", async () => {
            localStorage.setItem(DOCK_KEY, JSON.stringify({ width: 520, collapsed: false }));
            const was = window.matchMedia;
            window.matchMedia = ((query: string) => ({
                matches: query.includes("max-width: 899.98px"),
                media: query,
                addEventListener() {},
                removeEventListener() {},
                addListener() {},
                removeListener() {},
                onchange: null,
                dispatchEvent: () => false,
            })) as typeof window.matchMedia;
            try {
                render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
                await waitFor(() => card("PLAT-12"));
                expect(splitter()).toBeNull();
                expect(sidePanel().classList.contains("panel")).toBe(true);
                expect(within(sidePanel()).getByRole("heading", { name: "Details" })).toBeTruthy();
                expect(within(sidePanel()).getByText("Select a card or an arrow to see its details")).toBeTruthy();
                fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
                expect(sidePanel().classList.contains("panel")).toBe(true);
                expect(screen.queryByRole("button", { name: /float|dock the panel/i })).toBeNull();
                // The width is kept for a wider window.
                expect(savedDock()).toEqual({ width: 520, collapsed: false });
            } finally {
                window.matchMedia = was;
            }
        });

        it("comes back from under 900px at the store's size, whatever changed meanwhile", async () => {
            localStorage.setItem(DOCK_KEY, JSON.stringify({ width: 520, collapsed: false }));
            const was = window.matchMedia;
            let narrow = false;
            const heard = new Set<() => void>();
            window.matchMedia = ((query: string) => ({
                get matches() {
                    return narrow && query.includes("max-width: 899.98px");
                },
                media: query,
                addEventListener: (_: string, f: () => void) => heard.add(f),
                removeEventListener: (_: string, f: () => void) => heard.delete(f),
                addListener() {},
                removeListener() {},
                onchange: null,
                dispatchEvent: () => false,
            })) as unknown as typeof window.matchMedia;
            const resize = (to: boolean): void =>
                act(() => {
                    narrow = to;
                    for (const f of heard) f();
                });
            try {
                render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
                await waitFor(() => card("PLAT-12"));
                fireEvent.click(within(sidePanel()).getByRole("button", { name: "Collapse the side panel" }));
                expect(paneIs(DOCK_COLLAPSED)).toBe(true);
                resize(true);
                expect(splitter()).toBeNull();
                // A selection opens it (#73) while there's no pane to open.
                fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
                resize(false);
                expect(splitter()).not.toBeNull();
                expect(within(sidePanel()).getByRole("heading", { name: "Details" })).toBeTruthy();
                expect(paneIs(520)).toBe(true);
                // Collapsed again, it's still the strip after another trip.
                fireEvent.click(within(sidePanel()).getByRole("button", { name: "Collapse the side panel" }));
                resize(true);
                resize(false);
                expect(paneIs(DOCK_COLLAPSED)).toBe(true);
            } finally {
                cleanup();
                window.matchMedia = was;
            }
        });
    });

    it("marks only the clicked card, shows the item in the panel, and Escape clears it (#117)", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const before = linkClasses();
        fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
        await waitFor(() => expect(card("PLAT-12").classList.contains("m-selected")).toBe(true));
        // No trace: PLAT-1, which PLAT-12 waits on, is as it was, as is every other card and link.
        expect([...document.querySelectorAll(".m-selected")]).toEqual([card("PLAT-12")]);
        expect(card("PLAT-1").getAttribute("class")).not.toMatch(/\bm-/);
        expect(linkClasses()).toEqual(before);
        const panel = screen.getByRole("complementary");
        expect(within(panel).getByText("Billing", { selector: ".title-text" })).toBeTruthy();
        expect(within(panel).getByText("Blocked by")).toBeTruthy();

        act(() => {
            fireEvent.keyDown(window, { key: "Escape" });
        });
        await waitFor(() => expect(card("PLAT-12").classList.contains("m-selected")).toBe(false));
        // With nothing selected, the placeholder (#54, #73).
        expect(placeholderOnly()).toBe(true);
    });

    it("shows links outside the graph as text, never as cards (#24)", async () => {
        const doc = JSON.parse(other) as { items: { id: string; parent: string | null; external?: unknown }[] };
        // PLAT-12 is at the top level: its parent, if any, is outside the graph.
        doc.items.find((i) => i.id === "PLAT-12")!.external = [
            { rel: "parent", key: "acme/roadmap#4", url: "https://example.com/acme/roadmap/4" },
            { rel: "blockedBy", key: "acme/billing#12" },
        ];
        render(createElement(App, { engine, fetcher: serve(JSON.stringify(doc)) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
        const panel = screen.getByRole("complementary");
        await waitFor(() => within(panel).getByText("Outside this graph"));
        const lines = [...panel.querySelectorAll(".external li")].map((li) => li.textContent);
        expect(lines).toEqual(["Under acme/roadmap#4 ↗", "Blocked by acme/billing#12"]);
        expect(within(panel).getByText(/, outside this graph$/).textContent).toBe(
            "acme/roadmap#4 ↗, outside this graph",
        );
        expect(within(panel).getAllByRole("link", { name: "acme/roadmap#4 ↗" })[0]?.getAttribute("href")).toBe(
            "https://example.com/acme/roadmap/4",
        );
        // No card for either: they aren't items.
        expect(document.querySelector('[data-item="acme/billing#12"]')).toBeNull();
        expect(document.querySelector('[data-item="acme/roadmap#4"]')).toBeNull();
    });

    // #19: React Flow draws a node with `pointer-events: none` when it's neither draggable nor
    // selectable and the flow has no node mouse handler, and its cards' buttons inherit it. jsdom's
    // `fireEvent` ignores pointer-events, so the click tests above passed while the page took none.
    it("lets every card and box take the pointer, without React Flow's own selection", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.click(screen.getByRole("button", { name: /^Open PLAT-1 / }));
        await waitFor(() => card("PLAT-2"));
        const nodes = [...document.querySelectorAll<HTMLElement>(".react-flow__node")];
        expect(nodes.length).toBeGreaterThan(1);
        expect(nodes.some((n) => n.classList.contains("react-flow__node-box"))).toBe(true);
        for (const n of nodes) expect(getComputedStyle(n).pointerEvents).not.toBe("none");

        fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
        await waitFor(() => expect(card("PLAT-12").classList.contains("m-selected")).toBe(true));
        for (const n of document.querySelectorAll(".react-flow__node")) {
            expect(n.classList.contains("selectable")).toBe(false);
            expect(n.classList.contains("selected")).toBe(false);
        }

        // A click on an open box's header keeps the selection; on its empty inside, it clears it,
        // as a click on the pane does.
        fireEvent.click(card("PLAT-1").querySelector(".box-hd")!);
        expect(card("PLAT-12").classList.contains("m-selected")).toBe(true);
        fireEvent.click(card("PLAT-1"));
        await waitFor(() => expect(card("PLAT-12").classList.contains("m-selected")).toBe(false));
    });

    // #26, #95: ▸ and ▾ leave the view still, the toggled item's ▸ or ▾ where it was on screen.
    it("opens and closes a box without moving the view under it, or the toggle under the pointer", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        toggleAll("Expand all");
        await waitFor(() => card("PLAT-9"));
        await settled();
        const before = viewport();
        const at = toggleOnScreen("PLAT-3");
        const top = onScreen("PLAT-3");

        fireEvent.click(screen.getByRole("button", { name: /^Close PLAT-3 / }));
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-10"]')).toBeNull());
        await settled();
        expect(viewport().zoom).toBe(before.zoom);
        // The layout moved it (closed, it's a card, laid out again), the view moved with it.
        expect(viewport()).not.toEqual(before);
        // A card is 6 taller than a box's header, so its top left sits 3 higher, its ▸ where ▾ was.
        expect(onScreen("PLAT-3").y).toBeCloseTo(top.y - 3 * before.zoom, 2);
        expect(toggleOnScreen("PLAT-3").x).toBeCloseTo(at.x, 2);
        expect(toggleOnScreen("PLAT-3").y).toBeCloseTo(at.y, 2);

        fireEvent.click(screen.getByRole("button", { name: /^Open PLAT-3 / }));
        await waitFor(() => card("PLAT-10"));
        await settled();
        expect(viewport().zoom).toBe(before.zoom);
        expect(toggleOnScreen("PLAT-3").x).toBeCloseTo(at.x, 2);
        expect(toggleOnScreen("PLAT-3").y).toBeCloseTo(at.y, 2);
    });

    // #26: a press that moves a pixel or two on its way up was a pan to React Flow (its drag
    // threshold is 1 px), and d3-zoom swallows the click that follows a pan. ▸ and ▾ are `nopan`.
    it("closes a box from its ▾ when the press moves a little before it's let go", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.click(screen.getByRole("button", { name: /^Open PLAT-1 / }));
        await waitFor(() => card("PLAT-2"));
        await settled();
        const before = viewport();
        const close = screen.getByRole("button", { name: /^Close PLAT-1 / });
        expect(close.classList.contains("nopan")).toBe(true);
        wobblyClick(close);
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-2"]')).toBeNull());
        await settled();
        expect(viewport().zoom).toBe(before.zoom);

        // The pane itself still pans on the same gesture, and takes no click.
        const pane = document.querySelector<HTMLElement>(".react-flow__pane")!;
        const was = viewport();
        wobblyClick(pane);
        expect(viewport().x).not.toBe(was.x);
    });

    // #26: a press focuses the button pressed; the pan that brings keyboard focus into view took
    // it for the keyboard's, and an open box wider than the screen never counts as in view, so
    // pressing its ▾ moved the view away between the press and the release, and the click was lost.
    it("doesn't move the view when a press focuses a wide box's ▾", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        toggleAll("Expand all");
        await waitFor(() => card("PLAT-9"));
        await settled();
        const close = screen.getByRole("button", { name: /^Close PLAT-1 / });
        // Zoomed in until PLAT-1's box is wider than the pane (1200 in jsdom), as on a real snapshot.
        act(() => {
            fireEvent.click(document.querySelector(".react-flow__controls-zoomin")!);
            fireEvent.click(document.querySelector(".react-flow__controls-zoomin")!);
            fireEvent.click(document.querySelector(".react-flow__controls-zoomin")!);
        });
        await settled();
        const box = document.querySelector<HTMLElement>('.react-flow__node[data-id="PLAT-1"]')!;
        expect(Number.parseFloat(box.style.width) * viewport().zoom).toBeGreaterThan(1200);
        const before = viewport();
        fireEvent.pointerDown(close);
        act(() => close.focus());
        await settled();
        fireEvent.pointerUp(close);
        expect(viewport()).toEqual(before);
    });

    it("brings a box's ▾, at its header's left end, into view on keyboard focus (#64, #95)", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        toggleAll("Expand all");
        await waitFor(() => card("PLAT-9"));
        await settled();
        act(() => {
            fireEvent.click(document.querySelector(".react-flow__controls-zoomin")!);
            fireEvent.click(document.querySelector(".react-flow__controls-zoomin")!);
            fireEvent.click(document.querySelector(".react-flow__controls-zoomin")!);
            fireEvent.click(document.querySelector(".react-flow__controls-zoomin")!);
            fireEvent.click(document.querySelector(".react-flow__controls-zoomin")!);
        });
        await settled();
        // Zoomed in on the pane's middle, PLAT-1's box starts off the pane's left side.
        expect(onScreen("PLAT-1").x).toBeLessThan(0);
        fireEvent.keyDown(document.body, { key: "Tab" });
        act(() => screen.getByRole("button", { name: /^Close PLAT-1 / }).focus());
        await settled();
        // The header's first 380 is on screen: its left end, where ▾ sits, inside the pane.
        expect(toggleOnScreen("PLAT-1").x).toBeGreaterThan(0);
        expect(onScreen("PLAT-1").x).toBeGreaterThanOrEqual(0);
        expect(onScreen("PLAT-1").x + 380 * viewport().zoom).toBeLessThanOrEqual(1200);
    });

    it("jumps to a search match, opening its ancestors", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const box = screen.getByRole("combobox", { name: /Search/ });
        type(box, "Queue");
        expect(screen.getByRole("option", { name: /PLAT-9/ })).toBeTruthy();
        fireEvent.keyDown(box, { key: "Enter" });
        await waitFor(() => expect(card("PLAT-9").classList.contains("m-selected")).toBe(true));
        expect(card("PLAT-6").classList.contains("box")).toBe(true);
        expect(within(screen.getByRole("complementary")).getByRole("region", { name: "Parent" }).textContent).toMatch(
            /PLAT-6/,
        );
    });
});

/**
 * Runs `test` with the window `width` wide, putting it back after. Every element is 1200 wide in
 * these tests (the setup above, for React Flow), the Filters menu too, so whether a filter opens
 * beside the menu or in its place is the window's width.
 */
async function withWindowWidth(width: number, test: () => Promise<void>): Promise<void> {
    const was = window.innerWidth;
    window.innerWidth = width;
    try {
        await test();
    } finally {
        window.innerWidth = was;
    }
}

/** A Filters menu's box, 320 wide, `left` from the window's left edge. */
function menuAt(left: number): { left: number; right: number } {
    return { left, right: left + 320 };
}

/** Opens the Filters menu, at its rows (stepping back from a filter if one is open). */
function openFilters(): void {
    if (document.querySelector(".fm") === null) fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    const back = screen.queryByRole("button", { name: "Back to the filters" });
    if (back !== null) fireEvent.click(back);
}

/** The menu's rows, in order: the facets (`data-facet`), then the ranges (`data-range`). */
function rows(attr: "data-facet" | "data-range"): HTMLElement[] {
    openFilters();
    return [...document.querySelectorAll<HTMLElement>(`.fm [${attr}]`)];
}

/** The filters' names, in the order the menu shows them. */
function filterNames(): string[] {
    return rows("data-facet").map((r) => r.querySelector(".fm-name")?.textContent ?? "");
}

/** The ranges' names, in order. */
function rangeNames(): string[] {
    return rows("data-range").map((r) => r.querySelector(".fm-name")?.textContent ?? "");
}

/** What a filter's row says it's set to. */
function summary(facet: string): string {
    openFilters();
    const row = filterRow(facet);
    if (row === null) throw new Error(`no filter ${facet}`);
    return row.querySelector(".fm-set")?.textContent ?? "";
}

/** A filter's row in the open menu, by its id (`under` for Under, #130). */
function filterRow(facet: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(
        facet === "under" || facet === "not-under"
            ? `.fm [data-${facet}]`
            : `.fm [data-facet="${facet}"], .fm [data-range="${facet}"]`,
    );
}

/** The bar's filter chips' labels, in order (#132); none at the default. */
function chips(): string[] {
    return [...document.querySelectorAll<HTMLElement>(".filter-chips .fchip")].map(
        (c) => c.querySelector(".MuiChip-label")?.textContent ?? "",
    );
}

/** A filter's chip in the bar, by its filter's id (#132). */
function filterChip(id: string): HTMLElement {
    const c = document.querySelector<HTMLElement>(`.filter-chips [data-chip="${id}"]`);
    if (c === null) throw new Error(`no chip ${id}`);
    return c;
}

/** Closes the Filters menu as a person would, with Escape: from a filter, then from the rows. */
async function closeFilters(): Promise<void> {
    for (let i = 0; i < 2 && document.querySelector(".fm") !== null; i++) {
        const at = document.activeElement ?? document.body;
        fireEvent.keyDown(at, { key: "Escape" });
    }
    await waitFor(() => expect(document.querySelector(".fm")).toBeNull());
}

/** Opens a filter from the menu's rows. */
function openFilter(facet: string): void {
    openFilters();
    const row = filterRow(facet);
    if (row === null) throw new Error(`no filter ${facet}`);
    fireEvent.click(row);
}

/**
 * Types into a combobox as a person would: focused first, since MUI's Autocomplete puts back an
 * unfocused field's text (#394).
 */
function type(box: HTMLElement, text: string): void {
    act(() => box.focus());
    fireEvent.change(box, { target: { value: text } });
}

/** Opens a filter, searches its options and picks the first that matches (Enter in the search). */
function pick(facet: string, text: string): void {
    openFilter(facet);
    const search = screen.getByRole("textbox", { name: /^Search / });
    fireEvent.change(search, { target: { value: text } });
    fireEvent.keyDown(search, { key: "Enter" });
}

/** Whether each Status option is ticked, in order. */
function statusChecks(): (string | null)[] {
    return within(screen.getByRole("menu", { name: "Status" }))
        .getAllByRole("menuitemcheckbox")
        .map((o) => o.getAttribute("aria-checked"));
}

/** Opens Manage fields from the View menu (#92), returning its item, which takes the focus back. */
function openManageFields(): HTMLElement {
    if (document.querySelector(".vm") === null) fireEvent.click(screen.getByRole("button", { name: "View" }));
    const item = within(screen.getByRole("dialog", { name: "View" })).getByRole("menuitem", { name: "Manage fields" });
    // Focused, as a real click or Enter leaves it, so the dialog gives the focus back.
    act(() => item.focus());
    fireEvent.click(item);
    return item;
}

/** Manage fields' switches, in order. */
function fieldSwitches(): HTMLElement[] {
    return within(screen.getByRole("dialog", { name: "Manage fields" })).getAllByRole("switch");
}

/** A field's switch in Manage fields, by the field's name. */
function fieldSwitch(name: string): HTMLElement {
    return within(screen.getByRole("dialog", { name: "Manage fields" })).getByRole("switch", {
        name: new RegExp(`^${name}`),
    });
}

/** A field's row in Manage fields, by its id. */
function fieldRow(id: string): HTMLElement {
    return document.querySelector<HTMLElement>(`.mf [data-field="${id}"]`)!;
}

/** A part of the docked Details panel, by its heading, or null. */
function part(name: string): HTMLElement | null {
    return within(screen.getByRole("complementary")).queryByRole("region", { name });
}

describe("the filters", () => {
    it("sit behind one Filters button, not in a row under the bar", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        // Status's default is set, but it's the default: no badge, and no chip (#115, #132).
        const button = screen.getByRole("button", { name: "Filters" });
        expect(chips()).toEqual([]);
        expect(button.getAttribute("aria-expanded")).toBe("false");
        expect(document.querySelector("[data-facet], [data-range]")).toBeNull();
        expect(within(document.querySelector<HTMLElement>(".filters")!).queryAllByRole("combobox")).toHaveLength(0);
        expect(within(document.querySelector<HTMLElement>(".filters")!).getAllByRole("button")).toEqual([button]);
        fireEvent.click(button);
        expect(screen.getByRole("dialog", { name: "Filters" })).toBeTruthy();
        // A row per filter: no Closed items switch (#77); Under first again (#130), set to Any, then Not under (#171).
        const menu = screen.getByRole("menu", { name: "Filters" });
        expect(within(menu).getAllByRole("menuitem")).toHaveLength(8);
        expect(within(menu).queryByRole("menuitemcheckbox")).toBeNull();
        expect(menu.textContent).not.toMatch(/Closed items/);
        expect(within(menu).getAllByRole("menuitem")[0]).toBe(filterRow("under"));
        expect(summary("under")).toBe("Any");
        expect(summary("status")).toBe("To Do, In Progress");
        expect(summary("type")).toBe("Any");
        expect(document.activeElement).toBe(filterRow("under"));
    });

    it("search a filter's options, pick several with the list kept open, and step back with Escape", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
        await waitFor(() => expect(card("PLAT-12").classList.contains("m-selected")).toBe(true));
        openFilter("status");
        const list = screen.getByRole("menu", { name: "Status" });
        // Open ones first, every status offered, closed ones too, and no headings.
        expect(
            within(list)
                .getAllByRole("menuitemcheckbox")
                .map((o) => o.querySelector(".nm")?.textContent),
        ).toEqual(["To Do", "In Progress", "Done", "Won't Do"]);
        expect(list.querySelector(".fm-grp")).toBeNull();
        // Each after its swatch, in its chip's colour: blue, green, purple, purple.
        expect([...list.querySelectorAll<HTMLElement>(".swatch")].map((s) => s.style.background)).toEqual([
            "rgb(31, 111, 235)",
            "rgb(35, 134, 54)",
            "rgb(137, 87, 229)",
            "rgb(137, 87, 229)",
        ]);
        const search = screen.getByRole("textbox", { name: "Search Status" });
        fireEvent.change(search, { target: { value: "do" } });
        expect(within(list).getAllByRole("menuitemcheckbox")).toHaveLength(3);
        fireEvent.change(search, { target: { value: "zzz" } });
        expect(screen.getByText("No matches")).toBeTruthy();
        fireEvent.change(search, { target: { value: "" } });
        // The default: the open and active statuses ticked, the closed ones not (#77).
        expect(statusChecks()).toEqual(["true", "true", "false", "false"]);
        fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /In Progress/ }));
        fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Won't Do/ }));
        expect(statusChecks()).toEqual(["true", "false", "false", "true"]);
        await waitFor(() => expect(screen.getByText(/of 14 match/)).toBeTruthy());

        // Escape steps back to the rows, then out of the menu, and never clears the selection.
        fireEvent.keyDown(screen.getByRole("textbox", { name: "Search Status" }), { key: "Escape" });
        expect(screen.queryByRole("textbox", { name: "Search Status" })).toBeNull();
        expect(summary("status")).toBe("To Do, Won't Do");
        await closeFilters();
        expect(screen.getByRole("button", { name: "Filters" }).getAttribute("aria-expanded")).toBe("false");
        expect(card("PLAT-12").classList.contains("m-selected")).toBe(true);
        expect(summary("status")).toBe("To Do, Won't Do");
    });

    it("open a filter in a submenu beside the menu, the rows kept open (#30)", () =>
        withWindowWidth(2000, async () => {
            render(createElement(App, { engine, fetcher: serve(other) }));
            await waitFor(() => card("PLAT-12"));
            openFilter("status");
            const rowsMenu = screen.getByRole("menu", { name: "Filters" });
            const status = rowsMenu.querySelector<HTMLElement>('[data-facet="status"]')!;
            // The rows stay; the options are in a submenu of their own, its row marked open.
            const sub = screen.getByRole("group", { name: "Status" });
            expect(sub.classList.contains("fm-sub")).toBe(true);
            expect(sub.getAttribute("data-side")).toBe("right");
            expect(rowsMenu.contains(sub)).toBe(false);
            expect(within(sub).getByRole("menu", { name: "Status" })).toBeTruthy();
            expect(status.getAttribute("aria-expanded")).toBe("true");
            expect(within(sub).queryByRole("button", { name: "Back to the filters" })).toBeNull();
            expect(document.activeElement).toBe(within(sub).getByRole("textbox", { name: "Search Status" }));

            // → on its row, the submenu already open, goes back into it.
            act(() => status.focus());
            fireEvent.keyDown(status, { key: "ArrowRight" });
            expect(document.activeElement).toBe(within(sub).getByRole("textbox", { name: "Search Status" }));

            // A pick keeps it open; another row swaps it; one submenu at a time.
            fireEvent.click(within(sub).getByRole("menuitemcheckbox", { name: /To Do/ }));
            expect(screen.getByRole("group", { name: "Status" })).toBeTruthy();
            fireEvent.click(rowsMenu.querySelector<HTMLElement>('[data-facet="type"]')!);
            expect(screen.queryByRole("group", { name: "Status" })).toBeNull();
            expect(screen.getByRole("group", { name: "Type" })).toBeTruthy();
            expect(document.querySelectorAll(".fm-sub")).toHaveLength(1);
            expect(status.getAttribute("aria-expanded")).toBe("false");

            // ← from an option, or from the search's start, goes back to the row; → opens it again.
            const typeRow = rowsMenu.querySelector<HTMLElement>('[data-facet="type"]')!;
            const option = within(screen.getByRole("group", { name: "Type" })).getAllByRole("menuitemcheckbox")[0]!;
            act(() => option.focus());
            fireEvent.keyDown(option, { key: "ArrowLeft" });
            expect(screen.queryByRole("group", { name: "Type" })).toBeNull();
            expect(document.activeElement).toBe(typeRow);
            fireEvent.keyDown(typeRow, { key: "ArrowRight" });
            const search = screen.getByRole<HTMLInputElement>("textbox", { name: "Search Type" });
            expect(document.activeElement).toBe(search);
            fireEvent.change(search, { target: { value: "ta" } });
            search.setSelectionRange(2, 2);
            fireEvent.keyDown(search, { key: "ArrowLeft" });
            expect(screen.getByRole("group", { name: "Type" })).toBeTruthy();
            search.setSelectionRange(0, 0);
            fireEvent.keyDown(search, { key: "ArrowLeft" });
            expect(screen.queryByRole("group", { name: "Type" })).toBeNull();
            expect(document.activeElement).toBe(typeRow);

            // Enter opens it too; Escape closes the submenu, then the menu.
            fireEvent.keyDown(typeRow, { key: "Enter" });
            expect(screen.getByRole("group", { name: "Type" })).toBeTruthy();
            fireEvent.keyDown(document.activeElement!, { key: "Escape" });
            expect(screen.queryByRole("group", { name: "Type" })).toBeNull();
            expect(screen.getByRole("menu", { name: "Filters" })).toBeTruthy();
            expect(document.activeElement).toBe(typeRow);
            fireEvent.keyDown(typeRow, { key: "Escape" });
            await waitFor(() => expect(document.querySelector(".fm")).toBeNull());
            expect(screen.getByRole("button", { name: "Filters" })).toBeTruthy();
        }));

    it("open a filter in the menu's place where the window has no room beside it (#30)", async () => {
        await withWindowWidth(500, async () => {
            render(createElement(App, { engine, fetcher: serve(other) }));
            await waitFor(() => card("PLAT-12"));
            openFilter("status");
            expect(document.querySelector(".fm-sub")).toBeNull();
            expect(screen.queryByRole("menu", { name: "Filters" })).toBeNull();
            expect(screen.getByRole("menu", { name: "Status" })).toBeTruthy();
            fireEvent.click(screen.getByRole("button", { name: "Back to the filters" }));
            expect(screen.getByRole("menu", { name: "Filters" })).toBeTruthy();
        });
        // Beside the menu on the right if the submenu fits there, else on the left, else in its place.
        expect(sideFor(menuAt(100), 1400)).toBe("right");
        expect(sideFor(menuAt(1000), 1400)).toBe("left");
        expect(sideFor(menuAt(250), 820)).toBe("place");
        expect(sideFor(menuAt(0), 599)).toBe("place");
        expect(sideFor({ left: Number.NaN, right: Number.NaN }, 1024)).toBe("right");
    });

    it("are built from each input's metadata", async () => {
        render(createElement(App, { engine, fetcher: serve(sample) }));
        await waitFor(() => screen.getByRole("button", { name: /^Filters/ }));
        expect(filterNames()).toEqual([
            "Type",
            "Status",
            "Component",
            "Priority",
            "Workstream",
            "Milestone",
            "Labels",
            "Assignees",
            "Author",
        ]);
        cleanup();

        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        expect(filterNames()).toEqual(["Type", "Status", "Milestone", "Labels", "Assignees", "Author"]);
        cleanup();

        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        expect(filterNames()).toEqual([
            "Type",
            "Status",
            "Team",
            "Platforms",
            "Milestone",
            "Labels",
            "Assignees",
            "Author",
        ]);
        expect(rangeNames()).toEqual(["Story points"]);
        cleanup();

        render(createElement(App, { engine, fetcher: serve(sample) }));
        await waitFor(() => expect(rangeNames().length).toBeGreaterThan(0));
        expect(rangeNames()).toEqual(["Start date", "Target date", "Estimate"]);
        openFilter("field:target-date");
        expect(screen.getByLabelText("Target date from").getAttribute("type")).toBe("date");
    });

    it("find the items without a value with No …", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        pick("milestone", "No Milestone");
        await waitFor(() => expect(screen.getByText("10 of 14 match")).toBeTruthy());
        expect(summary("milestone")).toBe("No Milestone");
    });

    it("hide closed items by Status's default, shown by ticking a closed status (#77)", async () => {
        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        expect(screen.queryByRole("checkbox", { name: "Done" })).toBeNull();
        toggleAll("Expand all");
        await waitFor(() => card("PLAT-4"));
        expect(document.querySelector('[data-item="PLAT-5"]')).toBeNull();
        expect(screen.getByText("11 of 14 match")).toBeTruthy();

        // At the default, Clear filters has nothing to do; ticking Done shows closed items.
        openFilters();
        expect(screen.getByRole("button", { name: "Clear filters" }).hasAttribute("disabled")).toBe(true);
        pick("status", "Done");
        await waitFor(() => card("PLAT-5"));
        expect(summary("status")).toBe("3 selected");
        // Away from the default: Status's chip after Filters says so (#132).
        expect(chips()).toEqual(["Status: 3 selected"]);
        // Clear filters goes back to the default, not to everything shown.
        fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-5"]')).toBeNull());
        expect(summary("status")).toBe("To Do, In Progress");
        // Every status unticked is Any: closed items shown, nothing set, and kept so over a reload.
        openFilter("status");
        fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /To Do/ }));
        fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /In Progress/ }));
        await waitFor(() => card("PLAT-5"));
        // Any is away from the default too: its chip would go back from it.
        expect(chips()).toEqual(["Status: Any"]);
        await closeFilters();
        cleanup();

        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        expect(summary("status")).toBe("Any");
        await closeFilters();
        // Reset view goes back to the default too.
        await viewItem("Reset view");
        expect(screen.getByRole("button", { name: "Filters" })).toBeTruthy();
        expect(summary("status")).toBe("To Do, In Progress");
    });

    it("load a view saved before #77 with Closed items and Under, Under kept as its item has children (#130)", async () => {
        localStorage.setItem(
            "issue-graph:view:1:synthetic:PLAT",
            JSON.stringify({ expanded: ["PLAT-1"], showDone: true }),
        );
        localStorage.setItem(
            "issue-graph:filters:1:synthetic:PLAT",
            JSON.stringify({ under: "PLAT-2", picks: { labels: ["backend"] }, ranges: {} }),
        );
        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
        await waitFor(() => card("PLAT-2"));
        // Under is back (#130): a view saved before #77 loads it, its item still there with children,
        // and Status is the default's: Under and Labels to clear.
        expect(chips()).toEqual(["Under: PLAT-2", "Labels: backend"]);
        expect(summary("under")).toMatch(/^PLAT-2 /);
        expect(summary("status")).toBe("To Do, In Progress");
        expect(summary("labels")).toBe("backend");
        expect(screen.queryByText(/saved filter pick/)).toBeNull();
        expect(document.querySelector('[data-item="PLAT-5"]')).toBeNull();
    });

    it("turn a field off in the Filters menu and Details at once from the View menu's Manage fields (#92)", async () => {
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        act(() => store.getState().jump("PLAT-4"));
        await waitFor(() => expect(part("Milestone")?.textContent).toMatch(/Q1/));
        expect(part("Labels")?.textContent).toMatch(/backend/);
        const manage = openManageFields();
        const dialog = screen.getByRole("dialog", { name: "Manage fields" });
        // The optional fields only, in the details' order: the input's fields (a text one too), then the rest.
        expect(fieldSwitches().map((b) => b.closest("[data-field]")?.getAttribute("data-field"))).toEqual([
            "field:cf-team",
            "field:cf-plat",
            "field:cf-points",
            "field:cf-notes",
            "milestone",
            "labels",
            "assignees",
            "author",
        ]);
        for (const core of ["Title", "Body", "Status", "Type", "Parent", "Blocked by", "Blocks", "Children"])
            expect(within(dialog).queryByRole("switch", { name: new RegExp(`^${core}`) })).toBeNull();
        expect(fieldSwitches().every((b) => (b as HTMLInputElement).checked)).toBe(true);

        // Off: gone from the Filters menu and from Details; the core stays in both.
        fireEvent.click(fieldSwitch("Milestone"));
        fireEvent.click(fieldSwitch("Story points"));
        fireEvent.click(fieldSwitch("Notes"));
        expect((fieldSwitch("Milestone") as HTMLInputElement).checked).toBe(false);
        // Escape closes the dialog only, the focus back on its item in the View menu.
        fireEvent.keyDown(dialog, { key: "Escape" });
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "Manage fields" })).toBeNull());
        expect(document.activeElement).toBe(manage);
        await closeView();
        expect(part("Milestone")).toBeNull();
        expect(part("Story points")).toBeNull();
        expect(part("Notes")).toBeNull();
        for (const core of ["Title", "Status", "Type", "Parent", "Blocked by", "Blocks", "Children", "Body"])
            expect(part(core)).not.toBeNull();
        expect(part("Team")).not.toBeNull();
        expect(part("Labels")).not.toBeNull();
        expect(filterNames()).toEqual(["Type", "Status", "Team", "Platforms", "Labels", "Assignees", "Author"]);
        expect(rangeNames()).toEqual([]);
        await closeFilters();
        cleanup();

        // Remembered per source, over a reload.
        const again = createGraphStore(localStorage);
        render(createElement(App, { engine, store: again, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        expect(filterNames()).toEqual(["Type", "Status", "Team", "Platforms", "Labels", "Assignees", "Author"]);
        await closeFilters();
        act(() => again.getState().jump("PLAT-4"));
        await waitFor(() => expect(part("Labels")).not.toBeNull());
        expect(part("Milestone")).toBeNull();

        // On again: back in both.
        openManageFields();
        fireEvent.click(fieldSwitch("Milestone"));
        fireEvent.click(screen.getByRole("button", { name: "Done" }));
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "Manage fields" })).toBeNull());
        await closeView();
        expect(part("Milestone")?.textContent).toMatch(/Q1/);
        expect(filterNames()).toEqual([
            "Type",
            "Status",
            "Team",
            "Platforms",
            "Milestone",
            "Labels",
            "Assignees",
            "Author",
        ]);
        expect(summary("milestone")).toBe("Any");
    });

    it("clear a field's filter as it's turned off, saying so first (#92)", async () => {
        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        pick("labels", "backend");
        await waitFor(() => expect(chips()).toEqual(["Labels: backend"]));
        await closeFilters();
        openManageFields();
        expect(fieldRow("labels").textContent).toMatch(/Filtered: turning it off clears its filter/);
        expect(fieldRow("milestone").textContent).not.toMatch(/Filtered/);
        fireEvent.click(fieldSwitch("Labels"));
        // Nothing filters the graph from a field that's off: its filter went with it, back to the default.
        expect(chips()).toEqual([]);
        expect(fieldRow("labels").textContent).not.toMatch(/Filtered/);
        fireEvent.click(fieldSwitch("Labels"));
        fireEvent.click(screen.getByRole("button", { name: "Done" }));
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "Manage fields" })).toBeNull());
        await closeView();
        expect(summary("labels")).toBe("Any");
    });

    it("read what Manage filters saved, Type back in the menu (#92)", async () => {
        // #77's save: Type could be taken out of the menu then; it's core now, and always listed.
        localStorage.setItem(
            "issue-graph:filter-menu:1:synthetic:PLAT",
            JSON.stringify({ hidden: ["type", "status", "labels", "author", "gone"] }),
        );
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        expect([...store.getState().hiddenFields].toSorted()).toEqual(["author", "labels"]);
        expect(filterNames()).toEqual(["Type", "Status", "Milestone", "Assignees"]);
        await closeFilters();
        // A core field can't be turned off.
        act(() => store.getState().setFieldShown("type", false));
        act(() => store.getState().setFieldShown("status", false));
        expect([...store.getState().hiddenFields].toSorted()).toEqual(["author", "labels"]);
    });

    it("hold the menu to the window's height under its button, the foot kept in view (#77)", async () => {
        expect(menuLimit(140, 900)).toBe(640);
        expect(menuLimit(140, 500)).toBe(338);
        expect(menuLimit(140, 250)).toBe(180);
        const style = document.createElement("style");
        style.textContent = readFileSync(resolve("src/page/style.css"), "utf8");
        document.head.append(style);
        onTestFinished(() => style.remove());
        render(createElement(App, { engine, fetcher: serve(sample) }));
        await waitFor(() => screen.getByRole("button", { name: /^Filters/ }));
        openFilters();
        const paper = document.querySelector<HTMLElement>(".fm")!;
        // jsdom's button sits at 0, its window 768 tall.
        await waitFor(() => expect(paper.style.maxHeight).toBe(`${menuLimit(0, window.innerHeight)}px`));
        expect(paper.classList.contains("fm-limit")).toBe(true);
        // The rows scroll; the foot, after them, doesn't.
        expect(getComputedStyle(paper).overflow).toBe("hidden");
        expect(getComputedStyle(paper.querySelector(".fm-rows")!).overflowY).toBe("auto");
        expect(getComputedStyle(paper.querySelector(".fm-rows")!).minHeight).toBe("0px");
        expect(getComputedStyle(paper.querySelector(".fm-foot")!).flex).toMatch(/^0 0 auto|^none/);
        expect(
            within(paper.querySelector<HTMLElement>(".fm-foot")!)
                .getAllByRole("button")
                .map((b) => b.textContent),
        ).toEqual(["Clear filters"]);
        expect(within(paper).queryByRole("button", { name: /Manage/ })).toBeNull();
    });

    it("keep a range, either end open, cleared by its ×, and saved across a reload", async () => {
        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        openFilter("field:cf-points");
        fireEvent.change(screen.getByLabelText("Story points from"), { target: { value: "2" } });
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull());
        expect(screen.getByText("1 of 14 match")).toBeTruthy();
        expect(summary("field:cf-points")).toBe("From 2");
        cleanup();

        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-1"));
        openFilter("field:cf-points");
        expect((screen.getByLabelText("Story points from") as HTMLInputElement).value).toBe("2");
        expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Clear Story points range" }));
        await waitFor(() => card("PLAT-12"));
        expect((screen.getByLabelText("Story points from") as HTMLInputElement).value).toBe("");
    });

    it("hide what they don't keep, with no count on a closed box (#110), and say how many are set (#115)", async () => {
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        pick("assignees", "Grace");
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull());
        expect(within(card("PLAT-1")).queryByText(/match|inside/)).toBeNull();
        expect(card("PLAT-1").querySelector(".count")).toBeNull();
        expect(card("PLAT-1").classList.contains("ctx")).toBe(true);
        expect(screen.getByText("1 of 14 match")).toBeTruthy();

        expect(summary("status")).toBe("To Do, In Progress");
        expect(summary("assignees")).toBe("Grace");
        expect(chips()).toEqual(["Assignees: Grace"]);
        pick("status", "Done");
        expect(summary("status")).toBe("3 selected");
        // One chip per filter set, in the menu's order (#132).
        expect(chips()).toEqual(["Status: 3 selected", "Assignees: Grace"]);

        openFilters();
        fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
        await waitFor(() => card("PLAT-12"));
        expect(summary("status")).toBe("To Do, In Progress");
        expect(summary("assignees")).toBe("Any");
        expect(chips()).toEqual([]);
    });

    it("are saved per source, survive a reload and a renamed field, and drop what's gone with a note", async () => {
        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        pick("field:cf-team", "Growth");
        pick("field:cf-plat", "iOS");
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull());
        cleanup();

        // The next snapshot renamed Team and lost Platforms.
        const next = otherWithFields(JSON.parse(other)) as {
            meta: { fields: { id: string; name: string }[] };
            items: { fields?: Record<string, unknown> }[];
        };
        next.meta.fields = next.meta.fields.filter((f) => f.id !== "cf-plat");
        const team = next.meta.fields.find((f) => f.id === "cf-team");
        if (team !== undefined) team.name = "Squad";
        for (const item of next.items) delete item.fields?.["cf-plat"];
        render(
            createElement(App, {
                engine,
                store: createGraphStore(localStorage),
                fetcher: serve(JSON.stringify(next)),
            }),
        );
        await waitFor(() => card("PLAT-12")); // Growth alone keeps PLAT-13, under PLAT-12
        expect(filterNames()).toContain("Squad");
        expect(summary("field:cf-team")).toBe("Growth");
        expect(screen.getByText(/1 saved filter pick no longer exists/)).toBeTruthy();

        // Said once: the next load of the same snapshot has nothing to drop.
        cleanup();
        render(
            createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(JSON.stringify(next)) }),
        );
        await waitFor(() => card("PLAT-12"));
        expect(screen.queryByText(/saved filter pick/)).toBeNull();
    });

    it("clear themselves, with a note, to show an item they hide that's jumped to", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        pick("assignees", "Grace");
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull());
        await closeFilters();
        const box = screen.getByRole("combobox", { name: /Search/ });
        type(box, "PLAT-13");
        fireEvent.keyDown(box, { key: "Enter" });
        await waitFor(() => expect(card("PLAT-13").classList.contains("m-selected")).toBe(true));
        expect(screen.getByText(/Filters cleared to show PLAT-13/)).toBeTruthy();
        // Status is kept: it's not what hid PLAT-13.
        expect(summary("status")).toBe("To Do, In Progress");
        expect(summary("assignees")).toBe("Any");
    });

    it("add a closed item's status to Status when it's jumped to (#77)", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const box = screen.getByRole("combobox", { name: /Search/ });
        type(box, "PLAT-5");
        fireEvent.keyDown(box, { key: "Enter" });
        await waitFor(() => expect(card("PLAT-5").classList.contains("m-selected")).toBe(true));
        expect(summary("status")).toBe("3 selected");
        openFilter("status");
        expect(screen.getByRole("menuitemcheckbox", { name: /^Done/ }).getAttribute("aria-checked")).toBe("true");
        expect(screen.queryByText(/Filters cleared/)).toBeNull();
    });
});

/** Card chip's submenu: opened from the View menu's Card chip row (#62, #110). */
function openCardChip(): HTMLElement {
    if (document.querySelector(".cbm") === null) {
        if (document.querySelector(".vm") === null) fireEvent.click(screen.getByRole("button", { name: "View" }));
        fireEvent.click(screen.getByRole("menuitem", { name: /^Card chip/ }));
    }
    // Beside the menu (a group named Card chip) or, where the window has no room (jsdom's, since every
    // element is 1200 wide there), in its place.
    return document.querySelector<HTMLElement>(".cbm")!;
}

/** Closes the View menu, its submenu first: Escape steps back once each. */
async function closeView() {
    for (const sel of [".cbm", ".vm"]) {
        const at = document.querySelector<HTMLElement>(sel);
        if (at === null) continue;
        act(() => {
            fireEvent.keyDown(at, { key: "Escape" });
        });
        await waitFor(() => expect(document.querySelector(sel)).toBeNull());
    }
}

/** Card chip's choices, by name, opening its submenu. */
const cardChipChoices = (): (string | null)[] =>
    within(openCardChip())
        .getAllByRole("menuitemradio")
        .map((r) => r.querySelector(".nm")!.textContent);

/** A card's or box's chips (#110), each its text and its colour, "+n" with none. */
function cardChips(id: string): [string, string][] {
    const own = card(id).querySelector(":scope .hd, :scope > .box-hd .hd")!;
    return [...own.querySelectorAll<HTMLElement>(".cchip")].map((c) => [
        c.textContent ?? "",
        c.style.getPropertyValue("--cc"),
    ]);
}

/** The names of a card's chips (#110). */
const chipNames = (id: string): string[] => cardChips(id).map(([name]) => name);

/** The classes of a header's two lines, in order: the title, then what the second line holds. */
function headerLines(main: Element): string[][] {
    return [...main.children].map((line) =>
        line.classList.contains("hd") ? [...line.children].map((c) => c.classList[0] ?? "") : [line.className],
    );
}

describe("cards and boxes (#64)", () => {
    const style = document.createElement("style");
    beforeAll(() => {
        style.textContent = readFileSync(resolve("src/page/style.css"), "utf8");
        document.head.append(style);
    });
    afterAll(() => style.remove());

    it("puts ▸ or ▾ first, at the left, with its child count, then the title on the first line, the key and the chip on the second (#95, #110)", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const main = card("PLAT-1").querySelector(".card-main")!;
        expect(headerLines(main)).toEqual([["ti"], ["key", "cchips"]]);
        expect(main.querySelector(".ti")!.textContent).toBe("Self-service onboarding");
        expect(main.getAttribute("aria-describedby")).toBeNull();
        expect(main.getAttribute("aria-label")).toBe("PLAT-1 Self-service onboarding, In Progress");
        // The toggle is the card's first button, before its main button, 11 in from the left (10
        // inside the 1 px border) as on a header, and the title starts 14 after it, clear of the
        // badge. It shows a down chevron (#116) and carries the child count as a badge on its top
        // right corner, which its name already says.
        const buttons = [...card("PLAT-1").querySelectorAll("button")];
        expect(buttons[0]!.getAttribute("aria-label")).toBe("Open PLAT-1 (3 inside)");
        expect(buttons[0]!.querySelector(".kids")?.textContent).toBe("3");
        expect(buttons[0]!.querySelector(".kids")?.getAttribute("aria-hidden")).toBe("true");
        expect(buttons[0]!.querySelector("svg.glyph path")?.getAttribute("d")).toBe(CHEVRON_DOWN);
        expect(buttons[0]!.textContent).toBe("3");
        expect(getComputedStyle(buttons[0]!.querySelector(".kids")!).top).toBe("0px");
        expect(getComputedStyle(buttons[0]!.querySelector(".kids")!).right).toBe("0px");
        expect(buttons[0]!.nextElementSibling!.contains(main)).toBe(true);
        expect(getComputedStyle(buttons[0]!).marginLeft).toBe("10px");
        expect(getComputedStyle(main).paddingLeft).toBe("14px");

        fireEvent.click(screen.getByRole("button", { name: /^Open PLAT-1 / }));
        await waitFor(() => expect(card("PLAT-1").classList.contains("box")).toBe(true));
        // A leaf has a title and a second line, and no toggle.
        expect(headerLines(card("PLAT-14").querySelector(".card-main")!)).toEqual([["ti"], ["key", "cchips"]]);
        expect(card("PLAT-14").querySelector(".toggle")).toBeNull();
        expect(getComputedStyle(card("PLAT-14").querySelector(".card-main")!).paddingLeft).not.toBe("14px");
        const header = card("PLAT-1").querySelector(".box-hd")!;
        expect(headerLines(header.querySelector(".box-main")!)).toEqual([["ti"], ["key", "cchips"]]);
        expect(header.firstElementChild!.getAttribute("aria-label")).toBe("Close PLAT-1 (3 inside)");
        expect(header.firstElementChild!.querySelector(".kids")?.textContent).toBe("3");
        expect(header.firstElementChild!.querySelector("svg.glyph path")?.getAttribute("d")).toBe(CHEVRON_UP);
        expect(getComputedStyle(header).gap).toBe("14px");
        expect(header.firstElementChild!.nextElementSibling!.querySelector(".box-main")).not.toBeNull();
    });

    it("shows a cut title in full in a hover card, and an uncut one not at all", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const cut = card("PLAT-12").querySelector<HTMLElement>(".ti")!;
        Object.defineProperty(cut, "scrollWidth", { configurable: true, value: 400 });
        Object.defineProperty(cut, "clientWidth", { configurable: true, value: 200 });
        fireEvent.pointerOver(card("PLAT-12").querySelector(".card-main")!);
        const tip = await screen.findByRole("tooltip", {}, { timeout: 2000 });
        expect(tip.textContent).toBe("PLAT-12 Billing");
        // A press (a pan starting) puts it away.
        fireEvent.pointerDown(document.body);
        await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

        // A press before the delay is up (a click, or a pan starting) cancels it.
        fireEvent.pointerOut(card("PLAT-12").querySelector(".card-main")!);
        fireEvent.pointerOver(card("PLAT-12").querySelector(".card-main")!);
        fireEvent.pointerDown(card("PLAT-12").querySelector(".card-main")!);
        await act(() => new Promise((r) => setTimeout(r, 900)));
        expect(screen.queryByRole("tooltip")).toBeNull();

        // jsdom lays nothing out, so an unstubbed title is as wide as its box: not cut.
        fireEvent.pointerOver(card("PLAT-1").querySelector(".card-main")!);
        await act(() => new Promise((r) => setTimeout(r, 900)));
        expect(screen.queryByRole("tooltip")).toBeNull();
    });

    it("draws a selected card and box with one border and no ring", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
        await waitFor(() => expect(card("PLAT-12").classList.contains("m-selected")).toBe(true));
        const cardCss = getComputedStyle(card("PLAT-12"));
        expect(cardCss.boxShadow).not.toMatch(/\dpx/);
        expect(cardCss.outlineStyle === "" || cardCss.outlineStyle === "none").toBe(true);
        expect(cardCss.getPropertyValue("--bw").trim()).toBe("3px");
        // What it waits on keeps its own border (#117).
        expect(getComputedStyle(card("PLAT-1")).getPropertyValue("--bw").trim()).not.toBe("3px");

        fireEvent.click(screen.getByRole("button", { name: /^Open PLAT-1 / }));
        await waitFor(() => expect(card("PLAT-1").classList.contains("box")).toBe(true));
        fireEvent.click(within(card("PLAT-1")).getByRole("button", { name: /^PLAT-1 Self-service/ }));
        await waitFor(() => expect(card("PLAT-1").classList.contains("m-selected")).toBe(true));
        const css = getComputedStyle(card("PLAT-1"));
        expect(css.boxShadow).not.toMatch(/\dpx/);
        expect(css.outlineStyle === "" || css.outlineStyle === "none").toBe(true);
        expect(css.getPropertyValue("--bw").trim()).toBe("3px");
    });

    it("fades a closed parent's header when it's open, as its card is, and not what's inside", async () => {
        const input = JSON.parse(other) as Input;
        const done = input.meta.statuses.find((s) => s.name === "Done")!.id;
        const closed = { ...input, items: input.items.map((i) => (i.id === "PLAT-1" ? { ...i, status: done } : i)) };
        render(createElement(App, { engine, fetcher: serve(JSON.stringify(closed)) }));
        await waitFor(() => card("PLAT-12"));
        // Done picked too, so the filters keep PLAT-1 itself, not only as its children's context.
        pick("status", "Done");
        await waitFor(() => expect(card("PLAT-1").classList.contains("ctx")).toBe(false));
        expect(getComputedStyle(card("PLAT-1")).opacity).toBe("0.6");
        fireEvent.click(document.querySelector('[data-item="PLAT-1"] .toggle')!);
        await waitFor(() => expect(card("PLAT-1").classList.contains("box")).toBe(true));
        expect(card("PLAT-1").classList.contains("ctx")).toBe(false);
        expect(getComputedStyle(card("PLAT-1").querySelector(":scope > .box-hd")!).opacity).toBe("0.6");
        expect(getComputedStyle(card("PLAT-1")).opacity).not.toBe("0.6");
        const inside = input.items.find((i) => i.parent === "PLAT-1" && i.status !== done)!;
        expect(getComputedStyle(card(inside.id)).opacity).not.toBe("0.6");
    });

    it("draws the clicked box's one border in the ink with Card chip on Type too", async () => {
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.click(within(openCardChip()).getByRole("menuitemradio", { name: "Type" }));
        await closeView();
        fireEvent.click(screen.getByRole("button", { name: /^Open PLAT-1 / }));
        await waitFor(() => expect(card("PLAT-1").classList.contains("box")).toBe(true));
        fireEvent.click(within(card("PLAT-1")).getByRole("button", { name: /^PLAT-1 Self-service/ }));
        await waitFor(() => expect(card("PLAT-1").classList.contains("m-selected")).toBe(true));
        const ink = document.createElement("span");
        ink.style.color = "var(--ink)";
        card("PLAT-1").append(ink);
        expect(getComputedStyle(card("PLAT-1")).borderTopColor).toBe(getComputedStyle(ink).color);
        ink.remove();
    });
});

describe("the bar and the header (#62)", () => {
    it("holds View, then Filters, and no command that edits (#141); no header row (#103)", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const bar = screen.getByRole("toolbar", { name: "The view" });
        const groups = [...bar.querySelectorAll("[role='group']")].map((g) => g.getAttribute("aria-label"));
        expect(groups).toEqual(["View", "The filters"]);
        for (const name of ["Undo", "Redo", "Open file…", "Paste…"])
            expect(screen.queryByRole("button", { name })).toBeNull();
        // Expand all and Collapse all are the canvas's (#159).
        expect(within(bar).queryByRole("button", { name: /all$/ })).toBeNull();
        // The header row is gone (#103): the address row is the page's first.
        expect(document.querySelector("header.top")).toBeNull();
        expect(screen.queryByRole("button", { name: /Changes|More/ })).toBeNull();
        expect(document.querySelector(".page")!.firstElementChild?.classList.contains("address-row")).toBe(true);
        // The View and Filters buttons carry an icon beside their label.
        for (const name of [/^View$/, /^Filters/])
            expect(screen.getByRole("button", { name }).querySelector(".MuiButton-startIcon svg.glyph")).toBeTruthy();
    });

    it("shows the mark beside the title, named Issue Graph, and the same file is the favicon (#81, #88, #90)", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        // At the address row's left, then the path (#103; the header's until then). No ↑ or ↻ since #115.
        const row = document.querySelector<HTMLElement>(".address-row")!;
        const brand = row.querySelector<HTMLElement>(".brand")!;
        expect(row.firstElementChild).toBe(brand);
        const address = within(row).getByRole("group", { name: "Address" });
        expect(address.firstElementChild?.getAttribute("aria-label")).toBe("The selection's path");
        expect(within(row).queryByRole("button", { name: /Up one level|Refresh/ })).toBeNull();
        const mark = within(brand).getByRole("img", { name: "Issue Graph" });
        // The build serves logo.svg or inlines it as a data URL, by its size.
        expect(mark.getAttribute("src")).toMatch(/logo\.svg|^data:image\/svg\+xml,/);
        expect(within(brand).getByRole("heading", { level: 1, name: "Issue Graph" })).toBeTruthy();
        const html = readFileSync(resolve(import.meta.dirname, "../src/page/index.html"), "utf8");
        expect(html).toMatch(/<link rel="icon" type="image\/svg\+xml" href="\.\/logo\.svg" \/>/);
        const svg = readFileSync(resolve(import.meta.dirname, "../src/page/logo.svg"), "utf8");
        expect(svg).toMatch(/^<svg /);
        // The owner's hub (#90): its 40-unit grid, monochrome: no gradient, and no colour but the
        // tile's and white, in every fill and stroke.
        expect(svg).toContain('viewBox="0 0 40 40"');
        expect(svg).not.toMatch(/gradient|stop-color/i);
        const colours = [...svg.matchAll(/(?:fill|stroke)="([^"]*)"/g)].map((m) => m[1]);
        expect(new Set(colours)).toEqual(new Set(["#201E1B", "#fff"]));
        expect(svg.match(/<line /g)).toHaveLength(6);
        expect(svg.match(/<circle /g)).toHaveLength(6);
    });

    it("draws View and Filters as command-bar buttons, each opening its menu (#72)", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const bar = screen.getByRole("toolbar", { name: "The view" });
        const view = within(bar).getByRole("button", { name: "View" });
        const filters = within(bar).getByRole("button", { name: "Filters" });
        // In that order, the bar's only ones, and the same look: borderless, one class.
        expect(within(bar).getAllByRole("button")).toEqual([view, filters]);
        for (const b of [view, filters]) {
            expect(b.classList.contains("bar-btn")).toBe(true);
            expect(b.classList.contains("MuiButton-outlined")).toBe(false);
            expect(b.classList.contains("MuiButton-text")).toBe(true);
            expect(b.querySelector(".MuiButton-endIcon svg.bar-chev")).toBeTruthy();
        }
        // Each opens its menu, marked open while it is.
        const opens: [HTMLElement, () => HTMLElement][] = [
            [view, () => screen.getByRole("dialog", { name: "View" })],
            [filters, () => screen.getByRole("dialog", { name: "Filters" })],
        ];
        for (const [button, menu] of opens) {
            fireEvent.click(button);
            expect(menu()).toBeTruthy();
            expect(button.getAttribute("aria-expanded")).toBe("true");
            expect(button.classList.contains("open")).toBe(true);
            fireEvent.keyDown(menu(), { key: "Escape" });
            await waitFor(() => expect(button.getAttribute("aria-expanded")).toBe("false"));
            expect(button.classList.contains("open")).toBe(false);
        }
    });

    it("has a chip per set filter right after Filters, not a badge (#72, #132), with nothing between (#141)", async () => {
        const store = createGraphStore();
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const bar = screen.getByRole("toolbar", { name: "The view" });
        // At the default (Status's, #77) there's nothing to clear: no chip.
        expect(within(bar).queryByRole("group", { name: "Filters set" })).toBeNull();
        const facet = filterView(seen(store)).facets[0];
        expect(facet).toBeTruthy();
        act(() => store.getState().setPicks(facet!.id, [facet!.options[0]!.id]));
        const filters = within(bar).getByRole("button", { name: "Filters" });
        expect(filters.querySelector(".filters-n")).toBeNull();
        expect(within(bar).queryByRole("separator")).toBeNull();
        // The pick, Status's default not counted: one outlined chip, right after Filters (#132).
        const set = within(bar).getByRole("group", { name: "Filters set" });
        expect(filters.closest(".toolbar > *")!.nextElementSibling).toBe(set);
        expect(chips()).toEqual([`${facet!.name}: ${facet!.options[0]!.name}`]);
        const one = filterChip(facet!.id);
        expect(one.classList.contains("MuiChip-outlined")).toBe(true);
        const x = within(one).getByRole("button", { name: `Clear ${facet!.name} filter`, hidden: true });
        expect(x.querySelector("svg.glyph")).toBeTruthy();
        // Its × clears it back to the default, and it goes, the focus moving to Filters rather than the page.
        one.focus();
        fireEvent.click(x);
        expect(store.getState().filters).toEqual(store.getState().defaultFilters);
        expect(document.activeElement).toBe(filters);
        expect(within(bar).queryByRole("group", { name: "Filters set" })).toBeNull();
    });

    it("shows the match count in the status bar under the graph, not in the bar (#94)", async () => {
        const store = createGraphStore();
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const bar = screen.getByRole("toolbar", { name: "The view" });
        const status = screen.getByRole("status", { name: "Status" });
        // In the graph's pane, after the canvas, not in the Details pane.
        const pane = document.querySelector(".dock-graph")!;
        expect(pane.contains(status)).toBe(true);
        expect(status.previousElementSibling?.classList.contains("graph")).toBe(true);
        expect(document.querySelector(".dock-details")!.contains(status)).toBe(false);
        // Status's default hides the closed items (#77): a count of what's kept, at its left.
        const count = status.querySelector(".filter-count")!;
        expect(status.firstElementChild).toBe(count);
        expect(count.textContent).toMatch(/^\d+ of 14 match$/);
        // The source and its age at its right end (#103), out of the live region.
        const source = status.querySelector(".source")!;
        expect(status.lastElementChild).toBe(source);
        expect(source.getAttribute("aria-live")).toBe("off");
        // Without the source's name, which the address bar shows (#115).
        expect(source.textContent).toMatch(/^From a file, as of /);
        expect(source.textContent).not.toMatch(/PLAT/);
        expect(within(bar).queryByText(/match/)).toBeNull();
        expect(bar.querySelector(".filter-count")).toBeNull();
        // With no filter set, the items counted, as File Explorer counts a folder's.
        act(() => store.getState().setPicks(STATUS, []));
        await waitFor(() => expect(count.textContent).toBe("14 items"));
    });

    it("has View's items each with an icon and its phrase, and opening it changes nothing", async () => {
        const store = createGraphStore();
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const before = store.getState().expanded;
        fireEvent.click(screen.getByRole("button", { name: "View" }));
        const menu = screen.getByRole("dialog", { name: "View" });
        const items = within(menu).getAllByRole("menuitem");
        expect(items.map((i) => i.querySelector(".MuiListItemText-primary")?.textContent)).toEqual([
            "Reset view",
            "Card chip",
            "Manage fields",
        ]);
        for (const item of items) expect(item.querySelector(".MuiListItemIcon-root svg.glyph")).toBeTruthy();
        expect(document.activeElement).toBe(items[0]);
        expect(store.getState().expanded).toBe(before);
        // Card chip says what it's set to: Status by default (#110).
        expect(items[1]!.querySelector(".fm-set")?.textContent).toBe("Status");
        await closeView();
        // An item runs and closes the menu.
        await viewItem("Reset view");
        expect(document.querySelector(".vm")).toBeNull();
    });

    it("expands or collapses the whole graph by one button under Fit view (#159)", async () => {
        const store = createGraphStore();
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const button = document.querySelector<HTMLButtonElement>(".toggle-all")!;
        const says = () => [
            button.getAttribute("aria-label"),
            button.title,
            button.querySelector("path")!.getAttribute("d"),
        ];
        expect(button.previousElementSibling?.classList.contains("react-flow__controls-fitview")).toBe(true);
        expect(says()).toEqual(["Expand all", "Expand all", EXPAND]);
        // One box open by hand: it collapses.
        fireEvent.click(screen.getByRole("button", { name: /^Open PLAT-1 / }));
        await waitFor(() => card("PLAT-2"));
        expect(says()).toEqual(["Collapse all", "Collapse all", COLLAPSE]);
        fireEvent.click(button);
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-2"]')).toBeNull());
        // None open: it expands everything, then collapses it.
        expect(says()[0]).toBe("Expand all");
        fireEvent.click(button);
        await waitFor(() => card("PLAT-9"));
        expect(says()[0]).toBe("Collapse all");

        // Open boxes a filter hides don't count: with nothing shown there's nothing to open.
        act(() => store.getState().setPicks("labels", ["no such label"]));
        expect(store.getState().expanded.size).toBeGreaterThan(0);
        expect(says()[0]).toBe("Expand all");
        expect(button.disabled).toBe(true);
    });

    it("opens Card chip beside the menu by → and goes back by ←, or in its place on a narrow window", async () => {
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        // Wide enough for the submenu beside the menu (every element is 1200 wide here).
        await withWindowWidth(1600, async () => {
            fireEvent.click(screen.getByRole("button", { name: "View" }));
            const row = screen.getByRole("menuitem", { name: /^Card chip/ });
            fireEvent.keyDown(row, { key: "ArrowRight" });
            const sub = screen.getByRole("group", { name: "Card chip" });
            expect(row.getAttribute("aria-expanded")).toBe("true");
            // The current choice takes the focus; ← goes back to the row.
            expect(document.activeElement).toBe(within(sub).getByRole("menuitemradio", { name: "Status" }));
            fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
            expect(document.querySelector(".cbm")).toBeNull();
            expect(document.activeElement).toBe(row);
            // Escape from the submenu steps back to the rows, then closes the menu, keeping the selection.
            fireEvent.click(row);
            await closeView();
        });
        await withWindowWidth(500, async () => {
            fireEvent.click(screen.getByRole("button", { name: "View" }));
            fireEvent.click(screen.getByRole("menuitem", { name: /^Card chip/ }));
            // In the menu's place: the rows are gone, ‹ goes back to them.
            expect(screen.queryByRole("menuitem", { name: "Reset view" })).toBeNull();
            fireEvent.click(screen.getByRole("button", { name: "Back to the View menu" }));
            expect(screen.getByRole("menuitem", { name: "Reset view" })).toBeTruthy();
            await waitFor(() =>
                expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: /^Card chip/ })),
            );
        });
    });

    it("takes no file, pasted or dropped (#140)", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        expect(document.querySelector("input[type='file']")).toBeNull();
        const file = new File([fielded], "fielded.json", { type: "application/json" });
        // Not taken: the browser's own default is left alone.
        expect(fireEvent.drop(document.querySelector(".page")!, { dataTransfer: { files: [file] } })).toBe(true);
    });
});

/** jsdom's widths stubbed for the card chip's fit (#110): the set 60 wide holding 200, each chip 40. */
const stubWidth = (el: HTMLElement, k: string): number =>
    el.classList.contains("cchips") ? (k === "scrollWidth" ? 200 : 60) : el.classList.contains("cchip") ? 40 : 0;

describe("Card chip (#110; Color by, #39, before it)", () => {
    it("sits in the View menu and lists None and every facet the Filters menu lists, Status picked", async () => {
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        const menu = openCardChip();
        expect(cardChipChoices()).toEqual([
            "None",
            "Type",
            "Status",
            "Team",
            "Platforms",
            "Milestone",
            "Labels",
            "Assignees",
            "Author",
        ]);
        expect(within(menu).getByRole("menuitemradio", { name: "Status" }).getAttribute("aria-checked")).toBe("true");
        // No legend: the chips say their names.
        expect(document.querySelector(".cbm-legend")).toBeNull();
    });

    it("shows Status by default, each status in its default colour with readable text, and tints no card", async () => {
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        // The fixture's statuses have no colour: the app's defaults, green for both.
        expect(cardChips("PLAT-12")).toEqual([["To Do", "#1f6feb"]]);
        expect(cardChips("PLAT-1")).toEqual([["In Progress", "#238636"]]);
        const chip = card("PLAT-12").querySelector<HTMLElement>(".cchip")!;
        expect(chip.style.getPropertyValue("--ct")).toBe(textOn("#238636"));
        // Nothing of the field reaches the card itself: no class, no variable, no inline colour.
        for (const el of document.querySelectorAll<HTMLElement>(".card, .box")) {
            expect(el.classList.contains("cb")).toBe(false);
            expect(el.getAttribute("style")).toBeNull();
        }
    });

    it("shows the field picked as chips in its options' colours, None shows none, and the choice is saved", async () => {
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        toggleAll("Expand all");
        await waitFor(() => card("PLAT-6"));
        fireEvent.click(within(openCardChip()).getByRole("menuitemradio", { name: "Team" }));
        await waitFor(() => expect(chipNames("PLAT-6")).toEqual(["Core"]));
        expect(cardChips("PLAT-6")).toEqual([["Core", "#0969da"]]);
        // PLAT-12 has no team: no chip, rather than "No Team".
        expect(chipNames("PLAT-12")).toEqual([]);
        // The card's name says the field's values beside its status.
        expect(card("PLAT-6").querySelector(":is(.card-main, .box-main)")!.getAttribute("aria-label")).toMatch(
            /, Team: Core$/,
        );
        // The row says what it's set to.
        expect(cardChipRow().querySelector(".fm-set")?.textContent).toBe("Team");
        cleanup();

        // A reload keeps it.
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => expect(chipNames("PLAT-1")).toEqual([]));
        fireEvent.click(within(openCardChip()).getByRole("menuitemradio", { name: "None" }));
        await waitFor(() => expect(document.querySelectorAll(".cchip")).toHaveLength(0));
        expect(cardChipRow().querySelector(".fm-set")?.textContent).toBe("None");
        cleanup();
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        expect(document.querySelectorAll(".cchip")).toHaveLength(0);
    });

    it("shows each value of a multi-value field in the options' order, then +n past what fits", async () => {
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        toggleAll("Expand all");
        await waitFor(() => card("PLAT-7"));
        // jsdom lays nothing out, so everything fits: PLAT-7 is iOS and Android, in the options' order.
        fireEvent.click(within(openCardChip()).getByRole("menuitemradio", { name: "Platforms" }));
        await waitFor(() => expect(chipNames("PLAT-7")).toEqual(["iOS", "Android"]));
        await closeView();
        // Stubbed widths: the set 60 wide holding 200, each chip 40, so one chip fits beside "+n".
        const proto = HTMLElement.prototype;
        const saved = (["scrollWidth", "clientWidth", "offsetWidth"] as const).map(
            (k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const,
        );
        for (const [k] of saved)
            Object.defineProperty(proto, k, {
                configurable: true,
                get(this: HTMLElement) {
                    return stubWidth(this, k);
                },
            });
        try {
            fireEvent.click(within(openCardChip()).getByRole("menuitemradio", { name: "Team" }));
            await waitFor(() => expect(chipNames("PLAT-7")).toEqual(["Growth"]));
            fireEvent.click(within(openCardChip()).getByRole("menuitemradio", { name: "Platforms" }));
            await waitFor(() => expect(chipNames("PLAT-7")).toEqual(["iOS", "+1"]));
            const more = card("PLAT-7").querySelector<HTMLElement>(".cchip.more")!;
            expect(more.title).toBe("Android");
            // A single value never shows "+n".
            expect(chipNames("PLAT-6")).toEqual(["Web"]);
        } finally {
            for (const [k, d] of saved) {
                if (d === undefined) delete (proto as unknown as Record<string, unknown>)[k];
                else Object.defineProperty(proto, k, d);
            }
        }
    });

    it("leaves out a field Manage fields turned off, Type and Status always listed (#107)", async () => {
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        await closeView();
        // By hand, through the dialog: Milestone off is gone from Card chip.
        openManageFields();
        fireEvent.click(fieldSwitch("Milestone"));
        fireEvent.click(screen.getByRole("button", { name: "Done" }));
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "Manage fields" })).toBeNull());
        expect(cardChipChoices()).toEqual([
            "None",
            "Type",
            "Status",
            "Team",
            "Platforms",
            "Labels",
            "Assignees",
            "Author",
        ]);
        await closeView();
        // Every optional field off: None, Type and Status are left.
        for (const id of ["field:cf-team", "field:cf-plat", "field:cf-points", "field:cf-notes", "labels", "assignees"])
            act(() => store.getState().setFieldShown(id, false));
        act(() => store.getState().setFieldShown("author", false));
        expect(cardChipChoices()).toEqual(["None", "Type", "Status"]);
        await closeView();
        // A hidden field can't be picked another way either: it's Status.
        act(() => store.getState().setCardChip(null));
        act(() => store.getState().setCardChip("milestone"));
        expect(store.getState().cardChip).toBe("status");
    });

    it("goes back to Status when the field it's set to is turned off, and stays so over a reload (#107)", async () => {
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.click(within(openCardChip()).getByRole("menuitemradio", { name: "Team" }));
        await waitFor(() => expect(chipNames("PLAT-12")).toEqual([]));
        await closeView();
        // Another field off leaves it.
        act(() => store.getState().setFieldShown("milestone", false));
        expect(store.getState().cardChip).toBe("field:cf-team");
        openManageFields();
        fireEvent.click(fieldSwitch("Team"));
        fireEvent.click(screen.getByRole("button", { name: "Done" }));
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "Manage fields" })).toBeNull());
        await waitFor(() => expect(chipNames("PLAT-12")).toEqual(["To Do"]));
        expect(cardChipRow().querySelector(".fm-set")?.textContent).toBe("Status");
        await closeView();
        // Turned on again, the chip stays Status: the switch shows the field, it doesn't pick it.
        act(() => store.getState().setFieldShown("field:cf-team", true));
        expect(store.getState().cardChip).toBe("status");
        cleanup();
        const again = createGraphStore(localStorage);
        render(createElement(App, { engine, store: again, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        expect(again.getState().cardChip).toBe("status");
    });

    it("shows Status for a saved chip whose field is off, and ignores Color by's old save (#107)", async () => {
        localStorage.setItem(
            "issue-graph:view:1:synthetic:PLAT",
            JSON.stringify({ expanded: [], cardChip: "field:cf-team", colorBy: "type" }),
        );
        localStorage.setItem("issue-graph:filter-menu:1:synthetic:PLAT", JSON.stringify({ hidden: ["field:cf-team"] }));
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        // The view's key is the filter menu's beside it, which loaded: the saved Team gave way to Status.
        expect(store.getState().hiddenFields.has("field:cf-team")).toBe(true);
        expect(store.getState().cardChip).toBe("status");
        expect(chipNames("PLAT-12")).toEqual(["To Do"]);
        cleanup();
        // A view saved by Color by alone (#39) shows Status: its colorBy meant a tint.
        localStorage.clear();
        localStorage.setItem("issue-graph:view:1:synthetic:PLAT", JSON.stringify({ expanded: [], colorBy: "type" }));
        const old = createGraphStore(localStorage);
        render(createElement(App, { engine, store: old, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        expect(old.getState().cardChip).toBe("status");
    });

    it("goes back to Status on Reset view", async () => {
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.click(within(openCardChip()).getByRole("menuitemradio", { name: "None" }));
        await waitFor(() => expect(chipNames("PLAT-12")).toEqual([]));
        await closeView();
        await viewItem("Reset view");
        await waitFor(() => expect(chipNames("PLAT-12")).toEqual(["To Do"]));
    });
});

/** The address bar's path, each node's button by its text. */
const pathNodes = (): (string | undefined)[] =>
    [...document.querySelectorAll(".addr-path .addr-node")].map((b) => b.textContent?.replace(/\s+/g, " ").trim());
const nav = (): HTMLElement => screen.getByRole("navigation", { name: "The selection's path" });
/** An open › or "…" menu's options, by its name ("Under #n", "More on the path"). */
const menuOptions = (name: string): HTMLElement[] =>
    within(screen.getByRole("listbox", { name: `${name}: items` })).getAllByRole("option");
const narrowField = (name: string): HTMLElement => screen.getByRole("combobox", { name: `${name}: narrow` });

async function openSample(store = createGraphStore(), fetcher: typeof fetch = serve(sample)) {
    render(createElement(App, { engine, store, fetcher }));
    await waitFor(() => card("332"));
    return store;
}

describe("the address row (#36)", () => {
    it("holds the address bar and Search, under the header, and Search is gone from the bar", async () => {
        await openSample();
        const row = document.querySelector<HTMLElement>(".address-row")!;
        expect(within(row).getByRole("group", { name: "Address" })).toBeTruthy();
        expect(within(row).getByRole("combobox", { name: /Search/ })).toBeTruthy();
        expect(
            within(screen.getByRole("toolbar", { name: "The view" })).queryByRole("combobox", { name: /Search/ }),
        ).toBeNull();
        // With nothing selected, the path is the source alone; there's no Up button (#115).
        expect(pathNodes()).toEqual(["example-org/sample-app"]);
        expect(screen.queryByRole("button", { name: /Up one level/ })).toBeNull();
    });

    it("reads 'Search', after a magnifying glass, and its name still says what it searches (#51)", async () => {
        await openSample();
        const search = screen.getByRole<HTMLInputElement>("combobox", { name: "Search by key or title" });
        expect(search.placeholder).toBe("Search");
        expect(search.title).toMatch(/key .*title/);
        const root = search.closest<HTMLElement>(".MuiOutlinedInput-root")!;
        const adornment = root.querySelector<HTMLElement>(".MuiInputAdornment-positionStart")!;
        expect(adornment.querySelector("svg.glyph")?.getAttribute("aria-hidden")).toBe("true");
        // The icon comes before the field.
        expect(adornment.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // The panel's pickers keep their words and have no icon.
        expect(document.querySelectorAll(".MuiInputAdornment-root")).toHaveLength(1);
    });

    it("opens Search's whole list on focus, every item and closed ones too, narrowing as you type (#93)", async () => {
        const store = await openSample();
        const search = screen.getByRole<HTMLInputElement>("combobox", { name: "Search by key or title" });
        act(() => search.focus());
        const list = await screen.findByRole("listbox", { name: "Search by key or title: matches" });
        const first = within(list).getAllByRole("option")[0]!;
        expect(first.getAttribute("aria-setsize")).toBe(String(analysisOf(store)!.model.items.size));
        fireEvent.change(search, { target: { value: "#335" } });
        await waitFor(() => expect(within(list).getAllByRole("option")[0]!.textContent).toMatch(/^#335/));
        fireEvent.keyDown(search, { key: "Enter" });
        expect(store.getState().selected).toBe("335");
    });

    it("follows the selection, and a node's button selects it", async () => {
        const store = await openSample();
        act(() => store.getState().jump("335"));
        expect(pathNodes()).toEqual([
            "example-org/sample-app",
            "#332 Import recipes from other apps",
            "#333 Import from a file",
            "#334 Read each file format",
            "#335 Read the CSV export",
        ]);
        expect(within(nav()).getByRole("button", { name: /^#335/ }).getAttribute("aria-current")).toBe("location");
        fireEvent.click(within(nav()).getByRole("button", { name: /^#333/ }));
        expect(store.getState().selected).toBe("333");
        expect(pathNodes()).toHaveLength(3);
        fireEvent.click(within(nav()).getByRole("button", { name: "example-org/sample-app" }));
        expect(store.getState().selected).toBeNull();
    });

    it("lists a node's children after its ›, the next on the path marked; a pick selects and opens", async () => {
        const store = await openSample();
        act(() => store.getState().jump("335"));
        fireEvent.click(screen.getByRole("button", { name: "Items under #334" }));
        expect(screen.getByRole("dialog", { name: "Under #334" })).toBeTruthy();
        const items = menuOptions("Under #334");
        expect(items.map((i) => i.textContent)).toEqual([
            "#335Read the CSV exportIn progress",
            "#336Read the JSON exportTodo",
        ]);
        expect(items[0]!.hasAttribute("data-marked")).toBe(true);
        fireEvent.click(items[1]!);
        expect(store.getState().selected).toBe("336");
        expect(store.getState().expanded.has("334")).toBe(true);
        await waitFor(() => expect(card("336").classList.contains("m-selected")).toBe(true));
        // A leaf has no ›; the source's lists the top-level items.
        expect(screen.queryByRole("button", { name: "Items under #336" })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Items under example-org/sample-app" }));
        const top = menuOptions("Under example-org/sample-app");
        expect(top.length).toBe(analysisOf(store)!.model.roots.length);
        expect(top.find((i) => i.hasAttribute("data-marked"))?.textContent).toMatch(/^#332/);
        // Escape closes the menu and goes no further: the selection stays.
        fireEvent.keyDown(narrowField("Under example-org/sample-app"), { key: "Escape" });
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(store.getState().selected).toBe("336");
    });

    it("narrows a › menu as you type, by key or title; Enter picks the highlighted, Escape closes (#45)", async () => {
        const store = await openSample();
        act(() => store.getState().jump("335"));
        fireEvent.click(screen.getByRole("button", { name: "Items under #334" }));
        const field = narrowField("Under #334");
        // The field has the focus, and with nothing typed the next node on the path is highlighted.
        await waitFor(() => expect(document.activeElement).toBe(field));
        expect(menuOptions("Under #334")[0]!.classList.contains("Mui-focused")).toBe(true);
        // By title.
        type(field, "json");
        expect(menuOptions("Under #334").map((i) => i.textContent?.slice(0, 4))).toEqual(["#336"]);
        // By key, with or without its #; a key that's no child's lists nothing.
        type(field, "#335");
        expect(menuOptions("Under #334").map((i) => i.textContent?.slice(0, 4))).toEqual(["#335"]);
        type(field, "33");
        expect(menuOptions("Under #334").map((i) => i.textContent?.slice(0, 4))).toEqual(["#335", "#336"]);
        type(field, "#332");
        expect(screen.queryByRole("listbox", { name: "Under #334: items" })).toBeNull();
        expect(screen.getByText("No match")).toBeTruthy();
        // Enter picks the highlighted one: the first match, or the one the arrows reach.
        type(field, "read");
        fireEvent.keyDown(field, { key: "ArrowDown" });
        expect(menuOptions("Under #334")[1]!.classList.contains("Mui-focused")).toBe(true);
        fireEvent.keyDown(field, { key: "Enter" });
        expect(store.getState().selected).toBe("336");
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        // Enter at once takes the marked one, the next node on the path: up to it by keyboard alone.
        fireEvent.click(screen.getByRole("button", { name: "Items under #332" }));
        fireEvent.keyDown(narrowField("Under #332"), { key: "Enter" });
        expect(store.getState().selected).toBe("333");
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        // Escape with text typed still closes the menu, and the selection stays.
        fireEvent.click(screen.getByRole("button", { name: "Items under #333" }));
        type(narrowField("Under #333"), "file");
        fireEvent.keyDown(narrowField("Under #333"), { key: "Escape" });
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(store.getState().selected).toBe("333");
    });

    it("goes up through the path's parent node, and the source clears the selection (#115: no Up button)", async () => {
        const store = await openSample();
        act(() => store.getState().jump("334"));
        // The path's node: the panel's Parent row names #333 too (#120).
        fireEvent.click(within(nav()).getByRole("button", { name: /^#333 / }));
        expect(store.getState().selected).toBe("333");
        fireEvent.click(screen.getByRole("button", { name: "example-org/sample-app" }));
        expect(store.getState().selected).toBeNull();
    });

    it("folds a long path's middle into …, keeping the source, the parent and the selected item", async () => {
        // jsdom lays nothing out: give each node 200 px, in a bar 500 px wide.
        Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
            configurable: true,
            get(this: HTMLElement) {
                return this.classList.contains("addr-path") ? this.querySelectorAll(".addr-node").length * 200 : 0;
            },
        });
        Object.defineProperty(HTMLElement.prototype, "clientWidth", {
            configurable: true,
            get(this: HTMLElement) {
                return this.classList.contains("addr-path") ? 500 : 0;
            },
        });
        try {
            const store = await openSample();
            act(() => store.getState().jump("335"));
            expect(pathNodes()).toEqual([
                "example-org/sample-app",
                "#334 Read each file format",
                "#335 Read the CSV export",
            ]);
            // Still too wide with the middle folded, so the titles go too.
            expect(document.querySelector(".address")!.classList.contains("compact")).toBe(true);
            fireEvent.click(screen.getByRole("button", { name: "2 more on the path" }));
            const more = menuOptions("More on the path");
            expect(more.map((i) => i.textContent?.slice(0, 4))).toEqual(["#332", "#333"]);
            fireEvent.click(more[1]!);
            expect(store.getState().selected).toBe("333");
            // A shorter path unfolds again.
            expect(pathNodes()).toEqual([
                "example-org/sample-app",
                "#332 Import recipes from other apps",
                "#333 Import from a file",
            ]);
        } finally {
            // Back to jsdom's own (on Element), which give 0.
            delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
            delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
        }
    });
});

/**
 * Stubs jsdom's widths for the filter chips (#132): the row's room, and each chip's width; the row
 * overflows once its chips' widths and gaps pass its room. The sizes it returns can be changed; put
 * back as the test ends.
 */
function stubChipWidths(row: number, each: number): { row: number; each: number } {
    const sizes = { row, each };
    const proto = HTMLElement.prototype;
    const before = (name: string) => Object.getOwnPropertyDescriptor(proto, name);
    const saved = ["offsetWidth", "clientWidth", "scrollWidth"].map((n) => [n, before(n)] as const);
    const offset = before("offsetWidth")?.get;
    Object.defineProperty(proto, "offsetWidth", {
        configurable: true,
        get(this: HTMLElement) {
            return this.classList.contains("fchip") ? sizes.each : (offset?.call(this) ?? 0);
        },
    });
    Object.defineProperty(proto, "clientWidth", {
        configurable: true,
        get(this: HTMLElement) {
            return this.classList.contains("filter-chips") ? sizes.row : 0;
        },
    });
    Object.defineProperty(proto, "scrollWidth", {
        configurable: true,
        get(this: HTMLElement) {
            const n = this.querySelectorAll(".fchip").length;
            return this.classList.contains("filter-chips") ? n * sizes.each + Math.max(0, n - 1) * 6 : 0;
        },
    });
    onTestFinished(() => {
        for (const [n, d] of saved) {
            if (d === undefined) Reflect.deleteProperty(proto, n);
            else Object.defineProperty(proto, n, d);
        }
    });
    return sizes;
}

/** A node's main button (the one a right-click or Shift+F10 opens its menu from, #131). */
function mainButton(id: string): HTMLElement {
    return card(id).querySelector<HTMLElement>(":scope .card-main, :scope > .box-hd .box-main")!;
}

function nothing(): void {}

/** A checklist's options, as drawn. */
function checkNames(): (string | null)[] {
    return screen.getAllByRole("menuitemcheckbox").map((o) => o.textContent);
}

/** The open box menu (#131), for an item's key. */
function boxMenu(key: string): HTMLElement {
    return screen.getByRole("menu", { name: `${key}'s menu` });
}

describe("Only under (#130), the box menu (#131) and the filter chips (#132)", () => {
    it("picks Under from a searchable radio list of the items with children, hiding its ancestors, kept over a reload", async () => {
        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        openFilter("under");
        const list = screen.getByRole("menu", { name: "Under" });
        const options = within(list).getAllByRole("menuitemradio");
        expect(options.map((o) => o.textContent?.split(" ")[0])).toEqual([
            "Any",
            "PLAT-1",
            "PLAT-2",
            "PLAT-4",
            "PLAT-6",
            "PLAT-3",
            "PLAT-12",
        ]);
        expect(options[0]!.getAttribute("aria-checked")).toBe("true");
        // Indented by depth in the tree.
        expect(options[4]!.style.paddingLeft).toBe("56px");
        const search = screen.getByRole("textbox", { name: "Search Under" });
        fireEvent.change(search, { target: { value: "PLAT-4" } });
        fireEvent.keyDown(search, { key: "Enter" });
        // A radio's pick steps back to the rows.
        await waitFor(() => expect(screen.queryByRole("menu", { name: "Under" })).toBeNull());
        expect(summary("under")).toMatch(/^PLAT-4 /);
        await closeFilters();
        // PLAT-4 drawn at the top level (opened), its ancestors and everything else hidden.
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-1"]')).toBeNull());
        expect(card("PLAT-4").classList.contains("box")).toBe(true);
        expect(document.querySelector('[data-item="PLAT-2"], [data-item="PLAT-12"]')).toBeNull();
        expect(screen.getByText("4 of 14 match")).toBeTruthy();
        expect(chips()).toEqual(["Under: PLAT-4"]);
        cleanup();

        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
        await waitFor(() => card("PLAT-4"));
        expect(chips()).toEqual(["Under: PLAT-4"]);
        expect(document.querySelector('[data-item="PLAT-1"]')).toBeNull();
        // Any clears it.
        openFilter("under");
        fireEvent.click(
            within(screen.getByRole("menu", { name: "Under" })).getByRole("menuitemradio", { name: /^Any/ }),
        );
        await waitFor(() => card("PLAT-1"));
        expect(summary("under")).toBe("Any");
        await closeFilters();
        expect(chips()).toEqual([]);
    });

    it("never shows Under's ancestors through Expand all, and Collapse all leaves its item alone at the top", async () => {
        const store = createGraphStore();
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        act(() => store.getState().setUnder("PLAT-6"));
        // Under opens its item, so the one button (#159) collapses first.
        toggleAll("Collapse all");
        toggleAll("Expand all");
        await waitFor(() => card("PLAT-9"));
        expect(document.querySelector('[data-item="PLAT-4"], [data-item="PLAT-2"], [data-item="PLAT-1"]')).toBeNull();
        expect(document.querySelectorAll(".react-flow__node")).toHaveLength(2); // PLAT-6 and PLAT-9 (PLAT-8 is Done)
        toggleAll("Collapse all");
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-9"]')).toBeNull());
        expect([...document.querySelectorAll("[data-item]")].map((n) => n.getAttribute("data-item"))).toEqual([
            "PLAT-6",
        ]);
        expect(card("PLAT-6").classList.contains("card")).toBe(true);
    });

    it("opens a box's menu by a right-click, sets Under from it in the filters' state, and stops it", async () => {
        const store = createGraphStore();
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        // The empty canvas keeps the browser's menu.
        expect(fireEvent.contextMenu(document.querySelector(".react-flow__pane")!)).toBe(true);
        expect(screen.queryByRole("menu", { name: /'s menu$/ })).toBeNull();
        // On a box: the page's own, the browser's prevented.
        expect(fireEvent.contextMenu(mainButton("PLAT-1"), { clientX: 0, clientY: 0 })).toBe(false);
        const menu = boxMenu("PLAT-1");
        expect(
            within(menu)
                .getAllByRole("menuitem")
                .map((i) => i.textContent),
        ).toEqual(["Show only under PLAT-1", "Hide PLAT-1 and what depends on it"]);
        fireEvent.click(within(menu).getByRole("menuitem", { name: "Show only under PLAT-1" }));
        await waitFor(() => expect(screen.queryByRole("menu", { name: "PLAT-1's menu" })).toBeNull());
        expect(store.getState().filters.under).toBe("PLAT-1");
        // The same state the menu's row and the chips show.
        expect(summary("under")).toMatch(/^PLAT-1 /);
        await closeFilters();
        expect(chips()).toEqual(["Under: PLAT-1"]);
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull());

        // On Under's own box: only Stop; on another, both.
        await waitFor(() => card("PLAT-2"));
        fireEvent.contextMenu(mainButton("PLAT-2"));
        expect(
            within(boxMenu("PLAT-2"))
                .getAllByRole("menuitem")
                .map((i) => i.textContent),
        ).toEqual(["Show only under PLAT-2", "Stop showing only under PLAT-1", "Hide PLAT-2 and what depends on it"]);
        fireEvent.keyDown(boxMenu("PLAT-2"), { key: "Escape" });
        await waitFor(() => expect(screen.queryByRole("menu", { name: "PLAT-2's menu" })).toBeNull());
        fireEvent.contextMenu(mainButton("PLAT-1"));
        const stop = within(boxMenu("PLAT-1")).getByRole("menuitem", { name: "Stop showing only under PLAT-1" });
        expect(within(boxMenu("PLAT-1")).getAllByRole("menuitem")).toHaveLength(1);
        fireEvent.click(stop);
        await waitFor(() => card("PLAT-12"));
        expect(store.getState().filters.under ?? null).toBeNull();
        expect(chips()).toEqual([]);
    });

    it("hides an item and what depends on it from its box's menu, then more from the Filters menu's checklist (#171)", async () => {
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        act(() => store.getState().expandAll());
        await waitFor(() => card("PLAT-10"));
        // A leaf can be hidden, and PLAT-10, waiting on it, goes too.
        fireEvent.contextMenu(mainButton("PLAT-7"));
        fireEvent.click(
            within(boxMenu("PLAT-7")).getByRole("menuitem", { name: "Hide PLAT-7 and what depends on it" }),
        );
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-7"], [data-item="PLAT-10"]')).toBeNull());
        expect(chips()).toEqual(["Not under: PLAT-7"]);
        // The box is gone, so the focus goes to Filters rather than to the page.
        await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Filters" })));
        expect(summary("not-under")).toMatch(/^PLAT-7 \S/);

        // The checklist: open items, leaves too, the picked one ticked; it stays open for more.
        openFilter("not-under");
        const list = screen.getByRole("menu", { name: "Not under" });
        const option = (key: string) => within(list).queryByRole("menuitemcheckbox", { name: new RegExp(`^${key} `) });
        expect(option("PLAT-7")!.getAttribute("aria-checked")).toBe("true");
        expect(option("PLAT-9")).not.toBeNull();
        expect(option("PLAT-8")).toBeNull(); // Done, and Status hides it
        fireEvent.click(option("PLAT-12")!);
        expect(option("PLAT-12")!.getAttribute("aria-checked")).toBe("true");
        expect(store.getState().filters.notUnder).toEqual(["PLAT-7", "PLAT-12"]);
        await closeFilters();
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull());
        expect(chips()).toEqual(["Not under: PLAT-7, PLAT-12"]);

        // Its chip opens the menu at its list, and its × brings everything back.
        fireEvent.click(within(filterChip("not-under")).getByText(/^Not under/));
        await waitFor(() => expect(screen.getByRole("menu", { name: "Not under" })).toBeTruthy());
        await closeFilters();
        fireEvent.click(
            within(filterChip("not-under")).getByRole("button", { name: "Clear Not under filter", hidden: true }),
        );
        await waitFor(() => card("PLAT-7"));
        expect(chips()).toEqual([]);
    });

    it("draws a long list's first 200, any pick past them, and how many more there are (#171)", () => {
        const options = Array.from({ length: 250 }, (_, i) => ({ id: `${i}`, name: `#${i} item` }));
        const choice = { name: "Not under", options, picked: ["240"], most: 200 };
        render(createElement(ChoiceList, { choice, inPlace: false, onBack: nothing, onPick: nothing }));
        expect(checkNames()).toHaveLength(201);
        expect(checkNames().at(-1)).toBe("#240 item");
        expect(screen.getByText("49 more: type to narrow")).toBeTruthy();
        fireEvent.change(screen.getByRole("textbox", { name: "Search Not under" }), { target: { value: "#249" } });
        expect(checkNames()).toEqual(["#249 item"]);
        expect(screen.queryByText(/type to narrow/)).toBeNull();
    });

    it("offers Show only under disabled on a leaf, and opens from the keyboard, Escape giving the focus back", async () => {
        const store = createGraphStore();
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^Open PLAT-12/ }));
        await waitFor(() => card("PLAT-13"));
        fireEvent.contextMenu(mainButton("PLAT-13"));
        const item = within(boxMenu("PLAT-13")).getByRole("menuitem", { name: /^Show only under PLAT-13/ });
        expect(item.getAttribute("aria-disabled")).toBe("true");
        expect(item.textContent).toMatch(/Nothing under it/);
        fireEvent.click(item);
        expect(store.getState().filters.under ?? null).toBeNull();
        fireEvent.keyDown(boxMenu("PLAT-13"), { key: "Escape" });
        await waitFor(() => expect(screen.queryByRole("menu", { name: "PLAT-13's menu" })).toBeNull());

        // Shift+F10, and the context-menu key, on a focused box.
        const main = mainButton("PLAT-12");
        act(() => main.focus());
        fireEvent.keyDown(main, { key: "F10", shiftKey: true });
        expect(boxMenu("PLAT-12")).toBeTruthy();
        // Escape closes it and goes no further: the selection stays, the focus back on the box.
        fireEvent.keyDown(document.activeElement!, { key: "Escape" });
        await waitFor(() => expect(screen.queryByRole("menu", { name: "PLAT-12's menu" })).toBeNull());
        expect(document.activeElement).toBe(mainButton("PLAT-12"));
        fireEvent.keyDown(mainButton("PLAT-12"), { key: "ContextMenu" });
        fireEvent.click(within(boxMenu("PLAT-12")).getByRole("menuitem", { name: "Show only under PLAT-12" }));
        await waitFor(() => expect(store.getState().filters.under).toBe("PLAT-12"));
    });

    it("shows a chip per set filter, × clearing that one alone, Status back to its default, the menu opened from its label", async () => {
        const store = createGraphStore();
        render(createElement(App, { engine, store, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        expect(chips()).toEqual([]);
        // Under set from the box menu shows a chip, and its × clears it.
        fireEvent.contextMenu(mainButton("PLAT-1"));
        fireEvent.click(within(boxMenu("PLAT-1")).getByRole("menuitem", { name: "Show only under PLAT-1" }));
        await waitFor(() => expect(chips()).toEqual(["Under: PLAT-1"]));
        fireEvent.click(within(filterChip("under")).getByRole("button", { name: "Clear Under filter", hidden: true }));
        expect(chips()).toEqual([]);
        expect(store.getState().filters.under ?? null).toBeNull();

        act(() => {
            store.getState().setPicks(STATUS, []);
            store.getState().setPicks("labels", ["backend"]);
        });
        expect(chips()).toEqual(["Status: Any", "Labels: backend"]);
        // Status's × goes back to its default, not to Any, and leaves Labels, which takes the focus.
        act(() => filterChip(STATUS).focus());
        fireEvent.click(within(filterChip(STATUS)).getByRole("button", { name: "Clear Status filter", hidden: true }));
        expect(chips()).toEqual(["Labels: backend"]);
        expect(document.activeElement).toBe(filterChip("labels"));
        expect(store.getState().filters.picks[STATUS]).toEqual(store.getState().defaultFilters.picks[STATUS]);
        // Delete on a focused chip clears it too.
        const labels = filterChip("labels");
        act(() => labels.focus());
        fireEvent.keyDown(labels, { key: "Delete" });
        fireEvent.keyUp(labels, { key: "Delete" });
        expect(chips()).toEqual([]);
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Filters" }));

        // Many, with jsdom's widths stubbed: a 600 px row, each chip 150 px. Every chip fits until the
        // row overflows; then as many as fit beside "+n" (three of four here), which names the rest.
        const sizes = stubChipWidths(600, 150);
        act(() => {
            store.getState().setUnder("PLAT-2");
            store.getState().setPicks(STATUS, []);
            store.getState().setPicks("labels", ["backend"]);
        });
        expect(chips()).toEqual(["Under: PLAT-2", "Status: Any", "Labels: backend"]);
        act(() => store.getState().setRange("field:cf-points", { from: "2", to: null }));
        expect(chips()).toEqual(["Under: PLAT-2", "Status: Any", "Labels: backend", "+1"]);
        expect(document.querySelector(".fchip-more")!.getAttribute("title")).toBe("Story points: From 2");
        // A narrower window measures again: one chip and "+3", never none.
        sizes.row = 300;
        await withWindowWidth(700, async () => {
            act(() => window.dispatchEvent(new Event("resize")));
            expect(chips()).toEqual(["Under: PLAT-2", "+3"]);
        });
        sizes.row = 600;
        act(() => window.dispatchEvent(new Event("resize")));
        expect(chips()).toEqual(["Under: PLAT-2", "Status: Any", "Labels: backend", "+1"]);
        fireEvent.click(document.querySelector<HTMLElement>(".fchip-more")!);
        await waitFor(() => expect(screen.getByRole("menu", { name: "Filters" })).toBeTruthy());
        await closeFilters();
        // A chip's label opens the menu at its filter's submenu.
        fireEvent.click(filterChip(STATUS));
        await waitFor(() => expect(screen.getByRole("menu", { name: "Status" })).toBeTruthy());
        // jsdom measures no room beside the menu, so it takes the menu's place, with ‹ back to the rows.
        expect(screen.getByRole("button", { name: "Back to the filters" })).toBeTruthy();
        await closeFilters();
    });
});

/** `other` with three labels, PLAT-1 carrying all of them and PLAT-12 the last alone (#161). */
function labelled(names = ["alpha", "beta", "gamma"]): string {
    const input = JSON.parse(other) as Input;
    input.meta.labels = names.map((n) => ({ id: n, name: n, color: "#1a7f37" }));
    for (const i of input.items) {
        delete i.labels;
        if (i.id === "PLAT-1") i.labels = [...names];
        if (i.id === "PLAT-12") i.labels = names.slice(-1);
    }
    return JSON.stringify(input);
}

const withLabels = (names: string[]) => JSON.parse(labelled(names)) as Input;

/** Opens Card chip's list of labels from its Labels row (#161). */
function openLabels(): void {
    if (document.querySelector("[aria-label='Search Labels']") === null)
        fireEvent.click(within(openCardChip()).getByRole("menuitemradio", { name: /^Labels/ }));
}
const labelsRow = () => screen.getByRole("menuitemradio", { name: /^Labels/ });
const cardCount = () => document.querySelectorAll(".react-flow__node").length;
const cardName = (id: string) => card(id).querySelector(":is(.card-main, .box-main)")!.getAttribute("aria-label");
const labelBox = (name: string) => screen.getByRole("menuitemcheckbox", { name });
const ticked = () =>
    screen
        .getAllByRole("menuitemcheckbox")
        .filter((b) => b.getAttribute("aria-checked") === "true")
        .map((b) => b.textContent);

/** An element with a layout size, which jsdom doesn't give. */
function sized(className: string, left: number, width: number): HTMLElement {
    const el = document.createElement("div");
    el.className = className;
    Object.defineProperties(el, { offsetLeft: { value: left }, offsetWidth: { value: width } });
    return el;
}

describe("the labels the cards show (#161)", () => {
    it("shows every label by default, then only those ticked, hiding no card, and keeps it over a reload", async () => {
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(labelled()) }));
        await waitFor(() => card("PLAT-12"));
        const before = cardCount();
        openLabels();
        // Opening it picks Labels; no "No Labels", and every one ticked.
        expect(chipNames("PLAT-1")).toEqual(["alpha", "beta", "gamma"]);
        expect(ticked()).toEqual(["alpha", "beta", "gamma"]);
        fireEvent.click(labelBox("gamma"));
        await waitFor(() => expect(chipNames("PLAT-1")).toEqual(["alpha", "beta"]));
        // None of the ticked ones: no chip, and none in the card's name.
        expect(chipNames("PLAT-12")).toEqual([]);
        expect(cardName("PLAT-1")).toMatch(/, Labels: alpha, beta$/);
        expect(cardName("PLAT-12")).not.toMatch(/Labels/);
        expect(cardCount()).toBe(before);
        expect(store.getState().filters).toEqual(store.getState().defaultFilters);
        cleanup();

        // A reload keeps it, and the row says how many show.
        render(createElement(App, { engine, fetcher: serve(labelled()) }));
        await waitFor(() => expect(chipNames("PLAT-1")).toEqual(["alpha", "beta"]));
        const row = within(openCardChip()).getByRole("menuitemradio", { name: /^Labels/ });
        expect(row.querySelector("small")?.textContent).toBe("2 of 3");
        // Reset view shows every label again.
        await closeView();
        await viewItem("Reset view");
        fireEvent.click(within(openCardChip()).getByRole("menuitemradio", { name: /^Labels/ }));
        await waitFor(() => expect(chipNames("PLAT-1")).toEqual(["alpha", "beta", "gamma"]));
    });

    it("ticks and unticks them all at once, none ticked showing no chip", async () => {
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(labelled()) }));
        await waitFor(() => card("PLAT-12"));
        openLabels();
        fireEvent.click(screen.getByRole("button", { name: "Untick all" }));
        await waitFor(() => expect(document.querySelectorAll(".cchip")).toHaveLength(0));
        fireEvent.click(labelBox("beta"));
        await waitFor(() => expect(chipNames("PLAT-1")).toEqual(["beta"]));
        fireEvent.click(screen.getByRole("button", { name: "Tick all" }));
        await waitFor(() => expect(chipNames("PLAT-1")).toEqual(["alpha", "beta", "gamma"]));
        // Every one ticked by hand is the default too.
        fireEvent.click(labelBox("beta"));
        fireEvent.click(labelBox("beta"));
        expect(store.getState().chipLabels).toBeNull();
        // None ticked is kept over a reload.
        fireEvent.click(screen.getByRole("button", { name: "Untick all" }));
        const again = createGraphStore(localStorage);
        showSnapshot(again, JSON.parse(labelled()) as Input);
        expect(again.getState().chipLabels).toEqual(new Set());
    });

    it("follows a refresh: a new label unticked, one that's gone dropped, all gone the default", () => {
        const store = createGraphStore(localStorage);
        const s = store.getState;
        showSnapshot(store, withLabels(["alpha", "beta", "gamma"]));
        // By default a new label shows.
        showSnapshot(store, withLabels(["alpha", "beta", "gamma", "delta"]));
        expect(s().chipLabels).toBeNull();
        s().setChipLabels(["alpha", "beta"]);
        showSnapshot(store, withLabels(["alpha", "beta", "gamma", "delta", "new"]));
        expect(s().chipLabels).toEqual(new Set(["alpha", "beta"]));
        showSnapshot(store, withLabels(["beta", "gamma"]));
        expect(s().chipLabels).toEqual(new Set(["beta"]));
        showSnapshot(store, withLabels(["gamma", "delta"]));
        expect(s().chipLabels).toBeNull();
        // The unticked ones gone, the pick stays one: a label added after it is unticked too.
        s().setChipLabels(["gamma"]);
        showSnapshot(store, withLabels(["gamma"]));
        expect(s().chipLabels).toEqual(new Set(["gamma"]));
        showSnapshot(store, withLabels(["gamma", "new"]));
        expect(s().chipLabels).toEqual(new Set(["gamma"]));
    });

    it("opens beside Card chip by → and steps back one level by ← and Escape, or in its place", async () => {
        render(createElement(App, { engine, fetcher: serve(labelled()) }));
        await waitFor(() => card("PLAT-12"));
        // Room for three: every element is 1200 wide here.
        await withWindowWidth(2800, async () => {
            openCardChip();
            fireEvent.keyDown(labelsRow(), { key: "ArrowRight" });
            const list = screen.getByRole("group", { name: "Labels" });
            expect(labelsRow().getAttribute("aria-expanded")).toBe("true");
            expect(document.activeElement).toBe(within(list).getByRole("textbox", { name: "Search Labels" }));
            fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
            expect(screen.queryByRole("group", { name: "Labels" })).toBeNull();
            expect(document.activeElement).toBe(labelsRow());
            // Escape: the labels, then Card chip, then the menu.
            fireEvent.click(labelsRow());
            act(() => void fireEvent.keyDown(document.activeElement!, { key: "Escape" }));
            expect(screen.queryByRole("group", { name: "Labels" })).toBeNull();
            expect(document.querySelector(".cbm")).not.toBeNull();
            // Another choice closes it.
            fireEvent.click(labelsRow());
            fireEvent.click(screen.getByRole("menuitemradio", { name: "Status" }));
            expect(screen.queryByRole("group", { name: "Labels" })).toBeNull();
            await closeView();
        });
        await withWindowWidth(500, async () => {
            openLabels();
            expect(document.querySelector(".cbm")).toBeNull();
            fireEvent.click(screen.getByRole("button", { name: "Back to Card chip" }));
            await waitFor(() => expect(document.activeElement).toBe(labelsRow()));
        });
    });

    it("goes back to Card chip when a refresh takes every label while the list is open", async () => {
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(labelled()) }));
        await waitFor(() => card("PLAT-12"));
        await withWindowWidth(500, async () => {
            openLabels();
            act(() => putSnapshot(store, withLabels([])));
            await waitFor(() => expect(document.querySelector(".cbm")).not.toBeNull());
            expect(screen.queryByRole("textbox", { name: "Search Labels" })).toBeNull();
            expect(cardChipChoices()).not.toContain("Labels");
        });
    });

    it("places the submenu by layout sizes, whatever the menu's scale as it opens", () => {
        const menu = sized("fm", 400, 320);
        const sub = sized("fm-sub", 0, 320);
        const row = sized("fm-opt", 0, 320);
        menu.append(sub);
        sub.append(row);
        expect(submenuBox(row, "right")).toEqual({ left: 726, right: 1046 });
        expect(submenuBox(row, "left")).toEqual({ left: 74, right: 394 });
        expect(submenuBox(menu, "place")).toBeUndefined();
    });

    it("goes on past the submenu on its own side, else in its place, never back over the menu", () => {
        expect(sideBeyond({ left: 364, right: 684 }, "right", 1154)).toBe("right");
        expect(sideBeyond({ left: 364, right: 684 }, "right", 1000)).toBe("place");
        expect(sideBeyond({ left: 400, right: 720 }, "left", 1100)).toBe("left");
        expect(sideBeyond({ left: 300, right: 620 }, "left", 1100)).toBe("place");
        expect(sideBeyond({ left: 0, right: 320 }, "place", 1100)).toBe("place");
        expect(sideBeyond(undefined, "right", 1100)).toBe("right");
    });
});
