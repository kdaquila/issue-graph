// @vitest-environment jsdom
// The page of a repository and the home page (#140): a first visit, a saved snapshot shown while a
// fresh one is fetched, the view kept as it takes its place, failures, and the repositories' list.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ELK from "elkjs/lib/elk.bundled.js";
import { createElement } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { App } from "../src/page/App.tsx";
import { STATUS } from "../src/page/filters.ts";
import type { LayoutEngine } from "../src/page/layout.ts";
import { createGraphStore } from "../src/page/store.ts";

const other = JSON.parse(readFileSync(resolve("fixtures/other/input.json"), "utf8")) as Input;
const elk = new ELK();
const engine: LayoutEngine = (g) => elk.layout(g);
const PATH = "/acme/app";

beforeAll(() => {
    // What React Flow needs from a browser that jsdom lacks (as tests/page.test.ts).
    globalThis.ResizeObserver ??= class {
        readonly callback: ResizeObserverCallback;
        constructor(callback: ResizeObserverCallback) {
            this.callback = callback;
        }
        observe(target: Element) {
            const size = [{ inlineSize: 1200, blockSize: 800 }];
            this.callback(
                [
                    { target, contentRect: { width: 1200, height: 800 }, borderBoxSize: size, contentBoxSize: size },
                ] as unknown as ResizeObserverEntry[],
                this as unknown as ResizeObserver,
            );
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
    ] as const)
        Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
});
afterEach(() => {
    cleanup();
    localStorage.clear();
});

/** The fixture as a snapshot taken at `asOf`, changed by `change`. */
function snapshot(asOf: string, change: (doc: Input) => void = () => {}): Input {
    const doc = structuredClone(other);
    doc.source.asOf = asOf;
    change(doc);
    return doc;
}
const OLD = "2026-12-20T10:00:00Z";
const NEW = "2026-12-20T13:00:00Z";
const now = () => Date.parse(NEW);

/** A server holding `saved`; each refresh waits for the test to answer it. */
function fakeServer(saved: Input | null) {
    const refreshes: PromiseWithResolvers<Response>[] = [];
    const asked: string[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
        asked.push(`${init?.method ?? "GET"} ${url}`);
        if (init?.method === "POST") {
            const answer = Promise.withResolvers<Response>();
            refreshes.push(answer);
            return answer.promise;
        }
        return saved === null ? new Response(null, { status: 204 }) : Response.json(saved);
    }) as typeof fetch;
    const answer = async (response: Response) => {
        await waitFor(() => expect(refreshes.length).toBeGreaterThan(0));
        await act(async () => refreshes.shift()!.resolve(response));
    };
    return {
        fetcher,
        asked,
        succeed: (doc: Input) => answer(Response.json(doc)),
        fail: (message: string) => answer(Response.json({ message }, { status: 502 })),
    };
}

const card = (id: string) => document.querySelector<HTMLElement>(`[data-item="${id}"]`);
const status = () => screen.getByRole("status", { name: "Status" }).querySelector(".source")!.textContent;
const settled = () => act(() => new Promise((r) => setTimeout(r, 400)));

function viewport(): { x: number; y: number; zoom: number } {
    const t = document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "";
    const m = /translate\(([-\d.e]+)px(?:,\s*([-\d.e]+)px)?\)\s*scale\(([-\d.e]+)\)/.exec(t);
    if (m === null) throw new Error(`no viewport in "${t}"`);
    return { x: Number(m[1]), y: Number(m[2] ?? 0), zoom: Number(m[3]) };
}

/** Where a node's top left sits on screen. */
function onScreen(id: string): { x: number; y: number } {
    const t = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)?.style.transform ?? "";
    const m = /translate\(([-\d.e]+)px(?:,\s*([-\d.e]+)px)?\)/.exec(t);
    if (m === null) throw new Error(`no node ${id}`);
    const v = viewport();
    return { x: v.x + Number(m[1]) * v.zoom, y: v.y + Number(m[2] ?? 0) * v.zoom };
}

