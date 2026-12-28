// @vitest-environment jsdom
// What the side panel shows of a selection (an item's parts, an arrow's links), how an arrow is
// selected and followed, and that nothing on the page edits (#141), in jsdom.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ELK from "elkjs/lib/elk.bundled.js";
import { createElement } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { App } from "../src/page/App.tsx";
import { swatches } from "../src/page/card-chip.ts";
import { facets } from "../src/page/filters.ts";
import { ARROWHEAD, LINE_INSET, trimEnd } from "../src/page/Graph.tsx";
import type { LayoutEngine } from "../src/page/layout.ts";
import { createGraphStore, type GraphStore } from "../src/page/store.ts";
import { analysisOf } from "./helpers.ts";

const other = readFileSync(resolve("fixtures/other/input.json"), "utf8");
const elk = new ELK();
const engine: LayoutEngine = (g) => elk.layout(g);
const serve = (body: string) => (async () => new Response(body, { status: 200 })) as typeof fetch;

beforeAll(() => {
    // What React Flow needs from a browser that jsdom lacks (as in page.test.ts).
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

function panel(): HTMLElement {
    return screen.getByRole("complementary");
}

/** One part of the item's details, by its heading. */
function part(name: string): HTMLElement {
    return within(panel()).getByRole("region", { name });
}

/** A part's value, as text: what's under its heading. */
function valueOf(name: string): string | null {
    return part(name).querySelector("h3")!.nextElementSibling!.textContent;
}

/** The keys of a part's lines. */
function keys(name: string): (string | null)[] {
    return [...part(name).querySelectorAll(".iline .key")].map((k) => k.textContent);
}

/** The page on the `other` fixture, with `id` selected (its ancestors opened). */
async function open(id?: string, text = other): Promise<GraphStore> {
    const store = createGraphStore(localStorage);
    render(createElement(App, { engine, store, fetcher: serve(text) }));
    await waitFor(() => card("PLAT-12"));
    if (id !== undefined) {
        act(() => store.getState().jump(id));
        await waitFor(() => card(id));
    }
    return store;
}

/** The `other` fixture with a field of each kind, PLAT-4 holding some values. */
function withFields(): string {
    const doc = JSON.parse(other) as {
        meta: Record<string, unknown>;
        items: { id: string; fields?: Record<string, unknown> }[];
    };
    doc.meta["fields"] = [
        {
            id: "pri",
            name: "Priority",
            kind: "single",
            options: [
                { id: "hi", name: "High" },
                { id: "lo", name: "Low" },
            ],
        },
        {
            id: "comp",
            name: "Component",
            kind: "multi",
            options: [
                { id: "web", name: "Web" },
                { id: "api", name: "API" },
            ],
        },
        { id: "due", name: "Due", kind: "date" },
        { id: "est", name: "Estimate", kind: "number" },
        { id: "notes", name: "Notes", kind: "text" },
    ];
    doc.items.find((i) => i.id === "PLAT-4")!.fields = { comp: ["web"], est: 2, notes: "hi" };
    return JSON.stringify(doc);
}

/** `other` with PLAT-3 given a URL and a long body. */
function withLongBody(): string {
    const doc = JSON.parse(other) as { items: { id: string; url?: string; body?: string }[] };
    const item = doc.items.find((i) => i.id === "PLAT-3")!;
    item.url = "https://example.com/acme/plat/3";
    item.body = Array.from({ length: 80 }, (_, i) => `Paragraph ${i + 1}.`).join("\n\n");
    return JSON.stringify(doc);
}

/** A colour as jsdom gives it back from an inline style, to compare a hex code with a style (#120). */
function css(color: string): string {
    const el = document.createElement("i");
    el.style.background = color;
    return el.style.background;
}

/** The `other` fixture with fields, Component's options coloured and Priority's not (#120). */
function coloured(): string {
    const doc = JSON.parse(withFields()) as { meta: { fields: { id: string; options?: { color?: string }[] }[] } };
    const comp = doc.meta.fields.find((f) => f.id === "comp")!;
    comp.options![0]!.color = "RED";
    comp.options![1]!.color = "#1a7f37";
    return JSON.stringify(doc);
}

/** A status's card chip colour in an input (#110). */
function statusColour(text: string, id: string): string {
    return swatches(facets(JSON.parse(text) as never).find((f) => f.id === "status")!).find((s) => s.id === id)!.color;
}

describe("an item's details, read only (#141)", () => {
    it("gives every part a heading, in order, under a 'Details' title bar (#82, #92: Milestone)", async () => {
        await open("PLAT-4", withFields());
        expect(within(panel()).getByRole("heading", { level: 2 }).textContent).toBe("Details");
        const parts = [...panel().querySelectorAll(".details > section")].map(
            (sec) => sec.querySelector("h3")?.firstChild?.textContent,
        );
        expect(parts).toEqual([
            "Title",
            "Status",
            "Type",
            "Parent",
            "Priority",
            "Component",
            "Due",
            "Estimate",
            "Notes",
            "Milestone",
            "Labels",
            "Blocked by",
            "Blocks",
            "Children",
            "Body",
        ]);
    });

    it("shows each value as text, None where there's none, and every field", async () => {
        await open("PLAT-4", withFields());
        expect(
            ["Status", "Type", "Priority", "Component", "Due", "Estimate", "Notes"].map((n) => [n, valueOf(n)]),
        ).toEqual([
            ["Status", "In Progress"],
            ["Type", "Story"],
            ["Priority", "None"],
            ["Component", "Web"],
            ["Due", "None"],
            ["Estimate", "2"],
            ["Notes", "hi"],
        ]);
    });

    it("shows a multi-select's values in its options' order, a single select's and a date's", async () => {
        const doc = JSON.parse(withFields()) as { items: { id: string; fields?: Record<string, unknown> }[] };
        doc.items.find((i) => i.id === "PLAT-4")!.fields = { comp: ["api", "web"], pri: "lo", due: "2027-01-31" };
        await open("PLAT-4", JSON.stringify(doc));
        expect([...part("Component").querySelectorAll(".opt-name")].map((o) => o.textContent)).toEqual(["Web", "API"]);
        expect(part("Priority").textContent).toBe("PriorityLow");
        expect(part("Due").textContent).toBe("Due2027-01-31");
    });

    it("says None for a relation with nothing in it, None (top level) with no parent, and Empty with no body", async () => {
        const doc = JSON.parse(other) as { items: { id: string; body?: string }[] };
        delete doc.items.find((i) => i.id === "PLAT-1")!.body;
        await open("PLAT-1", JSON.stringify(doc));
        expect(part("Parent").textContent).toBe("ParentNone (top level)");
        expect(part("Blocked by").textContent).toBe("Blocked by (0)None");
        expect(part("Body").textContent).toBe("BodyEmpty");
        expect(keys("Children")).toEqual(["PLAT-2", "PLAT-3", "PLAT-14"]);
    });

    it("renders the body's Markdown, never its HTML", async () => {
        const doc = JSON.parse(other) as { items: { id: string; body?: string }[] };
        doc.items.find((i) => i.id === "PLAT-3")!.body = 'Some **bold** text <img src="x" alt="no">';
        await open("PLAT-3", JSON.stringify(doc));
        expect(part("Body").querySelector("strong")?.textContent).toBe("bold");
        expect(part("Body").querySelector("img")).toBeNull();
        // Nor is it shown as text.
        expect(valueOf("Body")).not.toContain("<img");
    });

    it("has nothing to edit with: no field, picker or button but the relations' lines and the title bar's", async () => {
        await open("PLAT-3", withFields());
        for (const role of ["textbox", "combobox", "checkbox", "spinbutton", "tab"])
            expect(within(panel()).queryByRole(role)).toBeNull();
        expect(panel().querySelector("input, textarea, select, [contenteditable]")).toBeNull();
        for (const b of panel().querySelectorAll(".details button")) expect(b.classList.contains("iline")).toBe(true);
        expect([...panel().querySelectorAll(".panel-hd button")].map((b) => b.getAttribute("aria-label"))).toEqual([
            "Clear the selection",
            "Collapse the side panel",
        ]);
    });

    it("ignores pending edits a browser saved before the app was read-only", async () => {
        const source = (JSON.parse(other) as { source: { kind: string; name: string } }).source;
        const key = `issue-graph:edits:1:${source.kind}:${source.name}`;
        const saved = JSON.stringify({
            edits: [{ op: { op: "setTitle", item: "PLAT-3", title: "Mine" }, asOf: "2026-12-01T00:00:00Z" }],
            exported: null,
        });
        localStorage.setItem(key, saved);
        const store = await open("PLAT-3");
        expect(analysisOf(store)!.model.input).toEqual(JSON.parse(other));
        expect(document.body.textContent).not.toContain("Mine");
        // Nothing reads the key, or writes it.
        expect(localStorage.getItem(key)).toBe(saved);
    });
});

describe("the panel's colours (#120)", () => {
    it("shows Status after its card chip's colour", async () => {
        const text = coloured();
        await open("PLAT-4", text);
        const chip = card("PLAT-4").querySelector<HTMLElement>(".cchip")!;
        expect(chip.textContent).toBe("In Progress");
        const swatch = part("Status").querySelector<HTMLElement>(".swatch")!;
        expect(swatch.style.background).toBe(css(chip.style.getPropertyValue("--cc")));
        expect(swatch.style.background).toBe(css(statusColour(text, "10001")));
        // None in a category's colours.
        expect(panel().querySelector(".chip.c-active, .c-open, .c-active, .c-closed")).toBeNull();
    });

    it("shows a select field's swatches where its options have colours, and none where not", async () => {
        const doc = JSON.parse(coloured()) as { items: { id: string; fields?: Record<string, unknown> }[] };
        doc.items.find((i) => i.id === "PLAT-4")!.fields = { comp: ["web", "api"], pri: "hi" };
        await open("PLAT-4", JSON.stringify(doc));
        expect([...part("Component").querySelectorAll<HTMLElement>(".swatch")].map((s) => s.style.background)).toEqual([
            css("#cf222e"),
            css("#1a7f37"),
        ]);
        // Priority's options have no colours, nor have Type's.
        expect(part("Priority").textContent).toContain("High");
        expect(part("Priority").querySelector(".swatch")).toBeNull();
        expect(part("Type").querySelector(".swatch")).toBeNull();
    });

    it("lists Parent, Blocked by, Blocks and Children as text, each with its status's small chip at the end", async () => {
        const store = await open("PLAT-3");
        const row = (name: string) => part(name).querySelector("li")!;
        for (const [name, id, title] of [
            ["Parent", "PLAT-1", "Self-service onboarding"],
            ["Blocked by", "PLAT-2", "Sign-up flow"],
        ] as const) {
            const li = row(name);
            const line = li.querySelector<HTMLElement>(".iline")!;
            expect(line.querySelector(".key")?.textContent).toBe(id);
            expect(line.querySelector(".ti")?.textContent).toBe(title);
            // The line, then the status's chip, in its card chip's colours, and nothing more.
            expect([...li.children].map((c) => c.matches(".iline") || c.matches(".schip") || c.tagName)).toEqual([
                true,
                true,
            ]);
            const chip = li.querySelector<HTMLElement>(".schip")!;
            const cardChip = card(id).querySelector<HTMLElement>(".cchip")!;
            expect(chip.textContent).toBe(cardChip.textContent);
            expect(chip.style.getPropertyValue("--cc")).toBe(cardChip.style.getPropertyValue("--cc"));
            expect(chip.style.getPropertyValue("--ct")).toBe(cardChip.style.getPropertyValue("--ct"));
        }
        // No pill and no category's colours left in the details.
        expect(panel().querySelector(".ichip, .c-open, .c-active, .c-closed")).toBeNull();
        // A click on the line jumps to the item.
        fireEvent.click(row("Parent").querySelector(".iline")!);
        expect(store.getState().selected).toBe("PLAT-1");
        await waitFor(() => expect(keys("Children")).toEqual(["PLAT-2", "PLAT-3", "PLAT-14"]));
        const blocks = part("Blocks");
        expect(blocks.querySelector(".iline .key")?.textContent).toBe("PLAT-12");
        expect(blocks.querySelector(".schip")).not.toBeNull();
    });
});

describe("the details' link and scroll (#57)", () => {
    const style = document.createElement("style");
    beforeAll(() => {
        style.textContent = readFileSync(resolve("src/page/style.css"), "utf8");
        document.head.append(style);
    });
    afterAll(() => style.remove());

    it("puts the link at the source at the top of the details, above Title, and the body has no scroll box of its own", async () => {
        await open("PLAT-3", withLongBody());
        const details = panel().querySelector(".details")!;
        const link = within(panel()).getByRole("link", { name: "Open PLAT-3 at the source ↗" });
        expect(link.getAttribute("href")).toBe("https://example.com/acme/plat/3");
        // The details' first line, above Title, inside the body that scrolls (#120); not in the
        // title bar, which holds the heading and × alone.
        const bar = panel().querySelector<HTMLElement>(".panel-hd")!;
        expect(bar.contains(link)).toBe(false);
        expect(
            within(bar)
                .getAllByRole("heading")
                .map((h) => h.textContent),
        ).toEqual(["Details"]);
        expect(within(bar).queryByRole("link")).toBeNull();
        expect(details.firstElementChild).toBe(link);
        expect(link.nextElementSibling?.getAttribute("aria-label")).toBe("Title");
        expect(panel().querySelector(".panel-body")!.contains(link)).toBe(true);
        const md = details.querySelector(".md")!;
        expect(link.compareDocumentPosition(md) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(md.querySelectorAll("p")).toHaveLength(80);
        // The body grows to its full height; only the panel's body scrolls.
        expect(getComputedStyle(md).overflow).not.toMatch(/auto|scroll|hidden/);
        expect(getComputedStyle(md).maxHeight).toMatch(/^(none|)$/);
        expect(getComputedStyle(panel().querySelector(".panel-body")!).overflow).toBe("auto");
    });

    it("cuts no option's name: a long one wraps", async () => {
        await open("PLAT-4", withFields());
        const name = getComputedStyle(part("Component").querySelector(".opt-name .nm")!);
        expect(name.whiteSpace).not.toBe("nowrap");
        expect(name.overflow).not.toBe("hidden");
    });
});

/** An arrow's hit area on the graph, by its edge id (`source->target`). */
function arrow(id: string): Element {
    const el = document.querySelector(`[data-edge="${id}"] .link-hit`);
    if (el === null) throw new Error(`no arrow ${id}`);
    return el;
}

/** An arrow's tooltip. */
function tip(id: string): string | null | undefined {
    return arrow(id).parentElement!.querySelector("title")?.textContent;
}

/** The links the panel lists for a selected arrow. */
function links(): (string | null)[] {
    return [...panel().querySelectorAll(".arrow-details .lines:not(.muted) li")].map((l) => l.textContent);
}

function pressKey(key: string, more: { ctrlKey?: boolean } = {}) {
    act(() => {
        fireEvent.keyDown(document.body, { key, ...more });
    });
}

describe("arrows: select and follow (#31)", () => {
    it("selects an arrow on a click, shows its link in the panel, and clears it with Escape", async () => {
        const store = await open();
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(document.querySelector('[data-edge="PLAT-1->PLAT-12"].sel')).not.toBeNull());
        // The heading stays "Details" (#141); the link is the body's.
        expect(within(panel()).getByRole("heading", { level: 2 }).textContent).toBe("Details");
        expect(links()).toEqual(["PLAT-1 blocks PLAT-12"]);
        expect(card("PLAT-1").classList.contains("arrow-end")).toBe(true);
        expect(card("PLAT-12").classList.contains("arrow-end")).toBe(true);
        // Nothing else changes: no card takes the selected state.
        expect(document.querySelectorAll(".m-selected")).toHaveLength(0);
        expect(store.getState().selected).toBeNull();

        pressKey("Escape");
        await waitFor(() => expect(document.querySelector(".link.sel")).toBeNull());
        expect(store.getState().arrow).toBeNull();
        expect(card("PLAT-1").classList.contains("arrow-end")).toBe(false);
    });

    it("trades places with a card's selection, and a second click clears it", async () => {
        const store = await open();
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(store.getState().arrow?.id).toBe("PLAT-1->PLAT-12"));
        fireEvent.click(within(card("PLAT-1")).getByRole("button", { name: /^PLAT-1 / }));
        expect(store.getState().arrow).toBeNull();
        expect(store.getState().selected).toBe("PLAT-1");
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(store.getState().arrow?.id).toBe("PLAT-1->PLAT-12"));
        expect(store.getState().selected).toBeNull();
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        expect(store.getState().arrow).toBeNull();
    });

    it("brings either end into view from the panel's chips, keeping the arrow selected", async () => {
        const store = await open();
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(links()).toEqual(["PLAT-1 blocks PLAT-12"]));
        const seq = store.getState().focus.seq;
        fireEvent.click(within(panel()).getByRole("button", { name: "PLAT-12" }));
        expect(store.getState().focus).toMatchObject({ id: "PLAT-12", mode: "centre", seq: seq + 1 });
        expect(store.getState().arrow?.id).toBe("PLAT-1->PLAT-12");
        expect(store.getState().selected).toBeNull();
    });

    it("selects a merged arrow, listing its links and the closed boxes its ends are inside", async () => {
        const store = await open();
        act(() => store.getState().toggle("PLAT-1"));
        // PLAT-7 → PLAT-10 is drawn from PLAT-2 (closed) to PLAT-3 (closed), merged with PLAT-2 → PLAT-3.
        await waitFor(() => arrow("PLAT-2->PLAT-3"));
        fireEvent.click(arrow("PLAT-2->PLAT-3"));
        await waitFor(() => expect(store.getState().arrow?.links).toHaveLength(2));
        expect(within(panel()).getByText(/One arrow for 2 links between PLAT-2 and PLAT-3/)).toBeTruthy();
        expect(links()).toEqual(["PLAT-2 blocks PLAT-3", "PLAT-7 blocks PLAT-10"]);
        expect(within(panel()).getByText(/PLAT-7 is inside PLAT-2, drawn closed/)).toBeTruthy();
        expect(within(panel()).getByText(/PLAT-10 is inside PLAT-3, drawn closed/)).toBeTruthy();
    });

    it("says each link it stands for in its tooltip, a line each for a merged one", async () => {
        const store = await open();
        expect(tip("PLAT-1->PLAT-12")).toBe("PLAT-1 blocks PLAT-12");
        act(() => store.getState().toggle("PLAT-1"));
        await waitFor(() => arrow("PLAT-2->PLAT-3"));
        expect(tip("PLAT-2->PLAT-3")).toBe("PLAT-2 blocks PLAT-3\nPLAT-7 blocks PLAT-10");
    });

    it("lists the real link of an arrow drawn to a closed box", async () => {
        const store = await open();
        act(() => {
            for (const id of ["PLAT-1", "PLAT-2", "PLAT-4"]) store.getState().toggle(id);
        });
        await waitFor(() => arrow("PLAT-7->PLAT-3"));
        fireEvent.click(arrow("PLAT-7->PLAT-3"));
        await waitFor(() => expect(links()).toEqual(["PLAT-7 blocks PLAT-10"]));
        expect(within(panel()).getByText(/PLAT-10 is inside PLAT-3, drawn closed/)).toBeTruthy();
    });

    it("follows its link as boxes open and close round it, a collapsed panel staying so", async () => {
        const store = await open();
        act(() => store.getState().toggle("PLAT-1"));
        await waitFor(() => arrow("PLAT-2->PLAT-3"));
        fireEvent.click(arrow("PLAT-2->PLAT-3"));
        await waitFor(() => expect(store.getState().arrow?.links).toHaveLength(2));
        fireEvent.click(within(panel()).getByRole("button", { name: "Collapse the side panel" }));
        // With PLAT-2 open, PLAT-7's link is drawn from PLAT-4 apart: the selection keeps the first link.
        act(() => store.getState().toggle("PLAT-2"));
        await waitFor(() => expect(store.getState().arrow?.links).toEqual([{ blocker: "PLAT-2", item: "PLAT-3" }]));
        expect(store.getState().arrow?.id).toBe("PLAT-2->PLAT-3");
        act(() => store.getState().toggle("PLAT-2"));
        await waitFor(() => expect(store.getState().arrow?.links).toHaveLength(2));
        expect(store.getState().dockCollapsed).toBe(true);
        // Closing PLAT-1 hides both ends inside one box: the arrow goes, and so does the selection.
        act(() => store.getState().toggle("PLAT-1"));
        await waitFor(() => expect(store.getState().arrow).toBeNull());
    });
});

