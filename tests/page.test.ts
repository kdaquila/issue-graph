// @vitest-environment jsdom
// The page's components in jsdom: loading (and refusing) an input, opening and closing a box, the
// trace, Escape, and what's remembered per source. Layout runs on ELK itself, without a worker.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ELK from "elkjs/lib/elk.bundled.js";
import { createElement } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App } from "../src/page/App.tsx";
import type { LayoutEngine } from "../src/page/layout.ts";
import { loadInput, readInput } from "../src/page/load.ts";
import { createGraphStore } from "../src/page/store.ts";

// jsdom gives this file a URL that isn't a path, so read from the folder the tests run in.
const other = readFileSync(resolve("fixtures/other/input.json"), "utf8");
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
            const entry = { target, contentRect: { width: 1200, height: 800 } } as unknown as ResizeObserverEntry;
            this.callback([entry], this as unknown as ResizeObserver);
        }
        unobserve() {}
        disconnect() {}
    } as unknown as typeof ResizeObserver;
    globalThis.DOMMatrixReadOnly ??= class {
        m22 = 1;
    } as unknown as typeof DOMMatrixReadOnly;
    // jsdom lays nothing out; give the graph's pane a size, so the minimap has one to scale by.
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

function card(id: string): HTMLElement {
    const el = document.querySelector<HTMLElement>(`[data-item="${id}"]`);
    if (el === null) throw new Error(`no node ${id}`);
    return el;
}

describe("loading", () => {
    it("loads from the local server, and says when there's no file", async () => {
        expect(((await loadInput(serve(other))) as { state: string }).state).toBe("ready");
        expect(await loadInput(serve("", 404))).toEqual({ state: "missing" });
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

    it("says there's no input yet when the server has none", async () => {
        render(createElement(App, { engine, fetcher: serve("", 404) }));
        await screen.findByText(/no/, { selector: "p" });
        expect(screen.getByRole("button", { name: "Paste…" })).toBeTruthy();
    });

    it("warns when the data is more than a day old", async () => {
        const asOf = (JSON.parse(other) as { source: { asOf: string } }).source.asOf;
        render(createElement(App, { engine, fetcher: serve(other), now: () => Date.parse(asOf) + 30 * 3600 * 1000 }));
        expect(await screen.findByText(/more than a day old/)).toBeTruthy();
    });
});

describe("the graph", () => {
    it("opens collapsed to the top level, opens and closes a box, and remembers it per source", async () => {
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        expect(document.querySelector('[data-item="PLAT-2"]')).toBeNull();

        fireEvent.click(screen.getByRole("button", { name: /^Open PLAT-1 / }));
        await waitFor(() => card("PLAT-2"));
        expect(card("PLAT-1").classList.contains("box")).toBe(true);
        expect(document.querySelector('[data-item="PLAT-6"]')).toBeNull();
        expect(localStorage.length).toBe(1);

        // A fresh page on the same source opens the same boxes.
        cleanup();
        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(other) }));
        await waitFor(() => card("PLAT-2"));

        fireEvent.click(screen.getByRole("button", { name: "Close PLAT-1" }));
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-2"]')).toBeNull());
        fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
        await waitFor(() => card("PLAT-9"));
        fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-14"]')).toBeNull());
    });

    it("traces a click, shows the item in the panel, and Escape clears it", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
        await waitFor(() => expect(card("PLAT-12").classList.contains("m-selected")).toBe(true));
        expect(card("PLAT-1").classList.contains("m-up")).toBe(true);
        const panel = screen.getByRole("complementary");
        expect(within(panel).getByRole("heading", { name: "PLAT-12 Billing" })).toBeTruthy();
        expect(within(panel).getByText("Blocked by")).toBeTruthy();

        act(() => {
            fireEvent.keyDown(window, { key: "Escape" });
        });
        await waitFor(() => expect(card("PLAT-12").classList.contains("m-selected")).toBe(false));
        expect(within(screen.getByRole("complementary")).getByRole("heading", { name: "Overview" })).toBeTruthy();
    });

    it("jumps to a search match, opening its ancestors", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const box = screen.getByRole("combobox", { name: /Search/ });
        fireEvent.change(box, { target: { value: "Queue" } });
        expect(screen.getByRole("option", { name: /PLAT-9/ })).toBeTruthy();
        fireEvent.keyDown(box, { key: "Enter" });
        await waitFor(() => expect(card("PLAT-9").classList.contains("m-selected")).toBe(true));
        expect(card("PLAT-6").classList.contains("box")).toBe(true);
        expect(within(screen.getByRole("complementary")).getByText("Under:")).toBeTruthy();
    });

    it("keeps a pasted input when the server answers after it", async () => {
        const later = Promise.withResolvers<Response>();
        const slow = (() => later.promise) as typeof fetch;
        render(createElement(App, { engine, fetcher: slow }));
        fireEvent.click(await screen.findByRole("button", { name: "Paste…" }));
        fireEvent.change(screen.getByRole("textbox", { name: "The input's JSON" }), { target: { value: other } });
        fireEvent.click(screen.getByRole("button", { name: "Load" }));
        await waitFor(() => card("PLAT-1"));
        await act(async () => later.resolve(new Response("", { status: 404 })));
        expect(screen.getByText(/pasted text/)).toBeTruthy();
        expect(screen.queryByText(/no .*input\.json/)).toBeNull();
    });

    it("reads a pasted input", async () => {
        render(createElement(App, { engine, fetcher: serve("", 404) }));
        fireEvent.click(await screen.findByRole("button", { name: "Paste…" }));
        fireEvent.change(screen.getByRole("textbox", { name: "The input's JSON" }), { target: { value: other } });
        fireEvent.click(screen.getByRole("button", { name: "Load" }));
        await waitFor(() => card("PLAT-1"));
        expect(screen.getByText(/pasted text/)).toBeTruthy();
        expect(readInput(other).state).toBe("ready");
    });
});
