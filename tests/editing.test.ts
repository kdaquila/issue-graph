// @vitest-environment jsdom
// Editing in the page (#361), in jsdom: each editor (title, body, blockers, parent, a new item),
// undo and redo, the errors that block export, the export itself (validated against the generated
// changeset.schema.json), clearing and discarding, and the edits kept per source across a reload.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ELK from "elkjs/lib/elk.bundled.js";
import { createElement } from "react";
import { Value } from "typebox/value";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { StoreApi } from "zustand";
import { validateChangeset } from "../src/core/validate.ts";
import { App } from "../src/page/App.tsx";
import { editsKey } from "../src/page/edit-slice.ts";
import type { LayoutEngine } from "../src/page/layout.ts";
import { createGraphStore, type GraphState } from "../src/page/store.ts";

const other = readFileSync(resolve("fixtures/other/input.json"), "utf8");
const schema = JSON.parse(readFileSync(resolve("schema/changeset.schema.json"), "utf8")) as Record<string, unknown>;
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
            const entry = { target, contentRect: { width: 1200, height: 800 } } as unknown as ResizeObserverEntry;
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

/** The page on the `other` fixture, with `id` selected (its ancestors opened). */
async function open(id?: string, text = other): Promise<StoreApi<GraphState>> {
    const store = createGraphStore(localStorage);
    render(createElement(App, { engine, store, fetcher: serve(text) }));
    await waitFor(() => card("PLAT-12"));
    if (id !== undefined) {
        act(() => store.getState().jump(id));
        await waitFor(() => card(id));
    }
    return store;
}

function changes(): string {
    return screen.getByRole("button", { name: /^Changes \(\d+\)/, hidden: false }).textContent ?? "";
}

function pick(name: string | RegExp, query: string) {
    const box = within(panel()).getByRole("combobox", { name });
    // Focused first, as a person would: MUI's Autocomplete puts back an unfocused field's text (#394).
    act(() => box.focus());
    fireEvent.change(box, { target: { value: query } });
    fireEvent.keyDown(box, { key: "Enter" });
}