describe("the graph is read only (#141)", () => {
    const style = document.createElement("style");
    beforeAll(() => {
        style.textContent = readFileSync(resolve("src/page/style.css"), "utf8");
        document.head.append(style);
    });
    afterAll(() => style.remove());

    it("keeps a selected arrow through Delete, Backspace and Ctrl+Z, with no control to remove or move it", async () => {
        const store = await open();
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(store.getState().arrow?.id).toBe("PLAT-1->PLAT-12"));
        const input = analysisOf(store)!.model.input;
        pressKey("Delete");
        pressKey("Backspace");
        pressKey("z", { ctrlKey: true });
        expect(analysisOf(store)!.model.input).toBe(input);
        expect(store.getState().arrow?.id).toBe("PLAT-1->PLAT-12");
        expect(document.querySelector(".react-flow__edgeupdater")).toBeNull();
        expect(panel().querySelectorAll(".details button")).toHaveLength(0);
    });

    it("gives every arrow a hit area that takes the pointer, wider than its line", async () => {
        await open();
        const hit = arrow("PLAT-1->PLAT-12");
        for (let el: Element | null = hit; el !== null; el = el.parentElement)
            expect(getComputedStyle(el).pointerEvents).not.toBe("none");
        // A transparent stroke still takes the pointer; no stroke at all wouldn't.
        const drawn = getComputedStyle(hit);
        expect(drawn.getPropertyValue("stroke")).toBe("rgba(0, 0, 0, 0)");
        expect(drawn.getPropertyValue("stroke-width")).toContain("14px");
    });

    it("starts no link from a card or a box: its handles are hidden, take no pointer and connect nothing", async () => {
        const store = await open();
        act(() => store.getState().toggle("PLAT-1"));
        await waitFor(() => card("PLAT-2"));
        const handles = [...document.querySelectorAll<HTMLElement>(".react-flow__handle")];
        expect(handles.length).toBeGreaterThan(4);
        for (const h of handles) {
            expect(h.classList.contains("connectable")).toBe(false);
            expect(getComputedStyle(h).pointerEvents).toBe("none");
            expect(getComputedStyle(h).opacity).toBe("0");
        }
        const from = card("PLAT-12").querySelector(".react-flow__handle.source")!;
        const to = card("PLAT-2").querySelector(".react-flow__handle.target")!;
        document.elementFromPoint = () => to;
        fireEvent.mouseDown(from, { button: 0, clientX: 0, clientY: 0 });
        fireEvent.mouseMove(document, { clientX: 40, clientY: 40 });
        expect(document.querySelector(".react-flow__connection")).toBeNull();
        fireEvent.mouseUp(document, { clientX: 40, clientY: 40 });
        expect(analysisOf(store)!.model.input).toEqual(JSON.parse(other));
    });
});

