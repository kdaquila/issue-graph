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
import { choices } from "../src/page/home-list.ts";
import { analyse } from "../src/core/analyse.ts";
import { CARD, holdView, type Layout, type LayoutEngine } from "../src/page/layout.ts";
import { UPDATED_MS } from "../src/page/StatusBar.tsx";
import { createGraphStore, type SelectedArrow } from "../src/page/store.ts";
import { buildView } from "../src/page/view.ts";
import type { Opened } from "../src/server/snapshots.ts";
import type { Listed } from "../src/server/source.ts";
import { analysisOf, putSnapshot, showSnapshot } from "./helpers.ts";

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
        refreshes,
        answer,
        succeed: (doc: Input) => answer(Response.json(doc)),
        fail: (message: string) => answer(Response.json({ message }, { status: 502 })),
    };
}

/** A refresh's answer sent a piece at a time (#163). */
function streamed() {
    let out!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (out = c) });
    return {
        response: new Response(body),
        send: (text: string) => act(async () => out.enqueue(new TextEncoder().encode(text))),
        end: () => act(async () => out.close()),
        cut: () => act(async () => out.error(new TypeError("network error"))),
    };
}

const card = (id: string) => document.querySelector<HTMLElement>(`[data-item="${id}"]`);
/** The graph, while a newer picture of it is being laid out. */
const pending = () => document.querySelector(".graph[data-pending]");
const status = () => screen.getByRole("status", { name: "Status" }).querySelector(".source")!.textContent;
/** The page hidden as the person goes elsewhere, then shown again, `whole` from the browser's cache or not. */
const leave = () => void window.dispatchEvent(new Event("pagehide"));
const comeBack = (whole: boolean) =>
    void window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: whole }));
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

/** A refresh's answer, taken at `asOf`, whose first item has this title. */
const named = (title: string, asOf: string) =>
    Response.json(snapshot(asOf, (doc) => void (doc.items[0]!.title = title)));

