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
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { StoreApi } from "zustand";
import { validateChangeset } from "../src/core/validate.ts";
import { App } from "../src/page/App.tsx";
import { swatches } from "../src/page/card-chip.ts";
import { editsKey } from "../src/page/edit-slice.ts";
import { facets } from "../src/page/filters.ts";
import { ARROWHEAD, dropRefusal, LINE_INSET, movedLink, trimEnd } from "../src/page/Graph.tsx";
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

/** The drawn arrow that stands for the link `blocker` blocks `item`, by its tooltip, or null. */
function linkFor(blocker: string, item: string): Element | null {
    const line = `${blocker} blocks ${item}`;
    return (
        [...document.querySelectorAll(".link")].find((g) =>
            (g.querySelector("title")?.textContent ?? "").split("\n").includes(line),
        ) ?? null
    );
}

/** No pending edit is marked on the graph or in the panel (#102): no chip, no marked link, no note. */
function expectNoMarkers() {
    expect(document.querySelector(".chip.change, .link.added, .link.removed, .link-count.added")).toBeNull();
    expect(document.querySelector(".graph")?.textContent ?? "").not.toMatch(/\bedited\b/i);
    // The card chip's own "+n" (#110) is no marker; a link's pill carries only its count.
    for (const pill of document.querySelectorAll(".link-count")) expect(pill.textContent).toMatch(/^\d+$/);
    expect(document.body.textContent ?? "").not.toMatch(/by a pending edit/);
}

/** Ctrl+Z, outside a text field: undo (the bar's Undo button is gone, #62). */
function ctrlZ(shift = false) {
    act(() => {
        fireEvent.keyDown(document.body, { key: "z", ctrlKey: true, shiftKey: shift });
    });
}

/** The side panel's Changes (n) heading (#103), a tab switching it to the Changes view. */
function changesTab(): HTMLElement {
    return within(panel()).getByRole("tab", { name: /^Changes \(\d+\)/ });
}

/** The docked panel collapsed to its strip (#73), holding both views' words (#103). */
function strip(): HTMLElement {
    return screen.getByRole("complementary", { name: "Side panel (collapsed)" });
}

/** Switches the side panel to its Changes view (#103; the header's button opened a dialog until then). */
function showChanges() {
    fireEvent.click(changesTab());
}