describe("arrowheads keep one size (#59)", () => {
    it("sizes every marker in user space, the same size, not by the line's stroke", async () => {
        const store = await open();
        const markers = [...document.querySelectorAll("marker")];
        expect(markers.map((m) => m.id).toSorted()).toEqual(["ig-arrow-hover", "ig-arrow-plain", "ig-arrow-sel"]);
        for (const m of markers) {
            expect(m.getAttribute("markerUnits")).toBe("userSpaceOnUse");
            expect(Number(m.getAttribute("markerWidth"))).toBe(ARROWHEAD);
            expect(Number(m.getAttribute("markerHeight"))).toBe(ARROWHEAD);
        }
        // A selected arrow uses the same head, its line ending inside it.
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(store.getState().arrow?.id).toBe("PLAT-1->PLAT-12"));
        const g = document.querySelector('[data-edge="PLAT-1->PLAT-12"]');
        const line = g?.querySelector(".link-line");
        expect(line?.getAttribute("marker-end")).toBe("url(#ig-arrow-sel)");
        const hit = g?.querySelector(".link-hit")?.getAttribute("d");
        expect(line?.getAttribute("d")).not.toBe(hit);
    });

    it("trims a route's last segment, never past its start", () => {
        const route = [
            { x: 0, y: 0 },
            { x: 0, y: 20 },
            { x: 30, y: 20 },
        ];
        expect(trimEnd(route, LINE_INSET)).toEqual([
            { x: 0, y: 0 },
            { x: 0, y: 20 },
            { x: 30 - LINE_INSET, y: 20 },
        ]);
        expect(trimEnd(route.slice(0, 2), 50)).toEqual([
            { x: 0, y: 0 },
            { x: 0, y: 0 },
        ]);
        expect(trimEnd([{ x: 1, y: 1 }], 5)).toEqual([{ x: 1, y: 1 }]);
    });
});