describe("a repository's page", () => {
    it("shows progress on a first visit, then the graph", async () => {
        const server = fakeServer(null);
        render(createElement(App, { engine, fetcher: server.fetcher, path: PATH, now }));
        expect(await screen.findByRole("progressbar", { name: "Reading acme/app" })).toBeTruthy();
        expect(document.title).toBe("acme/app · Issue Graph");
        await server.succeed(snapshot(NEW));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        expect(status()).toBe("As of just now");
        expect(server.asked).toEqual(["GET /-/projects/acme/app", "POST /-/projects/acme/app/refresh"]);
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
        const analysis = analysisOf(store, PATH);
        await server.succeed(snapshot(OLD));
        expect(status()).toBe("As of 3 h ago");
        expect(analysisOf(store, PATH)).toBe(analysis);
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
        // To a twentieth of a pixel: jsdom keeps six digits of a transform.
        expect(onScreen("PLAT-2").x).toBeCloseTo(before.at.x, 1);
        expect(onScreen("PLAT-2").y).toBeCloseTo(before.at.y, 1);
    });

    it("fills a line and counts the issues as they're read, then says Updated for a moment (#163)", async () => {
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, fetcher: server.fetcher, path: PATH, now }));
        const answer = streamed();
        await server.answer(answer.response);
        // Not at once: a refresh soon over would only flash it.
        expect(screen.queryByRole("progressbar")).toBeNull();
        const line = await screen.findByRole("progressbar", { name: "Refreshing" });
        expect(line.getAttribute("aria-valuenow")).toBeNull();
        expect(status()).toBe("As of 3 h ago, refreshing…");

        await answer.send('{"read":25,"to');
        await answer.send('tal":50}\n');
        await waitFor(() => expect(status()).toBe("As of 3 h ago, refreshing, 25 of 50 issues…"));
        const filling = screen.getByRole("progressbar", { name: "Refreshing" });
        expect(filling.getAttribute("aria-valuenow")).toBe("50");
        expect(filling.getAttribute("aria-valuetext")).toBe("25 of 50 issues");

        await answer.send('{"read":50,"total":50}\n' + JSON.stringify(snapshot(NEW)) + "\n");
        await answer.end();
        await waitFor(() => expect(status()).toBe("As of just now"));
        const bar = screen.getByRole("status", { name: "Status" });
        expect(within(bar).getByText("Updated").closest("[aria-live=off]")).toBeNull();
        // Complete, then gone.
        expect(document.querySelector(".refresh-line .done")).toBeTruthy();
        await waitFor(() => expect(document.querySelector(".refresh-line")).toBeNull(), { timeout: 2000 });
        await waitFor(() => expect(within(bar).queryByText("Updated")).toBeNull(), { timeout: UPDATED_MS + 1000 });
    }, 15_000);

    it("shows no line for a refresh soon over, and no Updated for the same graph again (#163)", async () => {
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, fetcher: server.fetcher, path: PATH, now }));
        await server.succeed(snapshot(OLD));
        await waitFor(() => expect(status()).toBe("As of 3 h ago"));
        await settled();
        expect(document.querySelector(".refresh-line")).toBeNull();
        expect(screen.queryByText("Updated")).toBeNull();
    });

    it("says why when a refresh fails after a count, or its server stops, and takes the line away (#163)", async () => {
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, fetcher: server.fetcher, path: PATH, now }));
        const answer = streamed();
        await server.answer(answer.response);
        await answer.send('{"read":25,"total":50}\n');
        await screen.findByRole("progressbar");
        await answer.send('{"message":"GitHub can\'t be reached."}\n');
        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toMatch(/Not refreshed.*GitHub can't be reached\./);
        expect(status()).toBe("As of 3 h ago");
        expect(screen.queryByRole("progressbar")).toBeNull();

        for (const stop of ["end", "cut"] as const) {
            fireEvent.click(screen.getByRole("button", { name: "Try again" }));
            // The last try's count is gone.
            // oxlint-disable-next-line no-await-in-loop
            await waitFor(() => expect(status()).toBe("As of 3 h ago, refreshing…"));
            const stopped = streamed();
            // oxlint-disable-next-line no-await-in-loop
            await server.answer(stopped.response);
            // oxlint-disable-next-line no-await-in-loop
            await stopped.send('{"read":25,"total":50}\n');
            // oxlint-disable-next-line no-await-in-loop
            await stopped[stop]();
            // oxlint-disable-next-line no-await-in-loop
            expect((await screen.findByRole("alert")).textContent).toMatch(/The app's own server/);
        }
    });

    it("counts the issues on a first visit too (#163)", async () => {
        const server = fakeServer(null);
        render(createElement(App, { engine, fetcher: server.fetcher, path: PATH, now }));
        const answer = streamed();
        await server.answer(answer.response);
        await answer.send('{"read":10,"total":40}\n');
        expect(await screen.findByText("Read 10 of 40 issues")).toBeTruthy();
        expect(screen.getByRole("progressbar", { name: "Reading acme/app" }).getAttribute("aria-valuenow")).toBe("25");
        await answer.send(JSON.stringify(snapshot(NEW)));
        await answer.end();
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        expect(screen.queryByText("Updated")).toBeNull();
    });

    it("refreshes from the button left of the address bar, the view not moving at any moment (#165)", async () => {
        const store = createGraphStore();
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        const button = screen.getByRole("button", { name: "Refresh" });
        expect(button.nextElementSibling).toBe(screen.getByRole("group", { name: "Address" }));
        // The page's own refresh is still running: a press starts no second one.
        expect(button.getAttribute("aria-disabled")).toBe("true");
        fireEvent.click(button);
        await server.succeed(snapshot(OLD));
        await waitFor(() => expect(button.getAttribute("aria-disabled")).toBe("false"));
        expect(server.asked).toEqual(["GET /-/projects/acme/app", "POST /-/projects/acme/app/refresh"]);

        // Off the fitted view, where a fit would show.
        fireEvent.click(document.querySelector(".react-flow__controls-zoomin")!);
        await settled();
        const pane = document.querySelector<HTMLElement>(".react-flow__viewport")!;
        const before = pane.style.transform;
        const seen = new Set<string>();
        const watch = new MutationObserver(() => seen.add(pane.style.transform));
        watch.observe(pane, { attributes: true, attributeFilter: ["style"] });
        button.focus();
        fireEvent.click(button);
        expect(document.activeElement).toBe(button);
        // It asks for a new one, however young the last.
        expect(server.asked.at(-1)).toBe("POST /-/projects/acme/app/refresh?anew");
        await server.answer(named("Changed at the source", NEW));
        await waitFor(() => expect(analysisOf(store, PATH)!.model.input.source.asOf).toBe(NEW));
        await settled();
        watch.disconnect();
        expect([...seen].filter((t) => t !== before)).toEqual([]);
        expect(pane.style.transform).toBe(before);
        expect(status()).toBe("As of just now");
    });

    it("says nothing on the canvas while a refresh is laid out, unlike a box opened (#165)", async () => {
        const store = createGraphStore();
        const server = fakeServer(snapshot(OLD));
        let hold: Promise<void> | null = null;
        const slow: LayoutEngine = async (g) => {
            await hold;
            return engine(g);
        };
        render(createElement(App, { engine: slow, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        const gate = Promise.withResolvers<void>();
        hold = gate.promise;
        await server.succeed(snapshot(NEW));
        await waitFor(() => expect(pending()).toBeTruthy());
        expect(screen.queryByText("Laying out…")).toBeNull();
        await act(async () => gate.resolve());
        await waitFor(() => expect(pending()).toBeNull());
        const next = Promise.withResolvers<void>();
        hold = next.promise;
        act(() => store.getState().toggle("PLAT-1"));
        expect(screen.getByText("Laying out…")).toBeTruthy();
        await act(async () => next.resolve());
        await waitFor(() => expect(pending()).toBeNull());
    });

    it("opens on its first view at once, not moving to it (#165)", async () => {
        const server = fakeServer(snapshot(OLD));
        const seen = new Set<string>();
        const watch = new MutationObserver(() => {
            const at = document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;
            if (at !== undefined && card("PLAT-1") !== null) seen.add(at);
        });
        watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] });
        render(createElement(App, { engine, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        await settled();
        watch.disconnect();
        // Where React Flow starts, and the view: nothing between.
        expect(seen.size).toBeLessThanOrEqual(2);
    });

    it("clears a selection that's gone, and keeps the rest", async () => {
        const store = createGraphStore();
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        const gone = other.items.find(
            (i) => !other.items.some((x) => x.parent === i.id || x.blockedBy.includes(i.id)),
        )!;
        act(() => {
            store.getState().toggle("PLAT-1");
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

    it("drops an earlier address's answer that comes after the latest one's", async () => {
        const store = createGraphStore();
        const server = fakeServer(null);
        const page = (path: string) => createElement(App, { engine, store, fetcher: server.fetcher, path, now });
        const { rerender } = render(page(PATH));
        await waitFor(() => expect(server.asked).toHaveLength(2));
        rerender(page("/acme/docs"));
        await waitFor(() => expect(server.asked).toHaveLength(4));
        const [early, late] = server.refreshes.splice(0);
        await act(async () => late!.resolve(named("The latest", NEW)));
        await waitFor(() => expect(card("PLAT-1")).toBeTruthy());
        await act(async () => early!.resolve(named("The earlier", OLD)));
        await settled();
        expect(analysisOf(store, "/acme/docs")!.model.input.items[0]!.title).toBe("The latest");
    });

    it("lands on what a jump asked for when the swap comes while the view is still moving", async () => {
        const store = createGraphStore();
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-12")).toBeTruthy());
        await settled();
        const start = viewport();
        act(() => store.getState().jump("PLAT-12"));
        await waitFor(() => expect(viewport()).not.toEqual(start), { interval: 5 });
        const midway = viewport();
        const fresh = snapshot(NEW, (doc) => {
            const item = doc.items.find((i) => i.id === "PLAT-12")!;
            doc.items.unshift({ ...structuredClone(item), id: "NEW-1", key: "NEW-1", blockedBy: [] });
            doc.items.find((i) => i.id === "PLAT-1")!.blockedBy.push("NEW-1");
        });
        act(() => putSnapshot(store, fresh, PATH));
        await waitFor(() => expect(card("NEW-1")).toBeTruthy());
        await settled();
        const { x, y } = onScreen("PLAT-12");
        const { zoom } = viewport();
        expect(viewport()).not.toEqual(midway);
        // In the middle of the 1200 by 800 view, as the jump asked.
        expect(x + (CARD.width / 2) * zoom).toBeCloseTo(600, 0);
        expect(y + (CARD.height / 2) * zoom).toBeCloseTo(400, 0);
    });

    it("refreshes a page the browser's Back brings back, keeping its graph; showing it at first doesn't", async () => {
        const store = createGraphStore();
        const server = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(server.refreshes).toHaveLength(1));
        act(() => store.getState().select("PLAT-1"));
        // Left while refreshing: the browser cuts the request off, which is no failure to show.
        act(() => leave());
        await act(async () => server.refreshes.shift()!.reject(new TypeError("Failed to fetch")));
        expect(screen.queryByRole("alert")).toBeNull();
        act(() => comeBack(false));
        await settled();
        expect(server.refreshes).toHaveLength(0);
        act(() => comeBack(true));
        expect(status()).toBe("As of 3 h ago, refreshing…");
        await server.succeed(snapshot(NEW));
        await waitFor(() => expect(status()).toBe("As of just now"));
        expect(store.getState().selected).toBe("PLAT-1");
    });

    it("keeps the keyboard's place as Try again goes, and one main landmark throughout", async () => {
        const server = fakeServer(null);
        render(createElement(App, { engine, fetcher: server.fetcher, path: PATH, now }));
        await screen.findByRole("progressbar");
        expect(within(screen.getByRole("main")).getByRole("status").textContent).toMatch(/Reading acme\/app/);
        await server.fail("GitHub can't be reached.");
        const first = await screen.findByRole("button", { name: "Try again" });
        first.focus();
        fireEvent.click(first);
        await screen.findByRole("progressbar");
        expect(document.activeElement).toBe(screen.getByRole("main"));
        cleanup();

        const later = fakeServer(snapshot(OLD));
        render(createElement(App, { engine, fetcher: later.fetcher, path: PATH, now }));
        await later.fail("GitHub can't be reached.");
        const again = await screen.findByRole("button", { name: "Try again" });
        again.focus();
        fireEvent.click(again);
        await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
        expect(document.activeElement).toBe(screen.getByRole("status", { name: "Status" }));
    });

    it("says so when the app's own server has stopped", async () => {
        const stopped = (() => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch;
        render(createElement(App, { engine, fetcher: stopped, path: PATH, now }));
        expect((await screen.findByRole("alert")).textContent).toMatch(/npm run start/);
    });
});

/** A store with a repository's saved snapshot on screen. */
const loaded = (input: Input, storage?: Storage) => {
    const store = createGraphStore(storage);
    showSnapshot(store, input);
    return store;
};
const viewOf = (expanded: string[]) =>
    buildView(analyse(other), { expanded: new Set(expanded), showDone: true, matches: null });
const layoutOf = (at: Record<string, [number, number]>): Layout => ({
    nodes: new Map(Object.entries(at).map(([id, [x, y]]) => [id, { x, y, ...CARD }])),
    edges: new Map(),
    width: 0,
    height: 0,
});

describe("what a fresh snapshot takes from the view", () => {
    const LINKS = [
        { blocker: "PLAT-1", item: "PLAT-12" },
        { blocker: "PLAT-2", item: "PLAT-13" },
    ];
    /** The fixture with both links there, merged into one arrow while their boxes are closed, or only some. */
    const linked = (asOf: string, kept = LINKS) =>
        snapshot(asOf, (doc) => {
            for (const { item } of LINKS)
                doc.items.find((i) => i.id === item)!.blockedBy = kept
                    .filter((l) => l.item === item)
                    .map((l) => l.blocker);
        });
    const ARROW: SelectedArrow = {
        id: "PLAT-1->PLAT-12",
        source: "PLAT-1",
        target: "PLAT-12",
        links: LINKS,
    };
    it.each([
        ["keeps an arrow whose links are there", LINKS, LINKS],
        ["keeps a merged arrow on the links it has left, its first gone", LINKS.slice(1), LINKS.slice(1)],
        ["keeps a merged arrow on the links it has left, its last gone", LINKS.slice(0, 1), LINKS.slice(0, 1)],
        ["clears an arrow with none left", [], undefined],
    ])("%s", (_, kept, links) => {
        const store = loaded(linked(OLD));
        store.getState().selectArrow(ARROW);
        showSnapshot(store, linked(NEW, kept));
        expect(store.getState().arrow?.links).toEqual(links);
    });

    it("keeps a merged arrow selected as drawn, a plain link once one is left", async () => {
        const store = createGraphStore();
        const server = fakeServer(linked(OLD));
        render(createElement(App, { engine, store, fetcher: server.fetcher, path: PATH, now }));
        await waitFor(() => expect(card("PLAT-12")).toBeTruthy());
        await settled();
        act(() => store.getState().selectArrow(ARROW));
        await server.succeed(linked(NEW, LINKS.slice(1)));
        await waitFor(() => expect(store.getState().arrow?.links).toHaveLength(1));
        await settled();
        expect(store.getState().arrow).toMatchObject({ id: ARROW.id, links: LINKS.slice(1) });
    });

    it("drops picks that are gone, with a note, and keeps the rest, saved so too", () => {
        const store = loaded(snapshot(OLD), localStorage);
        store.getState().setPicks("labels", ["backend", "ux"]);
        showSnapshot(
            store,
            snapshot(NEW, (doc) => {
                doc.meta.labels = doc.meta.labels!.filter((l) => l.id !== "backend");
                for (const i of doc.items) if (i.labels) i.labels = i.labels.filter((l) => l !== "backend");
            }),
        );
        const after = store.getState();
        expect(after.filters.picks["labels"]).toEqual(["ux"]);
        expect(after.filterNote).toMatch(/^1 saved filter pick no longer exists/);
        // The note is said once: a reload has nothing left to drop.
        const again = loaded(analysisOf(store)!.model.input, localStorage);
        expect(again.getState().filters.picks["labels"]).toEqual(["ux"]);
        expect(again.getState().filterNote).toBeNull();
        // Another swap, dropping nothing, leaves the note up.
        showSnapshot(store, structuredClone(analysisOf(store)!.model.input));
        expect(store.getState().filterNote).toBe(after.filterNote);
    });

    it("holds the selected item where it was, or its closed box; out of view, the one nearest the middle", () => {
        // PLAT-12 sits by the middle and PLAT-1 off it; the swap moves each its own way.
        const before = { view: viewOf([]), layout: layoutOf({ "PLAT-1": [50, 50], "PLAT-12": [600, 370] }) };
        const after = { view: viewOf([]), layout: layoutOf({ "PLAT-1": [150, 70], "PLAT-12": [600, 1370] }) };
        const at = { x: 0, y: 0, zoom: 1 };
        const size = { width: 1200, height: 800 };
        const held = (selected: string | null, from = at) => holdView(before, after, from, size, selected);
        expect(held("PLAT-1")).toEqual({ x: -100, y: -20, zoom: 1 });
        expect(held("PLAT-2")).toEqual({ x: -100, y: -20, zoom: 1 });
        expect(held(null)).toEqual({ x: 0, y: -1000, zoom: 1 });
        // Panned so PLAT-1 is off to the left: PLAT-12 is held, though PLAT-1 is selected.
        expect(held("PLAT-1", { x: -300, y: 0, zoom: 1 })).toEqual({ x: -300, y: -1000, zoom: 1 });
    });
});

const listed = (name: string, open: number, total = open, archived = false): Listed => ({
    name,
    open,
    total,
    archived,
});

/** A server at `/` with these repositories opened before, and `mine` the person's (none if it isn't given). */
const home = (opened: Opened[], mine: () => Response | Promise<Response> = () => Response.json([])) =>
    (async (url: string) =>
        url === "/-/projects"
            ? Response.json(opened)
            : url === "/-/mine"
              ? mine()
              : new Response(null, { status: 204 })) as typeof fetch;

const show = (fetcher: typeof fetch, path = "/") => {
    const went: string[] = [];
    render(createElement(App, { engine, fetcher, path, now, go: (p) => void went.push(p) }));
    return went;
};
const rows = () =>
    within(screen.getByRole("list", { name: "Your repositories" }))
        .getAllByRole("link")
        .map((a) => [a.getAttribute("href"), a.textContent]);
const theBox = () => screen.getByRole("combobox", { name: "Open a repository" });
const type = (value: string) => {
    theBox().focus();
    fireEvent.change(theBox(), { target: { value } });
};
const offered = () => screen.queryAllByRole("option").map((o) => o.textContent);

describe("the home page", () => {
    const MINE = [
        listed("acme/new", 4),
        listed("acme/app", 2, 5),
        listed("acme/bare", 0),
        listed("acme/old", 1, 3, true),
        listed("acme/done", 0, 7),
    ];

    it("lists those opened before at once, then the person's others with issues after them", async () => {
        const answer = Promise.withResolvers<Response>();
        const opened = [
            { name: "Acme/App", asOf: NEW },
            { name: "else/docs", asOf: OLD },
        ];
        show(home(opened, () => answer.promise));
        await screen.findByRole("link", { name: /Acme\/App/ });
        expect(rows()).toEqual([
            ["/Acme/App", "Acme/Appread just now"],
            ["/else/docs", "else/docsread 3 h ago"],
        ]);
        expect(screen.getByText("Looking for your repositories…")).toBeTruthy();
        await act(async () => answer.resolve(Response.json(MINE)));
        await screen.findByRole("link", { name: /acme\/new/ });
        // Not the archived one, nor the one with no issues.
        expect(rows()).toEqual([
            ["/Acme/App", "Acme/App2 openread just now"],
            ["/else/docs", "else/docsread 3 h ago"],
            ["/acme/new", "acme/new4 open"],
            ["/acme/done", "acme/done0 open"],
        ]);
        expect(screen.queryByText("Looking for your repositories…")).toBeNull();
        expect(document.title).toBe("Issue Graph");
        // The mark and the name lead back here from a repository.
        expect(screen.getByRole("link", { name: /Issue Graph/ }).getAttribute("href")).toBe("/");
    });

    it("keeps those opened before when the rest can't be read, and says why", async () => {
        const went = show(
            home([{ name: "acme/docs", asOf: OLD }], () =>
                Response.json({ message: "gh isn't signed in." }, { status: 502 }),
            ),
        );
        expect((await screen.findByRole("alert")).textContent).toBe(
            "Your repositories can't be listed. gh isn't signed in.",
        );
        expect(rows()).toHaveLength(1);
        expect(screen.queryByText("Looking for your repositories…")).toBeNull();
        // Any repository can still be typed.
        type("acme/app");
        fireEvent.click(screen.getByRole("button", { name: "Open" }));
        expect(went).toEqual(["/acme/app"]);
    });

    it("reads both lists again when the browser's Back brings the page back", async () => {
        const opened = [{ name: "acme/docs", asOf: OLD }];
        const mine = [listed("acme/new", 1)];
        show(home(opened, () => Response.json(mine)));
        await screen.findByRole("link", { name: /acme\/new/ });
        act(() => leave());
        opened.unshift({ name: "acme/app", asOf: NEW });
        mine[0] = listed("acme/new", 2);
        await act(async () => comeBack(true));
        expect(await screen.findByRole("link", { name: /acme\/app/ })).toBeTruthy();
        expect(await screen.findByRole("link", { name: /acme\/new.*2 open/ })).toBeTruthy();
    });

    it("searches all of them, narrowing as you type, with a word on each", async () => {
        const went = show(home([{ name: "else/docs", asOf: OLD }], () => Response.json(MINE)));
        await screen.findByRole("link", { name: /acme\/new/ });
        fireEvent.mouseDown(theBox());
        expect(offered()).toEqual([
            "else/docsopened before",
            "acme/new4 open",
            "acme/app2 open",
            "acme/bareno issues",
            "acme/old1 open, archived",
            "acme/done0 open",
        ]);
        type("BA");
        expect(offered()).toEqual(["acme/bareno issues"]);
        fireEvent.keyDown(theBox(), { key: "Enter" });
        expect(went).toEqual(["/acme/bare"]);
        type("old");
        fireEvent.click(screen.getByRole("option", { name: /acme\/old/ }));
        expect(went).toEqual(["/acme/bare", "/acme/old"]);
    });

    it("opens another's typed as owner/name, and refuses anything else", async () => {
        const went = show(home([]));
        expect(await screen.findByText(/^None of your repositories has issues,/)).toBeTruthy();
        type("acme");
        expect(screen.getByText("No match. Type another's as owner/name.")).toBeTruthy();
        fireEvent.blur(theBox());
        fireEvent.click(screen.getByRole("button", { name: "Open" }));
        expect(screen.getByText("Type it as owner/name.")).toBeTruthy();
        expect(went).toEqual([]);
        type(" acme/app ");
        expect(screen.queryByText("Type it as owner/name.")).toBeNull();
        expect(offered()).toEqual(["acme/appas typed"]);
        fireEvent.blur(theBox());
        // What's typed stays as the focus moves to Open.
        fireEvent.click(screen.getByRole("button", { name: "Open" }));
        expect(went).toEqual(["/acme/app"]);
    });

    it("opens the one the arrows reached by Open as by Enter, not the one the pointer crossed", async () => {
        const went = show(home([], () => Response.json(MINE)));
        await screen.findByRole("link", { name: /acme\/new/ });
        type("acme");
        fireEvent.keyDown(theBox(), { key: "ArrowDown" });
        fireEvent.mouseMove(screen.getByRole("option", { name: /acme\/old/ }));
        fireEvent.blur(theBox());
        fireEvent.click(screen.getByRole("button", { name: "Open" }));
        expect(went).toEqual(["/acme/app"]);
    });

    it("doesn't call it no match while the list is still coming", async () => {
        const answer = Promise.withResolvers<Response>();
        show(home([], () => answer.promise));
        await screen.findByRole("combobox", { name: "Open a repository" });
        type("new");
        await screen.findAllByText("Looking for your repositories…");
        expect(screen.queryByText(/^No match/)).toBeNull();
        fireEvent.submit(theBox().closest("form")!);
        expect(screen.getByText("Still looking: wait, or type owner/name.")).toBeTruthy();
        await act(async () => answer.resolve(Response.json(MINE)));
        expect(offered()).toEqual(["acme/new4 open"]);
        expect(screen.queryByText(/^Still looking/)).toBeNull();
        expect(screen.getByRole("listbox", { name: "Repositories" })).toBeTruthy();
    });

    it("says it leaves out archived ones when nothing's listed", async () => {
        show(home([], () => Response.json([listed("acme/old", 1, 3, true)])));
        expect(await screen.findByText(/^None of your repositories has issues, leaving out the archived/)).toBeTruthy();
    });

    it("tells the password managers the box isn't theirs", async () => {
        show(home([]));
        await screen.findByText(/^None of your/);
        for (const name of ["data-1p-ignore", "data-lpignore", "data-bwignore", "data-form-type"])
            expect(theBox().hasAttribute(name)).toBe(true);
    });

    it("says so at an address that's neither", async () => {
        show(home([]), "/acme");
        expect((await screen.findByRole("alert")).textContent).toMatch(/no page at this address/);
        expect(theBox()).toBeTruthy();
    });
});

describe("what the box offers (#147)", () => {
    it("keeps the first in place as the rest come in", () => {
        const opened = [{ name: "acme/app-old", asOf: OLD }];
        const first = (all: Listed[]) => choices("app", opened, all)[0]!.name;
        expect(first([])).toBe("acme/app-old");
        expect(first([listed("acme/app", 2), listed("acme/app-old", 1)])).toBe("acme/app-old");
    });

    const mine = [listed("acme/app-old", 1), listed("acme/app", 2)];
    const names = (text: string) => choices(text, [], mine).map((c) => [c.name, c.typed === true]);

    it("puts the one named exactly first, whatever its case", () => {
        expect(names("Acme/App")).toEqual([
            ["acme/app", false],
            ["acme/app-old", false],
        ]);
    });

    it("puts an owner/name typed in full first, one of them or not", () => {
        expect(names("acme/ap")).toEqual([
            ["acme/ap", true],
            ["acme/app-old", false],
            ["acme/app", false],
        ]);
        expect(names("nobody")).toEqual([]);
    });
});