/** The side panel's Changes view (#103), once shown. */
function changesView(): HTMLElement {
    expect(changesTab().getAttribute("aria-selected")).toBe("true");
    return within(panel()).getByRole("tabpanel");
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
    return changesTab().textContent ?? "";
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
        // The new title, shown plainly: no marker says it's pending (#102).
        await waitFor(() => expect(card("PLAT-3").textContent).toMatch(/Account settings page/));
        expectNoMarkers();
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

    it("gives the title's edit mode Save and Cancel, as the body has, wrapping it and keeping it one line (#97)", async () => {
        const store = await open("PLAT-3");
        const edit = () => fireEvent.click(within(panel()).getByRole("button", { name: "Edit the title" }));
        const field = () => within(panel()).getByRole("textbox", { name: "Title" });
        const button = (name: string) => within(panel()).getByRole("button", { name }) as HTMLButtonElement;

        edit();
        // A wrapping field, with Cancel then Save title under it.
        expect(field().tagName).toBe("TEXTAREA");
        const actions = [...panel().querySelectorAll(".title-sec .actions button")].map((b) => b.textContent);
        expect(actions).toEqual(["Cancel", "Save title"]);

        // Empty: Save is disabled.
        fireEvent.change(field(), { target: { value: "  " } });
        expect(button("Save title").disabled).toBe(true);

        // Cancel discards.
        fireEvent.change(field(), { target: { value: "Thrown away" } });
        fireEvent.click(button("Cancel"));
        expect(within(panel()).queryByRole("textbox", { name: "Title" })).toBeNull();
        expect(store.getState().edits).toEqual([]);

        // Clicking away leaves the edit open and saves nothing, as the body's does.
        edit();
        fireEvent.change(field(), { target: { value: "Still open" } });
        fireEvent.blur(field());
        expect(field()).toBeTruthy();
        expect(store.getState().edits).toEqual([]);

        // A newline typed or pasted becomes a space; Save records the edit.
        fireEvent.change(field(), { target: { value: "Account\nsettings\r\npage" } });
        expect((field() as HTMLTextAreaElement).value).toBe("Account settings page");
        fireEvent.click(button("Save title"));
        expect(within(panel()).queryByRole("textbox", { name: "Title" })).toBeNull();
        expect(store.getState().ops).toMatchObject([
            { op: "setTitle", item: "PLAT-3", title: "Account settings page", base: { title: "Account settings" } },
        ]);

        // Enter saves, and never puts a newline in the title; Shift+Enter too.
        edit();
        fireEvent.change(field(), { target: { value: "Settings, again" } });
        fireEvent.keyDown(field(), { key: "Enter", shiftKey: true });
        expect(within(panel()).queryByRole("textbox", { name: "Title" })).toBeNull();
        expect(store.getState().ops).toMatchObject([{ op: "setTitle", title: "Settings, again" }]);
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

    it("adds a blocker through the picker and removes one with ×, the graph drawing the result plainly", async () => {
        const store = await open("PLAT-13");
        pick("Add a blocker", "Welcome");
        await waitFor(() => expect(store.getState().ops).toHaveLength(1));
        expect(store.getState().ops[0]).toMatchObject({ op: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" });
        // The added link is drawn as any other link (#102).
        await waitFor(() => expect(linkFor("PLAT-14", "PLAT-13")).not.toBeNull());
        expectNoMarkers();

        act(() => store.getState().jump("PLAT-12"));
        await waitFor(() =>
            within(panel()).getByRole("button", { name: /Remove the link: PLAT-1 no longer blocks PLAT-12/ }),
        );
        fireEvent.click(within(panel()).getByRole("button", { name: /Remove the link: PLAT-1 no longer blocks/ }));
        expect(store.getState().ops[1]).toMatchObject({ op: "removeBlocker", item: "PLAT-12", blocker: "PLAT-1" });
        // The removed link isn't drawn at all (#102).
        await waitFor(() => expect(linkFor("PLAT-1", "PLAT-12")).toBeNull());
        expect(linkFor("PLAT-14", "PLAT-13")).not.toBeNull();
        expectNoMarkers();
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

    it("sets the parent through its picker, and its × moves the item to the top level; no Move to the top level (#82)", async () => {
        const store = await open("PLAT-14");
        const parent = () => within(panel()).getByRole("region", { name: "Parent" });
        expect(parent().textContent).toMatch(/PLAT-1/);
        expect(within(panel()).queryByRole("button", { name: /Move to the top level|Change parent/ })).toBeNull();
        pick("Set the parent", "Billing");
        expect(store.getState().ops[0]).toMatchObject({ op: "setParent", item: "PLAT-14", parent: "PLAT-12" });
        await waitFor(() => expect(parent().textContent).toMatch(/PLAT-12/));
        fireEvent.click(
            within(parent()).getByRole("button", { name: "Clear the parent: PLAT-14 moves to the top level" }),
        );
        expect(store.getState().ops[0]).toMatchObject({ op: "setParent", parent: null, base: { parent: "PLAT-1" } });
        await waitFor(() => expect(card("PLAT-14").parentElement?.closest("[data-item]")).toBeNull());
        await waitFor(() => expect(parent().textContent).toMatch(/None \(top level\)/));
        ctrlZ();
        ctrlZ();
        expect(store.getState().ops).toEqual([]);
    });

    it("gives each picker a short placeholder and opens its list on focus, with nothing typed (#93)", async () => {
        await open("PLAT-1");
        const names = ["Set the parent", "Add a blocker", "Add an item it blocks", "Add a child"];
        for (const name of names) {
            const box = within(panel()).getByRole<HTMLInputElement>("combobox", { name });
            expect(box.placeholder).toBe(name);
            expect(box.placeholder).not.toMatch(/#n|or title/);
        }
        const box = within(panel()).getByRole("combobox", { name: "Add a blocker" });
        act(() => box.focus());
        const list = await screen.findByRole("listbox", { name: "Add a blocker: matches" });
        const shown = within(list).getAllByRole("option");
        expect(shown[0]?.querySelector(".key")?.textContent).toBe("PLAT-1");
        // The item itself is listed, disabled with why, as a typed match is (#2).
        expect(shown[0]?.getAttribute("aria-disabled")).toBe("true");
        expect(shown[0]?.querySelector(".why")?.textContent).toMatch(/can't block itself/);
        fireEvent.change(box, { target: { value: "Welcome" } });
        await waitFor(() => expect(within(list).getAllByRole("option")).toHaveLength(1));
    });

    it("shows a parent under the item disabled with why (#82)", async () => {
        await open("PLAT-1");
        const box = within(panel()).getByRole("combobox", { name: "Set the parent" });
        act(() => box.focus());
        fireEvent.change(box, { target: { value: "PLAT-3" } });
        const list = await screen.findByRole("listbox", { name: "Set the parent: matches" });
        const option = within(list)
            .getAllByRole("option")
            .find((o) => o.querySelector(".key")?.textContent === "PLAT-3");
        expect(option?.getAttribute("aria-disabled")).toBe("true");
        expect(option?.querySelector(".why")?.textContent).toBe("PLAT-3 is under PLAT-1: the parent chain would loop.");
    });

    it("says why under the parent picker if a pick is refused all the same (#82)", async () => {
        const store = await open("PLAT-1");
        // Were one to slip through as allowed, the pick still goes through reparent, which refuses it.
        // (Stubbed before the list opens: it judges each row it draws, once per edit list.)
        act(() => store.setState({ parentRefused: () => null }));
        pick("Set the parent", "PLAT-2");
        await waitFor(() => expect(within(panel()).getByRole("status").textContent).toMatch(/would loop/));
        expect(store.getState().ops).toEqual([]);
    });

    it("lists Blocked by, Blocks and Children alike: a row per item with its ×, and an Add picker (#82)", async () => {
        const store = await open("PLAT-1");
        for (const name of ["Blocked by", "Blocks", "Children"]) {
            const part = within(panel()).getByRole("region", { name });
            expect(within(part).getByRole("heading", { level: 3 }).textContent).toMatch(
                new RegExp(`^${name} \\(\\d+\\)`),
            );
            expect(within(part).getByRole("combobox")).toBeTruthy();
        }
        // Blocks: PLAT-1 blocks PLAT-12; its × removes the link where PLAT-1 is the blocker.
        const blocks = within(panel()).getByRole("region", { name: "Blocks" });
        fireEvent.click(
            within(blocks).getByRole("button", { name: "Remove the link: PLAT-1 no longer blocks PLAT-12" }),
        );
        expect(store.getState().ops[0]).toMatchObject({ op: "removeBlocker", item: "PLAT-12", blocker: "PLAT-1" });
        // …and its picker adds one, refusing what a drag would.
        const box = within(blocks).getByRole("combobox", { name: "Add an item it blocks" });
        act(() => box.focus());
        fireEvent.change(box, { target: { value: "PLAT-1" } });
        const list = await screen.findByRole("listbox", { name: "Add an item it blocks: matches" });
        const self = within(list)
            .getAllByRole("option")
            .find((o) => o.querySelector(".key")?.textContent === "PLAT-1");
        expect(self?.querySelector(".why")?.textContent).toMatch(/can't block itself/);
        fireEvent.change(box, { target: { value: "" } });
        pick("Add an item it blocks", "Invoices");
        await waitFor(() => expect(store.getState().ops).toHaveLength(2));
        expect(store.getState().ops[1]).toMatchObject({ op: "addBlocker", item: "PLAT-13", blocker: "PLAT-1" });

        // Children: adding one moves it under this item; its × moves it to the top level.
        pick("Add a child", "Delete the account");
        await waitFor(() => expect(store.getState().ops).toHaveLength(3));
        expect(store.getState().ops[2]).toMatchObject({ op: "setParent", item: "PLAT-11", parent: "PLAT-1" });
        const children = () => within(panel()).getByRole("region", { name: "Children" });
        await waitFor(() => within(children()).getByRole("button", { name: /Remove the child: PLAT-11/ }));
        fireEvent.click(
            within(children()).getByRole("button", { name: "Remove the child: PLAT-2 moves to the top level" }),
        );
        expect(store.getState().ops[3]).toMatchObject({ op: "setParent", item: "PLAT-2", parent: null });
        // A child that would loop is refused with why.
        act(() => store.getState().jump("PLAT-4"));
        await waitFor(() => within(panel()).getByRole("region", { name: "Children" }));
        expect(store.getState().reparent("PLAT-2", "PLAT-4")).toBe(
            "PLAT-4 is under PLAT-2: the parent chain would loop.",
        );
        for (let i = 0; i < 4; i++) ctrlZ();
        expect(store.getState().ops).toEqual([]);
    });

    it("gives every part a heading, in order, under a 'Details' title bar (#82, #92: Milestone)", async () => {
        await open("PLAT-4", withFields());
        expect(within(panel()).getAllByRole("tab")[0]!.textContent).toBe("Details");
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

    it("changes Status, Type and fields through their pickers, each one pending edit, undoable (#82)", async () => {
        const store = await open("PLAT-4", withFields());
        choose("Status", "Done");
        expect(store.getState().ops).toEqual([
            { op: "setStatus", item: "PLAT-4", status: "10002", base: { status: "10001" }, updatedAt: null },
        ]);
        choose("Type", "Task");
        expect(store.getState().ops[1]).toMatchObject({ op: "setType", type: "task", base: { type: "story" } });
        choose("Priority", "High");
        expect(store.getState().ops[2]).toMatchObject({
            op: "setField",
            field: "pri",
            value: "hi",
            base: { value: null },
        });
        choose("Component", "API");
        expect(store.getState().ops[3]).toMatchObject({ op: "setField", field: "comp", value: ["web", "api"] });
        fireEvent.change(panel().querySelector<HTMLInputElement>('input[aria-label="Due"]')!, {
            target: { value: "2027-02-03" },
        });
        expect(store.getState().ops[4]).toMatchObject({ op: "setField", field: "due", value: "2027-02-03" });
        const est = within(panel()).getByRole("spinbutton", { name: "Estimate" });
        fireEvent.change(est, { target: { value: "5" } });
        fireEvent.keyDown(est, { key: "Enter" });
        expect(store.getState().ops[5]).toMatchObject({ op: "setField", field: "est", value: 5, base: { value: 2 } });
        const notes = within(panel()).getByRole("textbox", { name: "Notes" });
        fireEvent.change(notes, { target: { value: "" } });
        fireEvent.blur(notes);
        expect(store.getState().ops[6]).toMatchObject({
            op: "setField",
            field: "notes",
            value: null,
            base: { value: "hi" },
        });
        expect(changes()).toBe("Changes (7)");
        await waitFor(() => expect(card("PLAT-4").textContent).toMatch(/Done/));
        // The Changes view says each in words.
        showChanges();
        const words = [...changesView().querySelectorAll(".op-what")].map((e) => e.textContent);
        expect(words).toEqual([
            "status In Progress → Done",
            "type Story → Task",
            "Priority none → High",
            "Component Web → Web, API",
            "Due none → 2027-02-03",
            "Estimate 2 → 5",
            "Notes hi → none",
        ]);
        for (let i = 0; i < 7; i++) ctrlZ();
        expect(store.getState().ops).toEqual([]);
    });

    it("has no New item… control: the app makes no new items", async () => {
        await open("PLAT-12");
        expect(screen.queryByRole("button", { name: /New item/ })).toBeNull();
        // No header row and no Changes button (#103): Changes is the side panel's second heading.
        expect(document.querySelector("header.top")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Changes/ })).toBeNull();
        expect(changes()).toBe("Changes (0)");
        expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Redo" })).toBeNull();
    });
});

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

describe("the panel's colours (#120)", () => {
    it("shows Status with its card chip's colours, closed and open", async () => {
        const text = coloured();
        await open("PLAT-4", text);
        const field = within(panel()).getByRole("combobox", { name: "Status" });
        // Closed: the item's status (In Progress) after its swatch, the colour of its card's chip.
        const chip = card("PLAT-4").querySelector<HTMLElement>(".cchip")!;
        expect(chip.textContent).toBe("In Progress");
        expect(field.querySelector<HTMLElement>(".swatch")?.style.background).toBe(
            css(chip.style.getPropertyValue("--cc")),
        );
        // Open: every status after its own swatch; none in a category's colours.
        fireEvent.mouseDown(field);
        const list = screen.getByRole("listbox");
        for (const [name, id] of [
            ["To Do", "10000"],
            ["In Progress", "10001"],
            ["Done", "10002"],
            ["Won't Do", "10003"],
        ] as const) {
            const option = within(list).getByRole("option", { name });
            expect(option.querySelector<HTMLElement>(".swatch")?.style.background).toBe(css(statusColour(text, id)));
        }
        expect(document.querySelector(".MuiPopover-root .chip, .MuiPopover-root [class*='c-']")).toBeNull();
        fireEvent.keyDown(list, { key: "Escape" });
    });

    it("shows a select field's swatches where its options have colours, closed and open, and none where not", async () => {
        await open("PLAT-4", coloured());
        const component = within(panel()).getByRole("combobox", { name: "Component" });
        expect([...component.querySelectorAll<HTMLElement>(".swatch")].map((s) => s.style.background)).toEqual([
            css("#cf222e"),
        ]);
        fireEvent.mouseDown(component);
        let list = screen.getByRole("listbox");
        expect(
            within(list)
                .getAllByRole("option")
                .map((o) => o.querySelector<HTMLElement>(".swatch")?.style.background),
        ).toEqual([css("#cf222e"), css("#1a7f37")]);
        fireEvent.keyDown(list, { key: "Escape" });
        // Priority's options have no colours: no swatch, closed or open.
        const priority = within(panel()).getByRole("combobox", { name: "Priority" });
        fireEvent.mouseDown(priority);
        list = screen.getByRole("listbox");
        expect(list.querySelector(".swatch")).toBeNull();
        fireEvent.click(within(list).getByRole("option", { name: "High" }));
        expect(within(panel()).getByRole("combobox", { name: "Priority" }).textContent).toBe("High");
        expect(within(panel()).getByRole("combobox", { name: "Priority" }).querySelector(".swatch")).toBeNull();
        // Type's have none either.
        expect(within(panel()).getByRole("combobox", { name: "Type" }).querySelector(".swatch")).toBeNull();
    });

    it("lists Parent, Blocked by, Blocks and Children as text, each with its status's small chip at the end", async () => {
        const store = await open("PLAT-3");
        const row = (part: string) => within(panel()).getByRole("region", { name: part }).querySelector("li")!;
        for (const [part, id, title] of [
            ["Parent", "PLAT-1", "Self-service onboarding"],
            ["Blocked by", "PLAT-2", "Sign-up flow"],
        ] as const) {
            const li = row(part);
            const line = li.querySelector<HTMLElement>(".iline")!;
            expect(line.querySelector(".key")?.textContent).toBe(id);
            expect(line.querySelector(".ti")?.textContent).toBe(title);
            // The line, then the status's chip, then the ×: the chip in its card chip's colours.
            expect([...li.children].map((c) => c.matches(".iline") || c.matches(".schip") || c.tagName)).toEqual([
                true,
                true,
                "BUTTON",
            ]);
            expect(li.children[2]?.getAttribute("aria-label")).toMatch(/^(Clear the parent|Remove the link)/);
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
        await waitFor(() => within(panel()).getByRole("region", { name: "Children" }).querySelector(".iline"));
        expect(
            [...within(panel()).getByRole("region", { name: "Children" }).querySelectorAll(".iline .key")].map(
                (k) => k.textContent,
            ),
        ).toEqual(["PLAT-2", "PLAT-3", "PLAT-14"]);
        const blocks = within(panel()).getByRole("region", { name: "Blocks" });
        expect(blocks.querySelector(".iline .key")?.textContent).toBe("PLAT-12");
        expect(blocks.querySelector(".schip")).not.toBeNull();
    });
});

describe("undo, redo and the panel's Changes view (#103)", () => {
    it("is the side panel's second heading, Changes (n), switching views and keeping the selection; no dialog (#103)", async () => {
        const store = await open("PLAT-3");
        const tabs = within(panel()).getAllByRole("tab");
        expect(tabs.map((t) => t.textContent)).toEqual(["Details", "Changes (0)"]);
        expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
        // Switchable with nothing pending, which it says.
        showChanges();
        expect(within(changesView()).getByText(/No pending edits/)).toBeTruthy();
        expect(store.getState().selected).toBe("PLAT-3");
        expect(screen.queryByRole("dialog")).toBeNull();
        // Details again by its heading, the selection kept.
        fireEvent.click(within(panel()).getByRole("tab", { name: "Details" }));
        expect(within(panel()).getByText("Account settings", { selector: ".title-text" })).toBeTruthy();

        act(() => {
            store.getState().edit({ kind: "setTitle", item: "PLAT-3", title: "Settings" });
            store.getState().edit({ kind: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" });
        });
        showChanges();
        expect(changesView().getAttribute("aria-labelledby")).toBe(changesTab().id);
        const ops = () =>
            within(changesView())
                .getAllByRole("listitem")
                .filter((li) => li.hasAttribute("data-op"));
        expect(ops()).toHaveLength(2);
        fireEvent.click(within(ops()[1]!).getByRole("button", { name: "Undo this edit" }));
        expect(changes()).toBe("Changes (1)");
        expect(ops()).toHaveLength(1);

        // Selecting a card switches the panel to Details (#103).
        fireEvent.click(within(card("PLAT-12")).getByRole("button", { name: /^PLAT-12 Billing/ }));
        expect(store.getState().panelView).toBe("details");
        expect(within(panel()).getByRole("tab", { name: "Details" }).getAttribute("aria-selected")).toBe("true");
        // Escape clears the selection and leaves the view.
        showChanges();
        fireEvent.keyDown(document.body, { key: "Escape" });
        expect(store.getState().selected).toBeNull();
        expect(store.getState().panelView).toBe("changes");
    });

    it("reveals an edited item from the list: its parents opened, centred and selected, staying on Changes (#103)", async () => {
        const store = await open();
        // PLAT-7 sits inside PLAT-4, in PLAT-2, in PLAT-1, all closed.
        expect(document.querySelector('[data-item="PLAT-7"]')).toBeNull();
        act(() => {
            store.getState().edit({ kind: "setTitle", item: "PLAT-7", title: "Inside" });
            store.getState().edit({ kind: "setTitle", item: "PLAT-3", title: "Settings" });
        });
        showChanges();
        const ops = () =>
            within(changesView())
                .getAllByRole("listitem")
                .filter((li) => li.hasAttribute("data-op"));
        const seq = store.getState().focus.seq;
        // By its title.
        fireEvent.click(within(ops()[0]!).getByRole("button", { name: "Inside" }));
        expect(store.getState().selected).toBe("PLAT-7");
        for (const parent of ["PLAT-1", "PLAT-2", "PLAT-4"]) expect(store.getState().expanded.has(parent)).toBe(true);
        expect(store.getState().focus).toMatchObject({ id: "PLAT-7", mode: "centre" });
        expect(store.getState().focus.seq).toBeGreaterThan(seq);
        await waitFor(() => card("PLAT-7"));
        // The panel stays on Changes, so the list can be walked; by its key's chip too.
        expect(store.getState().panelView).toBe("changes");
        fireEvent.click(within(ops()[1]!).getByRole("button", { name: /PLAT-3/ }));
        expect(store.getState().selected).toBe("PLAT-3");
        expect(within(changesView()).getAllByRole("listitem").length).toBeGreaterThan(0);
    });

    it("opens a collapsed panel on the view asked for, from either word on its strip (#103)", async () => {
        const store = await open();
        act(() => store.getState().setDockSize(400, true));
        await waitFor(() => strip());
        act(() => {
            store.getState().edit({ kind: "setTitle", item: "PLAT-3", title: "Settings" });
        });
        const words = within(strip()).getAllByRole("button");
        expect(words.map((b) => b.textContent)).toEqual(["Details", "Changes (1)"]);
        fireEvent.click(within(strip()).getByRole("button", { name: /^Expand the panel on Changes \(1\)/ }));
        expect(store.getState().dockCollapsed).toBe(false);
        expect(store.getState().panelView).toBe("changes");
        await waitFor(() => expect(changesTab().getAttribute("aria-selected")).toBe("true"));
    });

    it("undoes and redoes with the keyboard, also on the Changes view, and takes back one op", async () => {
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
        ctrlZ(true);
        expect(s().ops[0]).toMatchObject({ title: "Two" });

        showChanges();
        // No Undo or Redo in the Changes view (#70): the keys do it.
        expect(within(changesView()).queryByRole("button", { name: /^(Undo|Redo)$/ })).toBeNull();
        ctrlZ(true);
        expect(s().ops).toHaveLength(2);
        const items = within(changesView())
            .getAllByRole("listitem")
            .filter((li) => li.hasAttribute("data-op"));
        expect(items.map((li) => li.textContent)).toEqual([
            expect.stringMatching(/title “Account settings” → “Two”/),
            expect.stringMatching(/now blocked by PLAT-14/),
        ]);
        fireEvent.click(within(items[0]!).getByRole("button", { name: "Undo this edit" }));
        expect(s().ops.map((o) => o.op)).toEqual(["addBlocker"]);
    });

    it("has a subtitle and no subheadings, names each edit's item once with a trash button, and a row of three (#70)", async () => {
        const store = await open();
        act(() => {
            store.getState().edit({ kind: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" });
            store.getState().edit({ kind: "setTitle", item: "PLAT-3", title: "Settings" });
        });
        showChanges();
        // The line saying what it's for; no subheadings, no Undo or Redo.
        expect(within(changesView()).getByText("Give these changes to your AI session to execute")).toBeTruthy();
        expect(within(changesView()).queryAllByRole("heading")).toEqual([]);
        expect(within(changesView()).queryByText(/Pending edits|Export the changeset/)).toBeNull();
        expect(within(changesView()).queryByRole("button", { name: /^(Undo|Redo)$/ })).toBeNull();

        // Each edit: its item's chip and title, then the words without its number, and a trash button.
        const ops = () =>
            within(changesView())
                .getAllByRole("listitem")
                .filter((li) => li.hasAttribute("data-op"));
        expect(ops().map((li) => li.querySelector(".op-title")?.textContent)).toEqual(["Invoices", "Settings"]);
        expect(ops().map((li) => li.querySelector(".op-what")?.textContent)).toEqual([
            "now blocked by PLAT-14",
            "title “Account settings” → “Settings”",
        ]);
        expect(ops()[0]!.textContent!.match(/PLAT-13/g)).toHaveLength(1);
        const trash = within(ops()[0]!).getByRole("button", { name: "Undo this edit" });
        expect(trash.getAttribute("title")).toBe("Undo this edit");
        expect(trash.querySelector("svg.glyph")).not.toBeNull();
        fireEvent.click(trash);
        expect(store.getState().ops.map((o) => o.op)).toEqual(["setTitle"]);
        expect(ops()).toHaveLength(1);

        // The row: Copy changeset (contained), Download (outlined), Discard all… (outlined, the error colour) last.
        const row = changesView().querySelector<HTMLElement>(".export-row")!;
        const buttons = within(row).getAllByRole("button");
        expect(buttons.map((b) => b.textContent)).toEqual(["Copy changeset", "Download", "Discard all…"]);
        expect(
            buttons.map((b) =>
                [...b.classList].filter((c) => /^MuiButton-(contained|outlined|color[A-Z][a-z]+)$/.test(c)),
            ),
        ).toEqual([
            ["MuiButton-contained", "MuiButton-colorPrimary"],
            ["MuiButton-outlined", "MuiButton-colorInherit"],
            ["MuiButton-outlined", "MuiButton-colorError"],
        ]);
        for (const b of buttons) expect(b.querySelector(".MuiButton-startIcon svg.glyph")).not.toBeNull();
    });

    it("blocks export on an error the edits make, and lets it go once fixed", async () => {
        const store = await open();
        act(() => {
            store.getState().edit({ kind: "addBlocker", item: "PLAT-7", blocker: "PLAT-2" }); // its own ancestor
        });
        showChanges();
        expect(within(changesView()).getByRole("region", { name: /Errors/ }).textContent).toMatch(/ancestor/);
        expect(within(changesView()).getByRole("button", { name: "Copy changeset" }).hasAttribute("disabled")).toBe(
            true,
        );
        // Changes (n) carries the ⚠ in the error colour (#103, as the header's button did).
        expect(changesTab().textContent).toBe("Changes (1) ⚠");
        expect(changesTab().querySelector(".changes-warn")).not.toBeNull();
        act(() => store.getState().undo());
        act(() => {
            store.getState().edit({ kind: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" });
        });
        expect(within(changesView()).getByRole("button", { name: "Copy changeset" }).hasAttribute("disabled")).toBe(
            false,
        );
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
            s.edit({ kind: "setTitle", item: "PLAT-3", title: "Account settings page" });
            s.edit({ kind: "setParent", item: "PLAT-11", parent: "PLAT-12" });
            s.edit({ kind: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" });
        });
        showChanges();
        fireEvent.click(within(changesView()).getByRole("button", { name: "Copy changeset" }));
        await within(changesView()).findByText(/Copied 3 ops/);
        const doc = JSON.parse(copied) as { schema: string; ops: { op: string }[] };
        expect(Value.Check(schema, doc)).toBe(true);
        expect(validateChangeset(doc).ok).toBe(true);
        expect(doc.schema).toBe("issue-graph/changeset@2.1");
        expect(doc.ops.map((o) => o.op)).toEqual(["setTitle", "setParent", "addBlocker"]);
        expect(within(changesView()).getAllByText("exported")).toHaveLength(3);

        // An edit made after the export stays when the exported ones are cleared.
        act(() => {
            store.getState().edit({ kind: "setBody", item: "PLAT-13", body: "Later.\n" });
        });
        fireEvent.click(within(changesView()).getByRole("button", { name: "Clear exported edits" }));
        expect(store.getState().ops.map((o) => o.op)).toEqual(["setBody"]);

        fireEvent.click(within(changesView()).getByRole("button", { name: "Discard all…" }));
        fireEvent.click(within(changesView()).getByRole("button", { name: "Discard" }));
        expect(store.getState().ops).toEqual([]);
        ctrlZ();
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
        expect(card("PLAT-3").textContent).toMatch(/Settings/);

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
        showChanges();
        expect(within(changesView()).getByText("older snapshot")).toBeTruthy();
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

    it("drops a stored create from before #9, with the ops naming its new:n", async () => {
        const store = await open();
        const key = editsKey(store.getState().base!);
        cleanup();
        const asOf = "2026-12-01T12:00:00Z";
        const kept = {
            op: {
                op: "setTitle",
                item: "PLAT-3",
                title: "Settings",
                base: { title: "Account settings" },
                updatedAt: null,
            },
            asOf,
        };
        const old = [
            { op: { op: "create", ref: "new:1", title: "Card details", body: "" }, asOf },
            {
                op: { op: "setParent", item: "new:1", parent: "PLAT-12", base: { parent: null }, updatedAt: null },
                asOf,
            },
            {
                op: { op: "addBlocker", item: "PLAT-13", blocker: "new:1", base: { blockedBy: [] }, updatedAt: null },
                asOf,
            },
            kept,
        ];
        localStorage.setItem(key, JSON.stringify({ edits: old, exported: null }));
        const again = await open();
        expect(again.getState().ops).toEqual([kept.op]);
        expect(again.getState().verdict.errors).toEqual([]);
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
        await waitFor(() => expect(linkFor("PLAT-14", "PLAT-13")).not.toBeNull());
        expectNoMarkers();
        ctrlZ();
        expect(store.getState().ops).toEqual([]);
        await waitFor(() => expect(linkFor("PLAT-14", "PLAT-13")).toBeNull());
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

    it("marks no closed box whose items carry pending edits (#102): Changes (n) counts them", async () => {
        const store = await open();
        act(() => {
            store.getState().edit({ kind: "setTitle", item: "PLAT-10", title: "Deeper" });
            store.getState().edit({ kind: "addBlocker", item: "PLAT-4", blocker: "PLAT-14" });
            store.getState().collapseAll();
        });
        await waitFor(() => expect(store.getState().expanded.size).toBe(0));
        expect(card("PLAT-1").textContent).not.toMatch(/edited/i);
        expectNoMarkers();
        expect(changes()).toBe("Changes (2)");
    });
});

/** An arrow's hit area on the graph, by its edge id (`source->target`). */
function arrow(id: string): Element {
    const el = document.querySelector(`[data-edge="${id}"] .link-hit`);
    if (el === null) throw new Error(`no arrow ${id}`);
    return el;
}

/**
 * Drags an end of the selected arrow to another card's handle, through React Flow's reconnection:
 * a press on the end's grip, a move past the drag threshold and a release over the handle (jsdom
 * has no layout, so the pointer is over the handle it's dropped on).
 */
function moveEnd(end: "source" | "target", to: string, side: "source" | "target") {
    const grip = document.querySelector(`.react-flow__edgeupdater-${end}`);
    if (grip === null) throw new Error(`no ${end} grip`);
    const drop = handle(to, side);
    document.elementFromPoint = () => drop;
    fireEvent.mouseDown(grip, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.mouseMove(document, { clientX: 40, clientY: 40 });
    fireEvent.mouseUp(document, { clientX: 40, clientY: 40 });
}

function pressKey(key: string, target: Element = document.body) {
    fireEvent.keyDown(target, { key });
}

describe("arrows: select, follow and edit on the canvas (#31)", () => {
    it("selects an arrow on a click, shows its link in the panel, and clears it with Escape", async () => {
        const store = await open();
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(document.querySelector('[data-edge="PLAT-1->PLAT-12"].sel')).not.toBeNull());
        expect(within(panel()).getAllByRole("tab")[0]!.textContent).toBe("PLAT-1 blocks PLAT-12");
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
        await waitFor(() => expect(within(panel()).getAllByRole("tab")[0]!.textContent).toBe("PLAT-1 blocks PLAT-12"));
        const seq = store.getState().focus.seq;
        fireEvent.click(within(panel()).getByRole("button", { name: "PLAT-12" }));
        expect(store.getState().focus).toMatchObject({ id: "PLAT-12", mode: "centre", seq: seq + 1 });
        expect(store.getState().arrow?.id).toBe("PLAT-1->PLAT-12");
        expect(store.getState().selected).toBeNull();
    });

    it("removes a selected single link with Delete, as the panel's × does, but not while typing", async () => {
        const store = await open();
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        const field = screen.getByRole("combobox", { name: /Search/ });
        pressKey("Delete", field);
        pressKey("Backspace", field);
        expect(store.getState().ops).toEqual([]);
        // Nor while the side panel shows Changes (#103; the Changes dialog's, #52, before).
        act(() => store.getState().showPanel("changes"));
        pressKey("Delete");
        pressKey("Backspace");
        expect(store.getState().ops).toEqual([]);
        act(() => store.getState().showPanel("details"));

        pressKey("Delete");
        expect(store.getState().ops).toEqual([
            {
                op: "removeBlocker",
                item: "PLAT-12",
                blocker: "PLAT-1",
                base: { blockedBy: ["PLAT-1"] },
                updatedAt: null,
            },
        ]);
        // No longer drawn (#102), and the selection goes with the link.
        await waitFor(() => expect(document.querySelector('[data-edge="PLAT-1->PLAT-12"]')).toBeNull());
        await waitFor(() => expect(store.getState().arrow).toBeNull());
        ctrlZ();
        expect(store.getState().ops).toEqual([]);
    });

    it("draws no × on the selected arrow (#59), and removes it with Remove link in the panel", async () => {
        const store = await open();
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        expect(screen.queryByRole("button", { name: /Remove the link: PLAT-1 blocks PLAT-12/ })).toBeNull();
        expect(document.querySelector(".link-count button")).toBeNull();
        fireEvent.click(await within(panel()).findByRole("button", { name: "Remove link" }));
        expect(store.getState().ops.map((o) => o.op)).toEqual(["removeBlocker"]);
    });

    it("moves an end dragged to another card: one undo step of a remove and an add, exported as both", async () => {
        const store = await open();
        // PLAT-8 → PLAT-9, siblings under PLAT-6, drawn as their own cards.
        await both(store, "PLAT-8", "PLAT-9", "PLAT-7", "PLAT-5");
        fireEvent.click(arrow("PLAT-8->PLAT-9"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        moveEnd("target", "PLAT-7", "target");
        await waitFor(() => expect(store.getState().ops).toHaveLength(2));
        expect(store.getState().ops).toEqual([
            {
                op: "removeBlocker",
                item: "PLAT-9",
                blocker: "PLAT-8",
                base: { blockedBy: ["PLAT-8"] },
                updatedAt: null,
            },
            {
                op: "addBlocker",
                item: "PLAT-7",
                blocker: "PLAT-8",
                base: { blockedBy: ["PLAT-6"] },
                updatedAt: null,
            },
        ]);
        expect(store.getState().past).toHaveLength(1);
        // The arrow stays selected, on its new ends.
        await waitFor(() => expect(document.querySelector('[data-edge="PLAT-8->PLAT-7"].sel')).not.toBeNull());
        expect(within(panel()).getAllByRole("tab")[0]!.textContent).toBe("PLAT-8 blocks PLAT-7");

        // The start moves the same way, to another card's right handle; the pending add is replaced.
        moveEnd("source", "PLAT-5", "source");
        await waitFor(() =>
            expect(store.getState().ops.slice(1)).toEqual([
                {
                    op: "addBlocker",
                    item: "PLAT-7",
                    blocker: "PLAT-5",
                    base: { blockedBy: ["PLAT-6"] },
                    updatedAt: null,
                },
            ]),
        );
        await waitFor(() => expect(document.querySelector('[data-edge="PLAT-5->PLAT-7"].sel')).not.toBeNull());

        // Exported, the changeset carries the remove and the add.
        showChanges();
        let text = "";
        Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: { writeText: async (t: string) => void (text = t) },
        });
        fireEvent.click(within(changesView()).getByRole("button", { name: "Copy changeset" }));
        await within(changesView()).findByText(/Copied 2 ops/);
        expect(validateChangeset(JSON.parse(text)).ok).toBe(true);
        const changeset = JSON.parse(text) as { ops: { op: string; item: string; blocker: string }[] };
        expect(changeset.ops.map((o) => [o.op, o.blocker, o.item])).toEqual([
            ["removeBlocker", "PLAT-8", "PLAT-9"],
            ["addBlocker", "PLAT-5", "PLAT-7"],
        ]);

        ctrlZ();
        expect(store.getState().ops.map((o) => [o.op, "blocker" in o ? o.blocker : null, o.item])).toEqual([
            ["removeBlocker", "PLAT-8", "PLAT-9"],
            ["addBlocker", "PLAT-8", "PLAT-7"],
        ]);
    });

    it("refuses a move that closes a loop, with drag to link's reason, and changes nothing", async () => {
        const store = await open();
        // PLAT-6 → PLAT-7 under PLAT-4; PLAT-3 (closed) holds PLAT-10, which waits on PLAT-7.
        await both(store, "PLAT-6", "PLAT-7");
        await waitFor(() => arrow("PLAT-6->PLAT-7"));
        fireEvent.click(arrow("PLAT-6->PLAT-7"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        moveEnd("source", "PLAT-3", "source");
        await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Not linked: .*wait on each other/));
        expect(store.getState().ops).toEqual([]);
        expect(store.getState().past).toEqual([]);
        expect(store.getState().arrow?.id).toBe("PLAT-6->PLAT-7");
        // The same judgement as a drop: a self-link, or a link already there.
        expect(
            store.getState().relink({ blocker: "PLAT-6", item: "PLAT-7" }, { blocker: "PLAT-7", item: "PLAT-7" }),
        ).toMatch(/can't block itself/);
        expect(
            store.getState().relink({ blocker: "PLAT-6", item: "PLAT-7" }, { blocker: "PLAT-2", item: "PLAT-3" }),
        ).toMatch(/already blocks/);
        expect(store.getState().ops).toEqual([]);
    });

    it("selects a merged arrow, listing its links, and removes nothing with Delete", async () => {
        const store = await open();
        act(() => store.getState().toggle("PLAT-1"));
        // PLAT-7 → PLAT-10 is drawn from PLAT-2 (closed) to PLAT-3 (closed), merged with PLAT-2 → PLAT-3.
        await waitFor(() => arrow("PLAT-2->PLAT-3"));
        fireEvent.click(arrow("PLAT-2->PLAT-3"));
        await waitFor(() => expect(store.getState().arrow?.links).toHaveLength(2));
        expect(store.getState().arrow?.editable).toBe(false);
        expect(within(panel()).getAllByRole("tab")[0]!.textContent).toBe("2 links");
        expect(within(panel()).getByText(/PLAT-7 is inside PLAT-2, drawn closed/)).toBeTruthy();
        expect(within(panel()).getByText(/PLAT-10 is inside PLAT-3, drawn closed/)).toBeTruthy();
        expect(document.querySelector(".react-flow__edgeupdater")).toBeNull();
        expect(within(panel()).getByText(/Delete removes nothing here/)).toBeTruthy();
        pressKey("Delete");
        expect(store.getState().ops).toEqual([]);

        // A link between two open boxes: removed on the canvas, but neither end has a grip.
        act(() => store.getState().toggle("PLAT-12"));
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-13"]')).not.toBeNull());
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(store.getState().arrow?.id).toBe("PLAT-1->PLAT-12"));
        expect(store.getState().arrow?.editable).toBe(true);
        expect(store.getState().arrow?.grips).toBe(false);
        expect(document.querySelector(".react-flow__edgeupdater")).toBeNull();
        expect(within(panel()).getByText(/Its ends are on open boxes/)).toBeTruthy();
        expect(within(panel()).getByRole("button", { name: "Remove link" })).toBeTruthy();
    });

    it("follows its link as boxes open and close round it", async () => {
        const store = await open();
        act(() => store.getState().toggle("PLAT-1"));
        await waitFor(() => arrow("PLAT-2->PLAT-3"));
        fireEvent.click(arrow("PLAT-2->PLAT-3"));
        await waitFor(() => expect(store.getState().arrow?.links).toHaveLength(2));
        // With PLAT-2 open, PLAT-7's link is drawn from PLAT-4 apart: the selection keeps the first link.
        act(() => store.getState().toggle("PLAT-2"));
        await waitFor(() => expect(store.getState().arrow?.links).toEqual([{ blocker: "PLAT-2", item: "PLAT-3" }]));
        expect(store.getState().arrow?.id).toBe("PLAT-2->PLAT-3");
        // Now drawn from PLAT-2's open box: still selected, and only its end can be dragged (#40).
        expect(store.getState().arrow?.editable).toBe(true);
        expect(store.getState().arrow?.grips).toBe("target");
        // Followed, it leaves the panel on Changes (#103; the Changes dialog open, #52, before).
        act(() => store.getState().showPanel("changes"));
        act(() => store.getState().toggle("PLAT-2"));
        await waitFor(() => expect(store.getState().arrow?.links).toHaveLength(2));
        expect(store.getState().panelView).toBe("changes");
        // Closing PLAT-1 hides both ends inside one box: the arrow goes, and so does the selection.
        act(() => store.getState().toggle("PLAT-1"));
        await waitFor(() => expect(store.getState().arrow).toBeNull());
    });
});

/** PLAT-7 → PLAT-3 (closed), standing for PLAT-7 blocks PLAT-10, inside PLAT-3. */
async function standIn(): Promise<StoreApi<GraphState>> {
    const store = await open();
    act(() => {
        store.getState().toggle("PLAT-1");
        store.getState().toggle("PLAT-2");
        store.getState().toggle("PLAT-4");
    });
    await waitFor(() => arrow("PLAT-7->PLAT-3"));
    fireEvent.click(arrow("PLAT-7->PLAT-3"));
    await waitFor(() => expect(store.getState().arrow?.links).toEqual([{ blocker: "PLAT-7", item: "PLAT-10" }]));
    return store;
}

describe("arrows to a closed box and merged arrows: edit without opening the box (#40)", () => {
    const removed = [
        {
            op: "removeBlocker",
            item: "PLAT-10",
            blocker: "PLAT-7",
            base: { blockedBy: ["PLAT-7"] },
            updatedAt: null,
        },
    ];

    it("removes the link it stands for with Delete, undone in one step", async () => {
        const store = await standIn();
        expect(store.getState().arrow?.editable).toBe(true);
        expect(within(panel()).getAllByRole("tab")[0]!.textContent).toBe("PLAT-7 blocks PLAT-10");
        expect(within(panel()).getByText(/PLAT-10 is inside PLAT-3, drawn closed/)).toBeTruthy();
        expect(within(panel()).queryByText(/Blocked by/)).toBeNull();
        pressKey("Delete");
        expect(store.getState().ops).toEqual(removed);
        await waitFor(() => expect(store.getState().arrow).toBeNull());
        // The box stays closed: nothing was opened to reach the link.
        expect(store.getState().expanded.has("PLAT-3")).toBe(false);
        ctrlZ();
        expect(store.getState().ops).toEqual([]);
        await waitFor(() => arrow("PLAT-7->PLAT-3"));
    });

    it("draws no × on the arrow (#59), and removes it with Remove link in the panel", async () => {
        const store = await standIn();
        expect(screen.queryByRole("button", { name: /Remove the link: PLAT-7 blocks PLAT-10/ })).toBeNull();
        fireEvent.click(await within(panel()).findByRole("button", { name: "Remove link" }));
        expect(store.getState().ops).toEqual(removed);
    });

    it("moves the end drawn on the closed box to another card, replacing the item inside", async () => {
        const store = await standIn();
        expect(store.getState().arrow?.grips).toBe(true);
        await waitFor(() => expect(document.querySelector(".react-flow__edgeupdater-target")).not.toBeNull());
        moveEnd("target", "PLAT-14", "target");
        await waitFor(() => expect(store.getState().ops).toHaveLength(2));
        expect(store.getState().ops).toEqual([
            ...removed,
            {
                op: "addBlocker",
                item: "PLAT-14",
                blocker: "PLAT-7",
                base: { blockedBy: [] },
                updatedAt: null,
            },
        ]);
        expect(store.getState().past).toHaveLength(1);
        await waitFor(() => expect(document.querySelector('[data-edge="PLAT-7->PLAT-14"].sel')).not.toBeNull());
        expect(store.getState().arrow?.links).toEqual([{ blocker: "PLAT-7", item: "PLAT-14" }]);
    });

    it("keeps the item inside a closed box at the end that stays", async () => {
        const store = await standIn();
        // The start moves to PLAT-6 (a closed box itself): PLAT-6 now blocks PLAT-10, still drawn to PLAT-3.
        moveEnd("source", "PLAT-6", "source");
        await waitFor(() => expect(store.getState().ops).toHaveLength(2));
        expect(store.getState().ops[1]).toEqual({
            op: "addBlocker",
            item: "PLAT-10",
            blocker: "PLAT-6",
            base: { blockedBy: ["PLAT-7"] },
            updatedAt: null,
        });
        await waitFor(() => expect(store.getState().arrow?.id).toBe("PLAT-6->PLAT-3"));
        expect(store.getState().arrow?.links).toEqual([{ blocker: "PLAT-6", item: "PLAT-10" }]);
    });

    it("refuses a move of the box's end that closes a loop, with drag to link's reason", async () => {
        const store = await standIn();
        // PLAT-6 blocks PLAT-7, so PLAT-7 blocking PLAT-6 closes a loop.
        moveEnd("target", "PLAT-6", "target");
        await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Not linked: .*wait on each other/));
        expect(store.getState().ops).toEqual([]);
        expect(store.getState().past).toEqual([]);
        expect(store.getState().arrow?.id).toBe("PLAT-7->PLAT-3");
    });

    it("moves the card end of an arrow from an open box, held from the box's hidden handle", async () => {
        const store = await open();
        act(() => store.getState().toggle("PLAT-1"));
        // PLAT-1 (open box) → PLAT-12 (card): only the end on PLAT-12 has a grip.
        await waitFor(() => expect(document.querySelector('[data-item="PLAT-14"]')).not.toBeNull());
        fireEvent.click(arrow("PLAT-1->PLAT-12"));
        await waitFor(() => expect(store.getState().arrow?.grips).toBe("target"));
        await waitFor(() => expect(document.querySelector(".react-flow__edgeupdater-target")).not.toBeNull());
        expect(document.querySelector(".react-flow__edgeupdater-source")).toBeNull();
        // Every other card in view is under PLAT-1: the drop reaches the judgement (PLAT-1 blocking
        // PLAT-14, inside it), and its refusal shows, so the hold from the box's handle worked.
        moveEnd("target", "PLAT-14", "target");
        await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/^Not linked: /));
        expect(store.getState().ops).toEqual([]);
        expect(store.getState().arrow?.id).toBe("PLAT-1->PLAT-12");
    });

    it("marks the graph while an end is held, for the grabbing cursor (#41)", async () => {
        const store = await standIn();
        await waitFor(() => expect(document.querySelector(".react-flow__edgeupdater-target")).not.toBeNull());
        const graph = document.querySelector(".graph")!;
        const grip = document.querySelector(".react-flow__edgeupdater-target")!;
        document.elementFromPoint = () => handle("PLAT-14", "target");
        // Hovering the grip isn't holding it (React Flow's own \`updating\` class is the hover).
        fireEvent.mouseEnter(grip);
        expect(graph.hasAttribute("data-moving")).toBe(false);
        fireEvent.mouseDown(grip, { button: 0, clientX: 0, clientY: 0 });
        fireEvent.mouseMove(document, { clientX: 40, clientY: 40 });
        await waitFor(() => expect(graph.hasAttribute("data-moving")).toBe(true));
        fireEvent.mouseUp(document, { clientX: 40, clientY: 40 });
        await waitFor(() => expect(graph.hasAttribute("data-moving")).toBe(false));
        expect(store.getState().ops.map((o) => o.op)).toEqual(["removeBlocker", "addBlocker"]);
    });

    it("judges a held end by the link it would make, not by the drawn ends", () => {
        const edge = { source: "PLAT-7", target: "PLAT-3", links: [{ blocker: "PLAT-7", item: "PLAT-10" }] };
        expect(movedLink(edge, { source: "PLAT-7", target: "PLAT-5" })).toEqual({ blocker: "PLAT-7", item: "PLAT-5" });
        expect(movedLink(edge, { source: "PLAT-14", target: "PLAT-3" })).toEqual({
            blocker: "PLAT-14",
            item: "PLAT-10",
        });
        // Back on the box it's drawn on: nothing changes.
        expect(movedLink(edge, { source: "PLAT-7", target: "PLAT-3" })).toBeNull();
        // A merged arrow has no one link to move.
        expect(
            movedLink(
                { ...edge, links: [...edge.links, { blocker: "PLAT-7", item: "PLAT-11" }] },
                {
                    source: "PLAT-7",
                    target: "PLAT-5",
                },
            ),
        ).toBeNull();
    });

    it("removes a merged arrow's links one at a time from the panel", async () => {
        const store = await open();
        act(() => store.getState().toggle("PLAT-1"));
        // PLAT-2 → PLAT-3 (both closed) stands for PLAT-2 blocks PLAT-3 and PLAT-7 blocks PLAT-10.
        await waitFor(() => arrow("PLAT-2->PLAT-3"));
        fireEvent.click(arrow("PLAT-2->PLAT-3"));
        await waitFor(() => expect(store.getState().arrow?.links).toHaveLength(2));
        fireEvent.click(within(panel()).getByRole("button", { name: "Remove the link: PLAT-7 blocks PLAT-10" }));
        expect(store.getState().ops).toEqual(removed);
        // The arrow stays selected, now for its one link left, and editable.
        await waitFor(() => expect(store.getState().arrow?.links).toEqual([{ blocker: "PLAT-2", item: "PLAT-3" }]));
        expect(store.getState().arrow?.editable).toBe(true);
        fireEvent.click(await within(panel()).findByRole("button", { name: "Remove link" }));
        expect(store.getState().ops.map((o) => [o.op, "blocker" in o ? o.blocker : null, o.item])).toEqual([
            ["removeBlocker", "PLAT-7", "PLAT-10"],
            ["removeBlocker", "PLAT-2", "PLAT-3"],
        ]);
        expect(store.getState().past).toHaveLength(2);
    });
});

/**
 * What a browser finds under the pointer over a card's middle, with the page's stylesheet loaded:
 * a handle of the card's whose computed style spreads it over the whole card and takes the pointer
 * (#50), else the card's main button, as before #50.
 */
function overCard(id: string): Element {
    for (const h of card(id).querySelectorAll(".react-flow__handle")) {
        const s = getComputedStyle(h);
        const covers = [s.top, s.right, s.bottom, s.left].every((v) => v === "-1px");
        if (covers && s.pointerEvents === "all") return h;
    }
    return card(id).querySelector(".card-main") ?? card(id);
}

/**
 * A drag with a real browser's moves: a press on `from`, a move past React Flow's threshold (which
 * starts the connection and draws the graph's `data-connecting`), another move once it's drawn, and
 * the release, the pointer over `under()` at each move, far from every handle's centre so only what's
 * under it counts, not `connectionRadius`.
 */
function drag(from: Element, under: () => Element) {
    document.elementFromPoint = () => under();
    fireEvent.mouseDown(from, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.mouseMove(document, { clientX: 4000, clientY: 4000 });
    fireEvent.mouseMove(document, { clientX: 4001, clientY: 4001 });
    fireEvent.mouseUp(document, { clientX: 4001, clientY: 4001 });
}

function gripAt(end: "source" | "target"): Element {
    const el = document.querySelector(`.react-flow__edgeupdater-${end}`);
    if (el === null) throw new Error(`no ${end} grip`);
    return el;
}

describe("a drop anywhere on a card (#50)", () => {
    const style = document.createElement("style");
    beforeAll(() => {
        style.textContent = readFileSync(resolve("src/page/style.css"), "utf8");
        document.head.append(style);
    });
    afterAll(() => style.remove());

    it("spreads the handle that takes the drop over its card while a link is held, and only then", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13");
        const graph = document.querySelector(".graph")!;
        expect(overCard("PLAT-13").classList.contains("card-main")).toBe(true);
        fireEvent.click(handle("PLAT-14", "source"));
        await waitFor(() => expect(graph.getAttribute("data-connecting")).toBe("source"));
        expect(overCard("PLAT-13")).toBe(handle("PLAT-13", "target"));
        // The other side's dots step aside, so a drop on a card's right dot is a drop on the card.
        expect(getComputedStyle(handle("PLAT-13", "source")).pointerEvents).toBe("none");
    });

    it("adds a link dragged from a card's dot and released over another card's middle", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13");
        drag(handle("PLAT-14", "source"), () => overCard("PLAT-13"));
        await waitFor(() => expect(store.getState().ops).toHaveLength(1));
        expect(store.getState().ops[0]).toMatchObject({ op: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" });
    });

    it("moves an arrow's end, and its start, released over another card's middle", async () => {
        const store = await open();
        await both(store, "PLAT-8", "PLAT-9", "PLAT-7", "PLAT-5");
        fireEvent.click(arrow("PLAT-8->PLAT-9"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        drag(gripAt("target"), () => overCard("PLAT-7"));
        await waitFor(() => expect(store.getState().ops).toHaveLength(2));
        expect(store.getState().ops.map((o) => [o.op, "blocker" in o ? o.blocker : null, o.item])).toEqual([
            ["removeBlocker", "PLAT-8", "PLAT-9"],
            ["addBlocker", "PLAT-8", "PLAT-7"],
        ]);
        await waitFor(() => expect(document.querySelector('[data-edge="PLAT-8->PLAT-7"].sel')).not.toBeNull());
        // The start, held from the target's handle, lands on the card's middle the same way.
        drag(gripAt("source"), () => overCard("PLAT-5"));
        await waitFor(() =>
            expect(
                store
                    .getState()
                    .ops.slice(1)
                    .map((o) => ["blocker" in o ? o.blocker : null, o.item]),
            ).toEqual([["PLAT-5", "PLAT-7"]]),
        );
    });

    it("does nothing for an end let go on its own card", async () => {
        const store = await open();
        await both(store, "PLAT-8", "PLAT-9");
        fireEvent.click(arrow("PLAT-8->PLAT-9"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        drag(gripAt("target"), () => overCard("PLAT-9"));
        await new Promise((r) => setTimeout(r, 50));
        expect(store.getState().ops).toEqual([]);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(store.getState().arrow?.id).toBe("PLAT-8->PLAT-9");
    });

    it("says why a drop on a card is refused: a self-link, a link already there, a moved end", async () => {
        const store = await open();
        // A link starts from a card's dot only, so the duplicate is drawn between two cards (#68).
        await both(store, "PLAT-12", "PLAT-7", "PLAT-10", "PLAT-8", "PLAT-9");
        drag(handle("PLAT-12", "source"), () => overCard("PLAT-12"));
        await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/can't block itself/));
        drag(handle("PLAT-7", "source"), () => overCard("PLAT-10"));
        await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/PLAT-7 already blocks PLAT-10/));
        expect(store.getState().ops).toEqual([]);
        // PLAT-8 → PLAT-9's start moved to PLAT-9 itself: a self-link.
        fireEvent.click(arrow("PLAT-8->PLAT-9"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        drag(gripAt("source"), () => overCard("PLAT-9"));
        await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/PLAT-9 can't block itself/));
        expect(store.getState().ops).toEqual([]);
    });

    it("judges a drop as `dropRefusal` says: taken, refused with a reason, or nothing to say", async () => {
        const store = await open();
        const model = store.getState().analysis!.model;
        const edge = { source: "PLAT-8", target: "PLAT-9", links: [{ blocker: "PLAT-8", item: "PLAT-9" }] };
        expect(dropRefusal(model, null, { source: "PLAT-14", target: "PLAT-13" })).toBeNull();
        expect(dropRefusal(model, null, { source: "PLAT-13", target: "PLAT-13" })).toMatch(/can't block itself/);
        expect(dropRefusal(model, edge, { source: "PLAT-8", target: "PLAT-7" })).toBeNull();
        expect(dropRefusal(model, edge, { source: "PLAT-8", target: "PLAT-9" })).toBe("");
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

const pane = () => document.querySelector(".react-flow__pane")!;
const dangling = () => document.querySelector('[data-edge="ig:dangling"]');
/** The dangling arrow's loose end: its reconnect anchor at the ghost. */
function looseEnd(end: "source" | "target" = "target") {
    const el = document.querySelector(`.react-flow__edge.dangling .react-flow__edgeupdater-${end}`);
    if (el === null) throw new Error(`no loose ${end} end`);
    return el;
}

describe("a hovered arrow's head, and dangling arrows (#63)", () => {
    const style = document.createElement("style");
    beforeAll(() => {
        style.textContent = readFileSync(resolve("src/page/style.css"), "utf8");
        document.head.append(style);
    });
    afterAll(() => style.remove());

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

    it("leaves a new link let go on empty canvas dangling, with no edit until it's finished on a card", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13");
        drag(handle("PLAT-14", "source"), pane);
        await waitFor(() => expect(dangling()).not.toBeNull());
        expect(document.querySelector(".react-flow__node-ghost")).not.toBeNull();
        expect(card("PLAT-14").classList.contains("arrow-end")).toBe(true);
        expect(store.getState().ops).toEqual([]);

        drag(looseEnd(), () => overCard("PLAT-13"));
        await waitFor(() => expect(store.getState().ops).toHaveLength(1));
        expect(store.getState().ops[0]).toMatchObject({ op: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" });
        await waitFor(() => expect(dangling()).toBeNull());
        expect(document.querySelector(".react-flow__node-ghost")).toBeNull();
        expect(store.getState().past).toHaveLength(1);
    });

    it("leaves a moved end let go on empty canvas dangling, its link's removal pending, and finishes the move as one undo step", async () => {
        const store = await open();
        await both(store, "PLAT-8", "PLAT-9", "PLAT-7");
        fireEvent.click(arrow("PLAT-8->PLAT-9"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        drag(gripAt("target"), pane);
        await waitFor(() => expect(dangling()).not.toBeNull());
        expect(store.getState().ops).toEqual([
            expect.objectContaining({ op: "removeBlocker", item: "PLAT-9", blocker: "PLAT-8" }),
        ]);
        expect(store.getState().arrow).toBeNull();
        expect(store.getState().past).toHaveLength(1);

        // Picked up and let go on the canvas again, it stays dangling; on a card, the move is made.
        drag(looseEnd(), pane);
        await new Promise((r) => setTimeout(r, 20));
        expect(dangling()).not.toBeNull();
        drag(looseEnd(), () => overCard("PLAT-7"));
        await waitFor(() => expect(store.getState().ops).toHaveLength(2));
        expect(store.getState().ops.map((o) => [o.op, "blocker" in o ? o.blocker : null, o.item])).toEqual([
            ["removeBlocker", "PLAT-8", "PLAT-9"],
            ["addBlocker", "PLAT-8", "PLAT-7"],
        ]);
        expect(store.getState().past).toHaveLength(1);
        await waitFor(() => expect(document.querySelector('[data-edge="PLAT-8->PLAT-7"].sel')).not.toBeNull());
        expect(dangling()).toBeNull();
        act(() => store.getState().undo());
        expect(store.getState().ops).toEqual([]);
    });

    it("moves a start the same way, the end that stayed keeping its item", async () => {
        const store = await open();
        await both(store, "PLAT-8", "PLAT-9", "PLAT-5");
        fireEvent.click(arrow("PLAT-8->PLAT-9"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        drag(gripAt("source"), pane);
        await waitFor(() => expect(dangling()).not.toBeNull());
        drag(looseEnd("source"), () => overCard("PLAT-5"));
        await waitFor(() => expect(store.getState().ops).toHaveLength(2));
        expect(store.getState().ops[1]).toMatchObject({ op: "addBlocker", item: "PLAT-9", blocker: "PLAT-5" });
    });

    it("keeps a refused finish dangling, saying why", async () => {
        const store = await open();
        await both(store, "PLAT-1", "PLAT-12");
        drag(handle("PLAT-1", "source"), pane);
        await waitFor(() => expect(dangling()).not.toBeNull());
        drag(looseEnd(), () => overCard("PLAT-12"));
        await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/PLAT-1 already blocks PLAT-12/));
        expect(dangling()).not.toBeNull();
        expect(store.getState().ops).toEqual([]);
    });

    it("discards it on Escape, leaving a moved end's removal pending", async () => {
        const store = await open();
        await both(store, "PLAT-8", "PLAT-9");
        fireEvent.click(arrow("PLAT-8->PLAT-9"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        drag(gripAt("target"), pane);
        await waitFor(() => expect(dangling()).not.toBeNull());
        pressKey("Escape");
        await waitFor(() => expect(dangling()).toBeNull());
        expect(store.getState().ops).toHaveLength(1);
    });

    it("discards it on Delete, a click on the canvas, a new selection, and an undo of its removal", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13", "PLAT-8", "PLAT-9");
        const leave = async () => {
            drag(handle("PLAT-14", "source"), pane);
            await waitFor(() => expect(dangling()).not.toBeNull());
        };
        await leave();
        pressKey("Delete");
        await waitFor(() => expect(dangling()).toBeNull());
        await leave();
        fireEvent.click(pane());
        await waitFor(() => expect(dangling()).toBeNull());
        await leave();
        act(() => store.getState().select("PLAT-13"));
        await waitFor(() => expect(dangling()).toBeNull());

        fireEvent.click(arrow("PLAT-8->PLAT-9"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        drag(gripAt("target"), pane);
        await waitFor(() => expect(dangling()).not.toBeNull());
        act(() => store.getState().undo());
        await waitFor(() => expect(dangling()).toBeNull());
        expect(store.getState().ops).toEqual([]);
    });

    it("drops the step altogether when a moved end is finished back on its own card", async () => {
        const store = await open();
        await both(store, "PLAT-8", "PLAT-9");
        fireEvent.click(arrow("PLAT-8->PLAT-9"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        drag(gripAt("target"), pane);
        await waitFor(() => expect(dangling()).not.toBeNull());
        drag(looseEnd(), () => overCard("PLAT-9"));
        await waitFor(() => expect(dangling()).toBeNull());
        expect(store.getState().ops).toEqual([]);
        expect(store.getState().past).toEqual([]);
    });

    it("keeps one at a time: a new link let go discards the first", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13");
        drag(handle("PLAT-14", "source"), pane);
        await waitFor(() => expect(dangling()).not.toBeNull());
        drag(handle("PLAT-13", "source"), pane);
        await waitFor(() => expect(card("PLAT-13").classList.contains("arrow-end")).toBe(true));
        expect(document.querySelectorAll('[data-edge="ig:dangling"]')).toHaveLength(1);
        expect(card("PLAT-14").classList.contains("arrow-end")).toBe(false);
    });

    it("discards it when click-to-connect starts another link", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13");
        drag(handle("PLAT-14", "source"), pane);
        await waitFor(() => expect(dangling()).not.toBeNull());
        fireEvent.click(handle("PLAT-13", "source"));
        await waitFor(() => expect(dangling()).toBeNull());
    });
});

/** `other` with PLAT-3 given a URL and a long body. */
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

/** Picks `option` in the panel's select named `name` (MUI's Select opens on a mouse down). */
function choose(name: string, option: string) {
    fireEvent.mouseDown(within(panel()).getByRole("combobox", { name }));
    const list = screen.getByRole("listbox");
    fireEvent.click(within(list).getByRole("option", { name: new RegExp(`^${option}$`) }));
    // A multi select's menu stays open: Escape closes it.
    if (screen.queryByRole("listbox") !== null) fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
}

function withLongBody(): string {
    const doc = JSON.parse(other) as { items: { id: string; url?: string; body?: string }[] };
    const item = doc.items.find((i) => i.id === "PLAT-3")!;
    item.url = "https://example.com/acme/plat/3";
    item.body = Array.from({ length: 80 }, (_, i) => `Paragraph ${i + 1}.`).join("\n\n");
    return JSON.stringify(doc);
}

describe("the details' link and scroll (#57)", () => {
    const style = document.createElement("style");
    beforeAll(() => {
        style.textContent = readFileSync(resolve("src/page/style.css"), "utf8");
        document.head.append(style);
    });
    afterAll(() => style.remove());

    it("puts the link at the source at the top of the Details tab, above Title, and the body has no scroll box of its own", async () => {
        await open("PLAT-3", withLongBody());
        const details = panel().querySelector(".details")!;
        const link = within(panel()).getByRole("link", { name: "Open PLAT-3 at the source ↗" });
        expect(link.getAttribute("href")).toBe("https://example.com/acme/plat/3");
        // The details' first line, above Title, inside the body that scrolls (#120); not in the
        // title bar, which holds the headings, "Details" and "Changes (0)" (#103), and × alone.
        const bar = panel().querySelector<HTMLElement>(".panel-hd")!;
        expect(bar.contains(link)).toBe(false);
        expect(
            within(bar)
                .getAllByRole("tab")
                .map((t) => t.textContent),
        ).toEqual(["Details", "Changes (0)"]);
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
});

/**
 * What the pointer is over on an open box while a link is held (#68): its handle that covers the
 * box and takes the pointer, else its header's main button.
 */
function overBox(id: string): Element {
    for (const h of card(id).querySelectorAll(":scope > .react-flow__handle")) {
        const s = getComputedStyle(h);
        const covers = [s.top, s.right, s.bottom, s.left].every((v) => v === "-1px");
        if (covers && s.pointerEvents === "all") return h;
    }
    return card(id).querySelector(".box-main") ?? card(id);
}

describe("an open box takes a dropped link (#68)", () => {
    const style = document.createElement("style");
    beforeAll(() => {
        style.textContent = readFileSync(resolve("src/page/style.css"), "utf8");
        document.head.append(style);
    });
    afterAll(() => style.remove());

    it("spreads its handle over the box while a link is held, the cards inside keeping their own", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13");
        expect(card("PLAT-12").classList.contains("box")).toBe(true);
        const graph = document.querySelector(".graph")!;
        expect(overBox("PLAT-12").classList.contains("box-main")).toBe(true);
        const hits = [...document.querySelectorAll(".link-hit")];
        expect(hits.length).toBeGreaterThan(0);
        expect(hits.every((h) => getComputedStyle(h).pointerEvents !== "none")).toBe(true);
        fireEvent.click(handle("PLAT-14", "source"));
        await waitFor(() => expect(graph.getAttribute("data-connecting")).toBe("source"));
        expect(overBox("PLAT-12")).toBe(handle("PLAT-12", "target"));
        expect(overCard("PLAT-13")).toBe(handle("PLAT-13", "target"));
        expect(getComputedStyle(handle("PLAT-12", "source")).pointerEvents).toBe("none");
        // An arrow across the box's inside doesn't stand over its covering handle.
        expect(hits.every((h) => getComputedStyle(h).pointerEvents === "none")).toBe(true);
    });

    it("starts no link from a box: a link starts from a card's dot", async () => {
        const store = await open();
        await both(store, "PLAT-13");
        fireEvent.click(handle("PLAT-12", "source"));
        await act(() => new Promise((r) => setTimeout(r, 50)));
        expect(document.querySelector(".graph")!.getAttribute("data-connecting")).toBeNull();
        expect(getComputedStyle(handle("PLAT-12", "source")).pointerEvents).toBe("none");
    });

    it("links a new link dropped on it to the box's own item, and one dropped on a card inside to that card", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13");
        drag(handle("PLAT-14", "source"), () => overBox("PLAT-12"));
        await waitFor(() => expect(store.getState().ops).toHaveLength(1));
        expect(store.getState().ops[0]).toMatchObject({ op: "addBlocker", item: "PLAT-12", blocker: "PLAT-14" });
        drag(handle("PLAT-14", "source"), () => overCard("PLAT-13"));
        await waitFor(() => expect(store.getState().ops).toHaveLength(2));
        expect(store.getState().ops[1]).toMatchObject({ op: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" });
        act(() => store.getState().undo());
        act(() => store.getState().undo());
        expect(store.getState().ops).toEqual([]);
    });

    it("says why a drop on it is refused: a link already there, or one from inside it", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13");
        // PLAT-13 is inside PLAT-12: a link between an item and its own parent.
        drag(handle("PLAT-13", "source"), () => overBox("PLAT-12"));
        await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/PLAT-13/));
        expect(store.getState().ops).toEqual([]);
        drag(handle("PLAT-14", "source"), () => overBox("PLAT-12"));
        await waitFor(() => expect(store.getState().ops).toHaveLength(1));
        drag(handle("PLAT-14", "source"), () => overBox("PLAT-12"));
        await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/PLAT-14 already blocks PLAT-12/));
        expect(store.getState().ops).toHaveLength(1);
    });

    it("moves an arrow's end dropped on it to the box's own item, as one undo step", async () => {
        const store = await open();
        await both(store, "PLAT-8", "PLAT-9", "PLAT-13");
        fireEvent.click(arrow("PLAT-8->PLAT-9"));
        await waitFor(() => expect(store.getState().arrow?.editable).toBe(true));
        drag(gripAt("target"), () => overBox("PLAT-12"));
        await waitFor(() => expect(store.getState().ops).toHaveLength(2));
        expect(store.getState().ops).toEqual([
            expect.objectContaining({ op: "removeBlocker", item: "PLAT-9", blocker: "PLAT-8" }),
            expect.objectContaining({ op: "addBlocker", item: "PLAT-12", blocker: "PLAT-8" }),
        ]);
        expect(store.getState().past).toHaveLength(1);
    });

    it("finishes a dangling arrow whose loose end is dropped on it", async () => {
        const store = await open();
        await both(store, "PLAT-14", "PLAT-13");
        drag(handle("PLAT-14", "source"), pane);
        await waitFor(() => expect(dangling()).not.toBeNull());
        drag(looseEnd(), () => overBox("PLAT-12"));
        await waitFor(() => expect(store.getState().ops).toHaveLength(1));
        expect(store.getState().ops[0]).toMatchObject({ op: "addBlocker", item: "PLAT-12", blocker: "PLAT-14" });
        await waitFor(() => expect(dangling()).toBeNull());
    });
});
