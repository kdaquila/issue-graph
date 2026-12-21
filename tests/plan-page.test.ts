// @vitest-environment jsdom
// A session plan on the page (#1): opened by `?plan=`, shown with its title and links, followed live
// as the file changes without losing the view (what's open, the selection, the zoom), a refused copy
// leaving the last good one up, and the store's refresh on its own. Layout runs on ELK, no worker.
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import ELK from "elkjs/lib/elk.bundled.js";
import { createElement } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { addStep, newPlan, setLinks, setStatus, type Changed } from "../src/plan/plan.ts";
import { App } from "../src/page/App.tsx";
import type { LayoutEngine } from "../src/page/layout.ts";
import { sourceFromSearch } from "../src/page/load.ts";
import { createGraphStore } from "../src/page/store.ts";
import { filterView } from "../src/page/filter-store.ts";

const elk = new ELK();
const engine: LayoutEngine = (g) => elk.layout(g);
const T0 = new Date("2026-12-19T14:00:00Z");

beforeAll(() => {
    // What React Flow needs from a browser that jsdom lacks (as tests/page.test.ts).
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
    history.replaceState(null, "", "/");
});

const ok = (c: Changed): Input => {
    if (!c.ok) throw new Error(c.problems.map((p) => p.message).join("; "));
    return c.plan;
};

/** A plan of five steps, two branches after the first, and a sub-step under one of them. */
function samplePlan(): Input {
    let p = newPlan({ title: "Sample work", name: "p", now: T0 });
    p = ok(setLinks(p, [{ rel: "issue", label: "#1", url: "https://x/issues/1" }]));
    p = ok(setLinks(p, [{ rel: "pr", label: "PR #2", url: "https://x/pull/2" }]));
    p = ok(addStep(p, { id: "design", title: "Design", status: "Done" }));
    p = ok(addStep(p, { id: "api", title: "API", after: ["design"], status: "In progress" }));
    p = ok(addStep(p, { id: "api-db", title: "Schema", under: "api", status: "In progress" }));
    p = ok(addStep(p, { id: "ui", title: "UI", after: ["design"] }));
    p = ok(addStep(p, { id: "ship", title: "Ship", after: ["api", "ui"] }));
    return p;
}

/** A server with one plan whose text the test changes, and no input. */
function server(initial: string) {
    const state = { text: initial, reads: 0 };
    const fetcher = (async (url: string | URL | Request) => {
        const u = String(url);
        if (u === "/data/plans/") return Response.json({ plans: [{ file: "p.json", modified: T0.toISOString() }] });
        if (u === "/data/plans/p.json") {
            state.reads++;
            return new Response(state.text);
        }
        return new Response("", { status: 404 });
    }) as typeof fetch;
    return { state, fetcher };
}

function card(id: string): HTMLElement {
    const el = document.querySelector<HTMLElement>(`[data-item="${id}"]`);
    if (el === null) throw new Error(`no node ${id}`);
    return el;
}

describe("a session plan on the page", () => {
    it("reads ?plan= from the address", () => {
        expect(sourceFromSearch("?plan=397-x.json")).toEqual({ kind: "plan", file: "397-x.json" });
        expect(sourceFromSearch("")).toEqual({ kind: "input" });
    });

    it("shows the plan whole, with its title, links and the current step marked", async () => {
        history.replaceState(null, "", "/?plan=p.json");
        const { fetcher } = server(JSON.stringify(samplePlan()));
        render(createElement(App, { engine, fetcher, pollMs: 60_000, now: () => T0.getTime() + 60_000 }));
        await waitFor(() => card("api-db"));
        // In the status bar's right end (#103; the header's until then).
        expect(
            within(document.querySelector<HTMLElement>(".status-bar .plan-head")!).getByText("Sample work"),
        ).toBeTruthy();
        expect(screen.getByRole("link", { name: "#1" }).getAttribute("href")).toBe("https://x/issues/1");
        expect(screen.getByRole("link", { name: "PR #2" }).getAttribute("href")).toBe("https://x/pull/2");
        expect(document.querySelector(".page.plan")).not.toBeNull();
        // Done steps are shown, and the in-progress one is the one ringed (.plan .card.c-active).
        expect(card("design").classList.contains("c-closed")).toBe(true);
        expect(card("api-db").classList.contains("c-active")).toBe(true);
        // Shown by default, so not counted as a filter set (#33): a plan's default sets no Status, so it opens whole (#77).
        expect(document.querySelector(".filters-btn")?.getAttribute("aria-label")).toBe("Filters");
        expect(screen.queryByText(/is the session still working/)).toBeNull();
        expect(await screen.findByRole("combobox", { name: "Showing" })).toBeTruthy();
    });

    it("works with no links, and warns when it hasn't changed for a while", async () => {
        history.replaceState(null, "", "/?plan=p.json");
        const bare = ok(addStep(newPlan({ title: "Prototype", name: "p", now: T0 }), { id: "a", title: "A" }));
        const { fetcher } = server(JSON.stringify(bare));
        render(createElement(App, { engine, fetcher, pollMs: 60_000, now: () => T0.getTime() + 20 * 60_000 }));
        await waitFor(() => card("a"));
        expect(screen.queryAllByRole("link")).toHaveLength(0);
        expect(screen.getByText(/is the session still working/)).toBeTruthy();
    });

    it("follows the file live without a reload, keeping what's open, the selection and the zoom", async () => {
        history.replaceState(null, "", "/?plan=p.json");
        const plan = samplePlan();
        const { state, fetcher } = server(JSON.stringify(plan));
        const store = createGraphStore(localStorage);
        render(createElement(App, { engine, store, fetcher, pollMs: 25, now: () => T0.getTime() }));
        await waitFor(() => card("api-db"));

        // The view as the person left it: "api" closed, "ui" selected.
        act(() => store.getState().toggle("api"));
        await waitFor(() => expect(document.querySelector('[data-item="api-db"]')).toBeNull());
        act(() => store.getState().select("ui"));
        const seq = store.getState().focus.seq;

        // The agent marks "ui" in progress and adds a step after it.
        let next = ok(setStatus(plan, ["ui"], "In progress"));
        next = ok(addStep(next, { id: "ui-tests", title: "Test the UI", after: ["ui"] }));
        next = { ...next, source: { ...next.source, asOf: "2026-12-19T14:05:00.000Z" } };
        state.text = JSON.stringify(next);

        await waitFor(() => card("ui-tests"));
        expect(card("ui").classList.contains("c-active")).toBe(true);
        const s = store.getState();
        expect(s.selected).toBe("ui");
        expect(s.expanded.has("api")).toBe(false);
        expect(document.querySelector('[data-item="api-db"]')).toBeNull();
        expect(s.focus.seq).toBe(seq);
        expect(s.origin).toEqual({ kind: "plan", file: "p.json" });

        // A copy that doesn't parse is refused, and the last good one stays.
        state.text = "{";
        expect(await screen.findByText(/latest copy was refused/)).toBeTruthy();
        expect(card("ui-tests")).toBeTruthy();
        state.text = JSON.stringify(ok(setStatus(next, ["ui"], "Done")));
        await waitFor(() => expect(card("ui").classList.contains("c-closed")).toBe(true));
        expect(screen.queryByText(/latest copy was refused/)).toBeNull();

        // An unchanged file is read but not redrawn.
        const was = store.getState().input;
        const reads = state.reads;
        await waitFor(() => expect(state.reads).toBeGreaterThan(reads + 1));
        expect(store.getState().input).toBe(was);
    });
});