describe("a hovered arrow's head (#63)", () => {
    it("colours a hovered arrow's head with its line, and puts it back on leaving", async () => {
        await open();
        const g = document.querySelector('[data-edge="PLAT-1->PLAT-12"]')!;
        const line = g.querySelector(".link-line")!;
        const before = line.getAttribute("marker-end");
        expect(before).not.toBe("url(#ig-arrow-hover)");
        fireEvent.mouseEnter(g);
        await waitFor(() => expect(line.getAttribute("marker-end")).toBe("url(#ig-arrow-hover)"));
        expect(g.classList.contains("hover")).toBe(true);
        expect(document.querySelector("#ig-arrow-hover")?.classList.contains("m-hover")).toBe(true);
        fireEvent.mouseLeave(g);
        await waitFor(() => expect(line.getAttribute("marker-end")).toBe(before));
        expect(g.classList.contains("hover")).toBe(false);
    });

    it("keeps the selected arrow's head when it's hovered", async () => {
        await open();
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(document.querySelector('[data-edge="PLAT-1->PLAT-12"].sel')).not.toBeNull());
        const g = document.querySelector('[data-edge="PLAT-1->PLAT-12"]')!;
        fireEvent.mouseEnter(g);
        expect(g.querySelector(".link-line")?.getAttribute("marker-end")).toBe("url(#ig-arrow-sel)");
    });
});