describe("a repository's page", () => {
    it("shows progress on a first visit, then the graph", async () => {
        const server = fakeServer(null);
        render(createElement(App, { engine, fetcher: server.fetcher, path: PATH, now }));
        expect(await screen.findByRole("progressbar", { name: "Reading acme/app" })).toBeTruthy();
        expect(document.title).toBe("acme/app · Issue Graph");
        await server.succeed(snapshot(NEW));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        expect(status()).toBe("As of just now");
        expect(server.asked).toEqual(["GET /data/projects/acme/app", "POST /data/projects/acme/app/refresh"]);
    });

    it("says why a first visit failed in the graph's place, and tries again", async () => {
        const server = fakeServer(null);
        render(createElement(App, { engine, fetcher: server.fetcher, path: PATH, now }));
        await server.fail("GitHub can't be reached.");
        expect((await screen.findByRole("alert")).textContent).toBe("GitHub can't be reached.");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findByRole("progressbar")).toBeTruthy();
        await server.succeed(snapshot(NEW));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
    });

    it("shows the saved graph at once, refreshing, and the same one again changes nothing", async () => {
        const store = createGraphStore();
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        expect(status()).toBe("As of 3 h ago, refreshing…");
        const { analysis } = store.getState();
        await server.succeed(snapshot(OLD));
        expect(status()).toBe("As of 3 h ago");
        expect(store.getState().analysis).toBe(analysis);
    });

    it("keeps the selection, zoom, position, open boxes, filters and card chip as fresh data arrives", async () => {
        const store = createGraphStore(localStorage);
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        const s = store.getState();
        act(() => {
            s.setPicks(STATUS, []);
            s.setCardChip("type");
            s.toggle("PLAT-1");
        });
        await waitFor(() => expect(card("PLAT-2")).toBeTruthy());
        await settled();
        act(() => s.select("PLAT-2"));
        // Zoomed in, off the fitted view.
        fireEvent.click(document.querySelector(".react-flow__controls-zoomin")!);
        await settled();
        const before = { view: viewport(), at: onScreen("PLAT-2"), state: store.getState() };

        // A new blocker first in the file moves everything in the layout, and a title changed.
        await server.succeed(
            snapshot(NEW, (doc) => {
                const item = doc.items.find((i) => i.id === "PLAT-2")!;
                item.title = "Changed at the source";
                doc.items.unshift({ ...structuredClone(item), id: "NEW-1", key: "NEW-1", parent: null, blockedBy: [] });
                doc.items.find((i) => i.id === "PLAT-1")!.blockedBy.push("NEW-1");
            }),
        );
        await waitFor(() => expect(card("NEW-1")).toBeTruthy());
        expect(card("PLAT-2")!.textContent).toMatch(/Changed at the source/);
        await settled();
        const after = store.getState();
        expect(status()).toBe("As of just now");
        expect(after.selected).toBe("PLAT-2");
        expect([...after.expanded]).toEqual([...before.state.expanded]);
        expect(after.filters).toEqual(before.state.filters);
        expect(after.cardChip).toBe("type");
        expect(viewport().zoom).toBe(before.view.zoom);
        // The view moved by as much as the layout did: the selected card is where it was.
        expect(viewport().x).not.toBeCloseTo(before.view.x, 0);
        expect(onScreen("PLAT-2").x).toBeCloseTo(before.at.x, 3);
        expect(onScreen("PLAT-2").y).toBeCloseTo(before.at.y, 3);
    });

    it("clears a selection and picks that are gone, keeps the rest, and pending edits stay", async () => {
        const store = createGraphStore();
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        const gone = other.items.find(
            (i) => !other.items.some((x) => x.parent === i.id || x.blockedBy.includes(i.id)),
        )!;
        act(() => {
            store.getState().toggle("PLAT-1");
            store.getState().edit({ kind: "setTitle", item: "PLAT-1", title: "Mine" });
            store.getState().jump(gone.id);
        });
        await server.succeed(
            snapshot(NEW, (doc) => {
                doc.items = doc.items.filter((i) => i.id !== gone.id);
            }),
        );
        await waitFor(() => expect(status()).toBe("As of just now"));
        const after = store.getState();
        expect(after.selected).toBeNull();
        expect(after.expanded.has("PLAT-1")).toBe(true);
        expect(after.edits).toHaveLength(1);
        expect(after.input!.items.find((i) => i.id === "PLAT-1")!.title).toBe("Mine");
        // Undo still works over the new snapshot.
        act(() => after.undo());
        expect(store.getState().input!.items.find((i) => i.id === "PLAT-1")!.title).not.toBe("Mine");
    });

    it("takes the new default for Status while it's the default (a status added since)", async () => {
        const store = createGraphStore();
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        await server.succeed(
            snapshot(NEW, (doc) => void doc.meta.statuses.push({ id: "extra", name: "Extra", category: "open" })),
        );
        await waitFor(() => expect(store.getState().filters.picks[STATUS]).toContain("extra"));
        expect(store.getState().filters).toEqual(store.getState().defaultFilters);
    });

    it("keeps the graph when a refresh fails, with its age and why, and Try again keeps the view", async () => {
        const store = createGraphStore();
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        act(() => store.getState().select("PLAT-1"));
        await server.fail("gh isn't signed in to GitHub.");
        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toMatch(/Not refreshed.*gh isn't signed in to GitHub\./);
        expect(card("PLAT-1")).toBeTruthy();
        expect(status()).toBe("As of 3 h ago");
        fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
        await waitFor(() => expect(status()).toBe("As of 3 h ago, refreshing…"));
        expect(screen.queryByRole("alert")).toBeNull();
        expect(store.getState().selected).toBe("PLAT-1");
        await server.succeed(snapshot(NEW));
        await waitFor(() => expect(status()).toBe("As of just now"));
        expect(store.getState().selected).toBe("PLAT-1");
        // The saved snapshot was read once: only the refresh ran again.
        expect(server.asked.filter((a) => a.startsWith("GET"))).toHaveLength(1);
    });

    it("says so when the app's own server has stopped", async () => {
        const stopped = (() => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch;
        render(createElement(App, { engine, fetcher: stopped, path: PATH, now }));
        expect((await screen.findByRole("alert")).textContent).toMatch(/npm run serve/);
    });
});

/** A server at `/` with these repositories opened before. */
const home = (opened: { name: string; asOf: string }[]) =>
    (async (url: string) =>
        url === "/data/projects" ? Response.json(opened) : new Response(null, { status: 204 })) as typeof fetch;

describe("the home page", () => {
    it("lists the repositories opened before, each a link with its age", async () => {
        const list = [
            { name: "Acme/App", asOf: NEW },
            { name: "acme/docs", asOf: OLD },
        ];
        render(createElement(App, { engine, fetcher: home(list), path: "/", now }));
        const links = within(await screen.findByRole("list", { name: "Opened before" })).getAllByRole("link");
        expect(links.map((a) => [a.getAttribute("href"), a.textContent])).toEqual([
            ["/Acme/App", "Acme/Appjust now"],
            ["/acme/docs", "acme/docs3 h ago"],
        ]);
        expect(document.title).toBe("Issue Graph");
        // The mark and the name lead back here from a repository.
        expect(screen.getByRole("link", { name: /Issue Graph/ }).getAttribute("href")).toBe("/");
    });

    it("opens what's typed as owner/name, and refuses anything else", async () => {
        const went: string[] = [];
        render(createElement(App, { engine, fetcher: home([]), path: "/", now, go: (p) => void went.push(p) }));
        const box = await screen.findByRole("textbox", { name: "Open a repository" });
        expect(await screen.findByText("The repositories you open are listed here.")).toBeTruthy();
        fireEvent.change(box, { target: { value: "acme" } });
        fireEvent.click(screen.getByRole("button", { name: "Open" }));
        expect(screen.getByText("Type it as owner/name.")).toBeTruthy();
        expect(went).toEqual([]);
        fireEvent.change(box, { target: { value: " acme/app " } });
        expect(screen.queryByText("Type it as owner/name.")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Open" }));
        expect(went).toEqual(["/acme/app"]);
    });

    it("says so at an address that's neither", async () => {
        render(createElement(App, { engine, fetcher: home([]), path: "/acme", now }));
        expect((await screen.findByRole("alert")).textContent).toMatch(/no page at this address/);
        expect(screen.getByRole("textbox", { name: "Open a repository" })).toBeTruthy();
    });
});