describe("following a plan, when things go wrong", () => {
    it("shows a plan that wasn't there yet once it's written", async () => {
        history.replaceState(null, "", "/?plan=p.json");
        const { state, fetcher } = server("");
        const missing = (async (url: string | URL | Request) =>
            String(url) === "/data/plans/p.json" && state.text === ""
                ? new Response("", { status: 404 })
                : fetcher(url)) as typeof fetch;
        render(createElement(App, { engine, fetcher: missing, pollMs: 25, now: () => T0.getTime() }));
        expect(await screen.findByText(/no plan "p\.json"/)).toBeTruthy();
        state.text = JSON.stringify(samplePlan());
        await waitFor(() => card("api-db"));
    });

    it("reads one copy at a time, however slow the server", async () => {
        history.replaceState(null, "", "/?plan=p.json");
        const { fetcher } = server(JSON.stringify(samplePlan()));
        let inFlight = 0;
        let most = 0;
        let calls = 0;
        const slow = (async (url: string | URL | Request) => {
            if (String(url) !== "/data/plans/p.json") return fetcher(url);
            calls++;
            most = Math.max(most, ++inFlight);
            await new Promise((r) => setTimeout(r, 60));
            inFlight--;
            return fetcher(url);
        }) as typeof fetch;
        render(createElement(App, { engine, fetcher: slow, pollMs: 10, now: () => T0.getTime() }));
        await waitFor(() => expect(calls).toBeGreaterThan(3));
        expect(most).toBe(1);
    });

    it("goes back to the plan picked before on Back", async () => {
        history.replaceState(null, "", "/?plan=p.json");
        const { fetcher } = server(JSON.stringify(samplePlan()));
        render(createElement(App, { engine, fetcher, pollMs: 60_000, now: () => T0.getTime() }));
        await waitFor(() => card("api-db"));
        // The address moves to the issues (none on this server), as Back would.
        act(() => {
            history.replaceState(null, "", "/");
            dispatchEvent(new PopStateEvent("popstate"));
        });
        expect(await screen.findByText(/There's no/)).toBeTruthy();
        act(() => {
            history.replaceState(null, "", "/?plan=p.json");
            dispatchEvent(new PopStateEvent("popstate"));
        });
        await waitFor(() => card("api-db"));
    });
});

describe("the store's refresh", () => {
    it("opens a step that's become a parent, and drops a selection whose step is gone", () => {
        const store = createGraphStore(undefined);
        const plan = samplePlan();
        store.getState().setLoaded({ state: "ready", input: plan }, { kind: "plan", file: "p.json" });
        expect([...store.getState().expanded]).toEqual(["api"]);
        expect(filterView(store.getState()).showDone).toBe(true);
        store.getState().select("ship");

        const next = ok(addStep(plan, { id: "ui-a", title: "Part A", under: "ui" }));
        store.getState().refresh({ ...next, items: next.items.filter((i) => i.id !== "ship") });
        expect([...store.getState().expanded].toSorted()).toEqual(["api", "ui"]);
        expect(store.getState().selected).toBeNull();
    });
});