describe("the editors", () => {
    it("edits the title in place, refusing an empty one; Escape cancels without clearing the selection", async () => {
        const store = await open("PLAT-3");
        fireEvent.click(within(panel()).getByRole("button", { name: "Edit the title" }));
        const field = within(panel()).getByRole("textbox", { name: "Title" });
        fireEvent.change(field, { target: { value: "   " } });
        expect(within(panel()).getByRole("alert").textContent).toMatch(/can't be empty/);
        fireEvent.keyDown(field, { key: "Enter" });
        expect(store.getState().edits).toEqual([]);

        fireEvent.change(field, { target: { value: "Account settings page" } });
        fireEvent.keyDown(field, { key: "Enter" });
        await waitFor(() => expect(within(card("PLAT-3")).getByText("Edited")).toBeTruthy());
        expect(card("PLAT-3").textContent).toMatch(/Account settings page/);
        expect(store.getState().ops).toEqual([
            {
                op: "setTitle",
                item: "PLAT-3",
                title: "Account settings page",
                base: { title: "Account settings" },
                updatedAt: null,
            },
        ]);

        fireEvent.click(within(panel()).getByRole("button", { name: "Edit the title" }));
        fireEvent.keyDown(within(panel()).getByRole("textbox", { name: "Title" }), { key: "Escape" });
        expect(store.getState().selected).toBe("PLAT-3");
        expect(store.getState().edits).toHaveLength(1);
    });

    it("edits the body as Markdown, previews it without HTML, and saves it", async () => {
        const store = await open("PLAT-3");
        fireEvent.click(within(panel()).getByRole("button", { name: "Edit the body" }));
        fireEvent.change(within(panel()).getByRole("textbox", { name: "Body (Markdown)" }), {
            target: { value: "## Goal\n\nA **bold** move. <img src=x onerror=alert(1)><script>alert(1)</script>\n" },
        });
        fireEvent.click(within(panel()).getByRole("tab", { name: "Preview" }));
        const md = panel().querySelector(".md");
        expect(md?.querySelector("h2")?.textContent).toBe("Goal");
        expect(md?.querySelector("strong")?.textContent).toBe("bold");
        expect(md?.querySelector("img, script")).toBeNull();
        fireEvent.click(within(panel()).getByRole("button", { name: "Save body" }));
        expect(store.getState().ops[0]).toMatchObject({ op: "setBody", item: "PLAT-3", base: { body: null } });
        expect(panel().querySelector(".md h2")?.textContent).toBe("Goal");
    });

    it("adds a blocker through the picker and removes one with ×, marking the links on the graph", async () => {
        const store = await open("PLAT-13");
        pick("Add a blocker", "Welcome");
        await waitFor(() => expect(store.getState().ops).toHaveLength(1));
        expect(store.getState().ops[0]).toMatchObject({ op: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" });
        await waitFor(() => expect(document.querySelector(".link.added")).not.toBeNull());

        act(() => store.getState().jump("PLAT-12"));
        await waitFor(() =>
            within(panel()).getByRole("button", { name: /Remove the link: PLAT-1 no longer blocks PLAT-12/ }),
        );
        fireEvent.click(within(panel()).getByRole("button", { name: /Remove the link: PLAT-1 no longer blocks/ }));
        expect(store.getState().ops[1]).toMatchObject({ op: "removeBlocker", item: "PLAT-12", blocker: "PLAT-1" });
        await waitFor(() => expect(document.querySelector(".link.removed")).not.toBeNull());
    });

    it("shows a blocker that would close a loop disabled, with the drag's reason, and adds nothing (#2)", async () => {
        const store = await open("PLAT-1");
        const box = within(panel()).getByRole("combobox", { name: "Add a blocker" });
        act(() => box.focus());
        fireEvent.change(box, { target: { value: "PLAT-13" } });
        const list = await screen.findByRole("listbox", { name: "Add a blocker: matches" });
        const option = within(list)
            .getAllByRole("option")
            .find((o) => o.querySelector(".key")?.textContent === "PLAT-13");
        expect(option?.getAttribute("aria-disabled")).toBe("true");
        // The same words a drop of PLAT-13 on PLAT-1 gets.
        const why = store.getState().link("PLAT-13", "PLAT-1");
        expect(why).toMatch(/Not linked: .*wait on each other/);
        expect(option?.querySelector(".why")?.textContent).toBe(why);
        fireEvent.keyDown(box, { key: "Enter" });
        if (option !== undefined) fireEvent.click(option);
        expect(store.getState().ops).toEqual([]);
        expect(store.getState().past).toEqual([]);
    });

    it("offers the item itself disabled, saying it can't block itself (#2)", async () => {
        await open("PLAT-13");
        const box = within(panel()).getByRole("combobox", { name: "Add a blocker" });
        act(() => box.focus());
        fireEvent.change(box, { target: { value: "PLAT-13" } });
        const list = await screen.findByRole("listbox", { name: "Add a blocker: matches" });
        const self = within(list)
            .getAllByRole("option")
            .find((o) => o.querySelector(".key")?.textContent === "PLAT-13");
        expect(self?.getAttribute("aria-disabled")).toBe("true");
        expect(self?.querySelector(".why")?.textContent).toMatch(/can't block itself/);
    });

    it("says why, under the picker, when a pick is refused all the same (#2)", async () => {
        const store = await open("PLAT-13");
        // Were an option to slip through as allowed, the pick still goes through link, as a drop does.
        act(() => store.setState({ linkRefused: () => null }));
        pick("Add a blocker", "PLAT-13");
        await waitFor(() => expect(within(panel()).getByRole("status").textContent).toMatch(/can't block itself/));
        expect(store.getState().ops).toEqual([]);
        pick("Add a blocker", "Welcome");
        await waitFor(() => expect(store.getState().ops).toHaveLength(1));
        expect(within(panel()).queryByRole("status")).toBeNull();
    });

    it("changes the parent through the picker, and moves an item to the top level", async () => {
        const store = await open("PLAT-14");
        fireEvent.click(within(panel()).getByRole("button", { name: "Change parent" }));
        pick("New parent", "Billing");
        expect(store.getState().ops[0]).toMatchObject({ op: "setParent", item: "PLAT-14", parent: "PLAT-12" });
        await waitFor(() => expect(within(panel()).getByText("Under:").parentElement?.textContent).toMatch(/PLAT-12/));
        fireEvent.click(within(panel()).getByRole("button", { name: "Move to the top level" }));
        expect(store.getState().ops[0]).toMatchObject({ op: "setParent", parent: null, base: { parent: "PLAT-1" } });
        await waitFor(() => expect(card("PLAT-14").parentElement?.closest("[data-item]")).toBeNull());
    });

    it("creates a new item under the selection, as one step to undo", async () => {
        const store = await open("PLAT-12");
        fireEvent.click(screen.getByRole("button", { name: "New item…" }));
        const dialog = screen.getByRole("dialog", { name: "New item" });
        expect(within(dialog).getByRole("button", { name: "Create" }).hasAttribute("disabled")).toBe(true);
        fireEvent.change(within(dialog).getByRole("textbox", { name: "Title" }), { target: { value: "Card details" } });
        fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
        await waitFor(() => card("new:1"));
        expect(within(card("new:1")).getByText("New")).toBeTruthy();
        expect(store.getState().selected).toBe("new:1");
        expect(store.getState().ops).toEqual([
            { op: "create", ref: "new:1", title: "Card details", body: "" },
            { op: "setParent", item: "new:1", parent: "PLAT-12", base: { parent: null }, updatedAt: null },
        ]);
        fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[0]!);
        expect(store.getState().ops).toEqual([]);
        expect(store.getState().selected).toBeNull();
    });

    it("starts a new item's body from the profile's", async () => {
        const doc = JSON.parse(other) as Record<string, unknown>;
        doc["profile"] = { newItemBody: "## Goal\n" };
        const store = await open(undefined, JSON.stringify(doc));
        fireEvent.click(screen.getByRole("button", { name: "New item…" }));
        const dialog = screen.getByRole("dialog", { name: "New item" });
        fireEvent.change(within(dialog).getByRole("textbox", { name: "Title" }), { target: { value: "Top" } });
        fireEvent.submit(within(dialog).getByRole("textbox", { name: "Title" }));
        expect(store.getState().ops).toEqual([{ op: "create", ref: "new:1", title: "Top", body: "## Goal\n" }]);
    });
});

describe("undo, redo and the Changes tab", () => {
    it("undoes and redoes with the buttons and the keyboard, and takes back one op", async () => {
        const store = await open("PLAT-3");
        const s = () => store.getState();
        act(() => {
            s().edit({ kind: "setTitle", item: "PLAT-3", title: "One" });
            s().edit({ kind: "setTitle", item: "PLAT-3", title: "Two" });
            s().edit({ kind: "addBlocker", item: "PLAT-3", blocker: "PLAT-14" });
        });
        expect(changes()).toMatch(/Changes \(2\)/);
        act(() => {
            fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
        });
        expect(s().ops.map((o) => o.op)).toEqual(["setTitle"]);
        act(() => {
            fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
        });
        expect(s().ops[0]).toMatchObject({ title: "One" });
        fireEvent.click(screen.getAllByRole("button", { name: "Redo" })[0]!);
        fireEvent.click(screen.getAllByRole("button", { name: "Redo" })[0]!);
        expect(s().ops).toHaveLength(2);

        fireEvent.click(screen.getByRole("button", { name: /^Changes \(2\)/ }));
        const items = within(panel())
            .getAllByRole("listitem")
            .filter((li) => li.hasAttribute("data-op"));
        expect(items.map((li) => li.textContent)).toEqual([
            expect.stringMatching(/title “Account settings” → “Two”/),
            expect.stringMatching(/now blocked by PLAT-14/),
        ]);
        fireEvent.click(within(items[0]!).getByRole("button", { name: "Undo this" }));
        expect(s().ops.map((o) => o.op)).toEqual(["addBlocker"]);
    });

    it("blocks export on an error the edits make, and lets it go once fixed", async () => {
        const store = await open();
        act(() => {
            store.getState().edit({ kind: "addBlocker", item: "PLAT-7", blocker: "PLAT-2" }); // its own ancestor
        });
        fireEvent.click(screen.getByRole("button", { name: /^Changes \(1\)/ }));
        expect(within(panel()).getByRole("region", { name: /Errors/ }).textContent).toMatch(/ancestor/);
        expect(within(panel()).getByRole("button", { name: "Copy changeset" }).hasAttribute("disabled")).toBe(true);
        expect(screen.getByRole("button", { name: /^Changes \(1\) ⚠/ })).toBeTruthy();
        act(() => store.getState().undo());
        act(() => {
            store.getState().edit({ kind: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" });
        });
        expect(within(panel()).getByRole("button", { name: "Copy changeset" }).hasAttribute("disabled")).toBe(false);
    });

    it("copies a changeset that validates, then clears what was exported, or discards all", async () => {
        let copied = "";
        Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: { writeText: async (t: string) => void (copied = t) },
        });
        const store = await open();
        act(() => {
            const s = store.getState();
            const ref = s.createItem("Card details", "", "PLAT-12");
            s.edit({ kind: "addBlocker", item: "PLAT-13", blocker: ref ?? "" });
            s.edit({ kind: "setTitle", item: "PLAT-3", title: "Account settings page" });
        });
        fireEvent.click(screen.getByRole("button", { name: /^Changes \(4\)/ }));
        fireEvent.click(within(panel()).getByRole("button", { name: "Copy changeset" }));
        await within(panel()).findByText(/Copied 4 ops/);
        const doc = JSON.parse(copied) as unknown;
        expect(Value.Check(schema, doc)).toBe(true);
        expect(validateChangeset(doc).ok).toBe(true);
        expect(within(panel()).getAllByText("exported")).toHaveLength(4);

        // An edit made after the export stays when the exported ones are cleared.
        act(() => {
            store.getState().edit({ kind: "setBody", item: "PLAT-13", body: "Later.\n" });
        });
        fireEvent.click(within(panel()).getByRole("button", { name: "Clear exported edits" }));
        expect(store.getState().ops.map((o) => o.op)).toEqual(["setBody"]);

        fireEvent.click(within(panel()).getByRole("button", { name: "Discard all…" }));
        fireEvent.click(within(panel()).getByRole("button", { name: "Discard" }));
        expect(store.getState().ops).toEqual([]);
        fireEvent.click(within(panel()).getByRole("button", { name: "Undo" }));
        expect(store.getState().ops).toHaveLength(1);
    });
});

describe("pending edits across a reload", () => {
    it("keeps them per source, and marks those made on an older snapshot", async () => {
        const store = await open();
        act(() => {
            store.getState().edit({ kind: "setTitle", item: "PLAT-3", title: "Settings" });
        });
        expect(localStorage.getItem(editsKey(store.getState().base!))).toMatch(/Settings/);

        cleanup();
        const again = await open("PLAT-3");
        expect(again.getState().ops).toHaveLength(1);
        expect(within(card("PLAT-3")).getByText("Edited")).toBeTruthy();

        // A newer snapshot of the same source: the edit is still there, marked.
        cleanup();
        const doc = JSON.parse(other) as { source: { asOf: string } };
        doc.source.asOf = "2026-12-05T12:00:00Z";
        const newer = await open(undefined, JSON.stringify(doc));
        expect(
            newer
                .getState()
                .verdict.warnings.map((w) => w.message)
                .join("\n"),
        ).toMatch(/older snapshot/);
        fireEvent.click(screen.getByRole("button", { name: /^Changes \(1\)/ }));
        expect(within(panel()).getByText("older snapshot")).toBeTruthy();
    });

    it("drops a malformed stored op rather than failing to load", async () => {
        const store = await open();
        const key = editsKey(store.getState().base!);
        cleanup();
        const good = {
            op: {
                op: "setTitle",
                item: "PLAT-3",
                title: "Settings",
                base: { title: "Account settings" },
                updatedAt: null,
            },
            asOf: "2026-12-01T12:00:00Z",
        };
        const bad = { op: { op: "setTitle", item: "PLAT-3", title: "No base" }, asOf: "2026-12-01T12:00:00Z" };
        localStorage.setItem(key, JSON.stringify({ edits: [bad, good, { op: null, asOf: "x" }], exported: null }));
        const again = await open();
        expect(again.getState().ops).toEqual([good.op]);
    });
});

/** A card's handle: its right one (`source`, the blocker's) or its left (`target`). */
function handle(id: string, side: "source" | "target"): HTMLElement {
    const el = card(id).querySelector<HTMLElement>(`.react-flow__handle.${side}`);
    if (el === null) throw new Error(`no ${side} handle on ${id}`);
    return el;
}

/** Links two cards as a drag does, through React Flow's connect (its click-to-connect path). */
function connect(from: string, to: string) {
    const end = handle(to, "target");
    // jsdom has no layout: the pointer is over the handle clicked.
    document.elementFromPoint = () => end;
    fireEvent.click(handle(from, "source"));
    fireEvent.click(end);
}

async function both(store: StoreApi<GraphState>, ...ids: string[]) {
    for (const id of ids) act(() => store.getState().jump(id));
    await waitFor(() => ids.forEach(card));
}

describe("drag to link and edits inside closed boxes (#376)", () => {
    it("adds the link to the changeset, as the picker does, and undoes it in one step", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13");
        connect("PLAT-14", "PLAT-13");
        await waitFor(() => expect(store.getState().ops).toHaveLength(1));
        expect(store.getState().ops[0]).toEqual({
            op: "addBlocker",
            item: "PLAT-13",
            blocker: "PLAT-14",
            base: { blockedBy: [] },
            updatedAt: null,
        });
        await waitFor(() => expect(document.querySelector(".link.added")).not.toBeNull());
        fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[0]!);
        expect(store.getState().ops).toEqual([]);
    });

    it("shows every card's left handle while a link is held, from a drag or a click", async () => {
        await open();
        const graph = document.querySelector(".graph");
        expect(graph?.hasAttribute("data-connecting")).toBe(false);
        fireEvent.click(handle("PLAT-12", "source"));
        await waitFor(() => expect(graph?.hasAttribute("data-connecting")).toBe(true));
    });

    it("refuses a self-link, a duplicate and a cycle, saying why", async () => {
        const store = await open();
        await both(store, "PLAT-13", "PLAT-1");
        // Each through the store's link, as onConnect calls it, and the handles where React Flow lets them through.
        expect(store.getState().link("PLAT-13", "PLAT-13")).toMatch(/can't block itself/);
        expect(store.getState().link("PLAT-1", "PLAT-12")).toMatch(/already blocks/);
        connect("PLAT-13", "PLAT-13");
        connect("PLAT-1", "PLAT-12");
        expect(store.getState().ops).toEqual([]);

        // PLAT-12 waits on PLAT-1, so PLAT-13 (under PLAT-12) blocking PLAT-1 closes a loop.
        connect("PLAT-13", "PLAT-1");
        await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Not linked: .*wait on each other/));
        expect(store.getState().ops).toEqual([]);
        expect(store.getState().past).toEqual([]);
    });

    it("marks a closed box whose items carry pending edits, with how many", async () => {
        const store = await open();
        act(() => {
            store.getState().edit({ kind: "setTitle", item: "PLAT-10", title: "Deeper" });
            store.getState().edit({ kind: "addBlocker", item: "PLAT-4", blocker: "PLAT-14" });
            store.getState().collapseAll();
        });
        await waitFor(() => expect(within(card("PLAT-1")).getByText("2 edited")).toBeTruthy());
        expect(within(card("PLAT-1")).getByText("2 edited").getAttribute("title")).toMatch(
            /2 items inside with pending edits/,
        );
        expect(within(card("PLAT-12")).queryByText(/edited$/)).toBeNull();
        act(() => store.getState().undo());
        await waitFor(() => expect(within(card("PLAT-1")).getByText("1 edited")).toBeTruthy());
    });
});
