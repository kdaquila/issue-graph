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
import { otherWithFields } from "./helpers.ts";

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

    it("shows each card's status as its plain name, coloured by category, and a parent's leaves by status", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        expect(within(card("PLAT-1")).getByText("In Progress").classList.contains("chip")).toBe(true);
        expect(card("PLAT-1").classList.contains("c-active")).toBe(true);
        expect(within(card("PLAT-12")).getByText("To Do")).toBeTruthy();
        expect(card("PLAT-12").classList.contains("c-open")).toBe(true);
        expect(within(card("PLAT-1")).getByRole("img").getAttribute("aria-label")).toBe(
            "Leaves: 3 To Do, 1 In Progress, 2 Done, 1 Won't Do",
        );
        // The overview counts every item by status; no Ready, In flight or holding-up sections.
        const panel = screen.getByRole("complementary");
        expect(within(panel).getByText("To Do 6")).toBeTruthy();
        expect(within(panel).queryByText("Ready")).toBeNull();
        expect(within(panel).queryByText("In flight")).toBeNull();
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

    it("jumps to a search match, opening its ancestors", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        const box = screen.getByRole("combobox", { name: /Search/ });
        type(box, "Queue");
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

/** The filters' names, in the order the toolbar shows them. */
function filterNames(): string[] {
    return [...document.querySelectorAll("[data-facet] label")].map((l) => l.textContent ?? "");
}

/** The ranges' names, in order. */
function rangeNames(): string[] {
    return [...document.querySelectorAll("[data-range]")].map((r) => r.getAttribute("aria-label") ?? "");
}

function facetBox(facet: string): HTMLElement {
    const el = document.querySelector<HTMLElement>(`[data-facet="${facet}"]`);
    if (el === null) throw new Error(`no filter ${facet}`);
    return within(el).getByRole("combobox");
}

/**
 * Types into a combobox as a person would: focused first, since MUI's Autocomplete puts back an
 * unfocused field's text (#394).
 */
function type(box: HTMLElement, text: string): void {
    act(() => box.focus());
    fireEvent.change(box, { target: { value: text } });
}

/** Types into a filter and picks the first option that matches. */
function pick(facet: string, text: string): void {
    const box = facetBox(facet);
    type(box, text);
    fireEvent.keyDown(box, { key: "Enter" });
}

describe("the filters", () => {
    it("are built from each input's metadata", async () => {
        render(createElement(App, { engine, fetcher: serve(sample) }));
        await waitFor(() => expect(filterNames().length).toBeGreaterThan(0));
        expect(filterNames()).toEqual([
            "Under",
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
        expect(filterNames()).toEqual(["Under", "Type", "Status", "Milestone", "Labels", "Assignees", "Author"]);
        cleanup();

        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        expect(filterNames()).toEqual([
            "Under",
            "Type",
            "Status",
            "Team",
            "Platforms",
            "Milestone",
            "Labels",
            "Assignees",
            "Author",
        ]);
        expect(rangeNames()).toEqual(["Story points range"]);
        cleanup();

        render(createElement(App, { engine, fetcher: serve(sample) }));
        await waitFor(() => expect(rangeNames().length).toBeGreaterThan(0));
        expect(rangeNames()).toEqual(["Start date range", "Target date range", "Estimate range"]);
        expect(screen.getByLabelText("Target date from").getAttribute("type")).toBe("date");
    });

    it("find the items without a value with No …", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        pick("milestone", "No Milestone");
        await waitFor(() => expect(screen.getByText("10 of 11 match")).toBeTruthy());
        expect(document.querySelector('[data-facet="milestone"] .pick')?.textContent).toContain("No Milestone");
    });

    it("keep a range, either end open, cleared by its ×, and saved across a reload", async () => {
        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        fireEvent.change(screen.getByLabelText("Story points from"), { target: { value: "2" } });
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull());
        expect(screen.getByText("1 of 11 match")).toBeTruthy();
        cleanup();

        render(createElement(App, { engine, store: createGraphStore(localStorage), fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-1"));
        expect((screen.getByLabelText("Story points from") as HTMLInputElement).value).toBe("2");
        expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Clear Story points range" }));
        await waitFor(() => card("PLAT-12"));
        expect((screen.getByLabelText("Story points from") as HTMLInputElement).value).toBe("");
    });

    it("hide what they don't keep, count the matches in a closed box, and stay one line", async () => {
        render(createElement(App, { engine, fetcher: serve(fielded) }));
        await waitFor(() => card("PLAT-12"));
        pick("assignees", "Grace");
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull());
        expect(within(card("PLAT-1")).getByText("1 match")).toBeTruthy();
        expect(card("PLAT-1").classList.contains("ctx")).toBe(true);
        expect(screen.getByText("1 of 11 match")).toBeTruthy();

        pick("status", "To Do");
        pick("status", "In Progress");
        expect(within(document.querySelector<HTMLElement>('[data-facet="status"]')!).getByText("+1")).toBeTruthy();

        fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
        await waitFor(() => card("PLAT-12"));
    });

    it("keep a parent's subtree under Under, opening it", async () => {
        render(createElement(App, { engine, fetcher: serve(other) }));
        await waitFor(() => card("PLAT-12"));
        pick("under", "Email verification");
        await waitFor(() => card("PLAT-7"));
        expect(card("PLAT-4").classList.contains("box")).toBe(true);
        expect(card("PLAT-1").classList.contains("ctx")).toBe(true);
        expect(document.querySelector('[data-item="PLAT-12"]')).toBeNull();
        expect(document.querySelector('[data-item="PLAT-14"]')).toBeNull();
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
        expect(
            within(document.querySelector<HTMLElement>('[data-facet="field:cf-team"]')!).getByText("Growth"),
        ).toBeTruthy();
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
        const box = screen.getByRole("combobox", { name: /Search/ });
        type(box, "PLAT-13");
        fireEvent.keyDown(box, { key: "Enter" });
        await waitFor(() => expect(card("PLAT-13").classList.contains("m-selected")).toBe(true));
        expect(screen.getByText(/Filters cleared to show PLAT-13/)).toBeTruthy();
    });
});
