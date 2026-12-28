// @vitest-environment jsdom
// The server's answers in react-query's cache (#167): a snapshot analysed once however many components
// read it, asked for once and only when told to, and never held by the store; and a refresh's line,
// which only moves forward.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, StrictMode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { App } from "../src/page/App.tsx";
import type { LayoutEngine } from "../src/page/layout.ts";
import { barOf } from "../src/page/RefreshLine.tsx";
import { createGraphStore } from "../src/page/store.ts";
import { analysisOf, putSnapshot } from "./helpers.ts";

vi.mock("../src/core/analyse.ts", async (original) => {
    const real = await original<typeof import("../src/core/analyse.ts")>();
    return { ...real, analyse: vi.fn<typeof real.analyse>(real.analyse) };
});

const PATH = "/acme/app";
const engine: LayoutEngine = (g) =>
    Promise.resolve({ ...g, children: (g.children ?? []).map((c, i) => ({ ...c, x: 0, y: i * 90 })) });
const taken = (asOf: string): Input => {
    const doc = JSON.parse(readFileSync(resolve("fixtures/other/input.json"), "utf8")) as Input;
    return { ...doc, source: { ...doc.source, asOf } };
};
const OLD = taken("2026-12-20T10:00:00Z");
const NEW = taken("2026-12-20T13:00:00Z");

/** A server with a saved snapshot, whose refreshes answer in turn; an `Error` is a failure. */
function serve(...answers: (Input | Error)[]) {
    const asked: string[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
        asked.push(`${init?.method ?? "GET"} ${url}`);
        if (init?.method !== "POST") return Response.json(OLD);
        const next = answers.shift() ?? NEW;
        return next instanceof Error ? Response.json({ message: next.message }, { status: 502 }) : Response.json(next);
    }) as typeof fetch;
    return { asked, fetcher };
}
const idle = () => act(() => new Promise((r) => setTimeout(r, 50)));

beforeAll(() => {
    globalThis.ResizeObserver ??= class {
        observe() {}
        unobserve() {}
        disconnect() {}
    } as unknown as typeof ResizeObserver;
    globalThis.DOMMatrixReadOnly ??= class {
        m22 = 1;
    } as unknown as typeof DOMMatrixReadOnly;
});
afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.mocked(analyse).mockClear();
});

describe("the server's answers (#167)", () => {
    it("analyses each snapshot once, however many components read it, and asks once per load", async () => {
        const { asked, fetcher } = serve(NEW);
        const store = createGraphStore();
        render(createElement(StrictMode, null, createElement(App, { engine, store, fetcher, path: PATH })));
        await waitFor(() => expect(analysisOf(store, PATH)?.model.input.source.asOf).toBe(NEW.source.asOf));
        await idle();
        expect(vi.mocked(analyse).mock.calls.map(([input]) => input.source.asOf)).toEqual([
            OLD.source.asOf,
            NEW.source.asOf,
        ]);
        expect(asked).toEqual(["GET /-/projects/acme/app", "POST /-/projects/acme/app/refresh"]);
    });

    it("lays each snapshot out once", async () => {
        const { fetcher } = serve(NEW);
        const store = createGraphStore();
        const layOut = vi.fn<LayoutEngine>(engine);
        render(createElement(App, { engine: layOut, store, fetcher, path: PATH }));
        await waitFor(() => expect(analysisOf(store, PATH)?.model.input.source.asOf).toBe(NEW.source.asOf));
        await idle();
        // The saved one and the fresh one.
        expect(layOut).toHaveBeenCalledTimes(2);
        // Another refresh's, with a box open: the view carried over is the one drawn.
        act(() => store.getState().toggle("PLAT-1"));
        await idle();
        layOut.mockClear();
        act(() => putSnapshot(store, taken("2026-12-20T14:00:00Z"), PATH));
        await idle();
        expect(layOut).toHaveBeenCalledTimes(1);
    });

    it("asks nothing on coming back to the tab or the network", async () => {
        const { asked, fetcher } = serve(NEW);
        render(createElement(App, { engine, fetcher, path: PATH }));
        await waitFor(() => expect(asked).toHaveLength(2));
        await idle();
        act(() => {
            window.dispatchEvent(new Event("focus"));
            document.dispatchEvent(new Event("visibilitychange"));
            window.dispatchEvent(new Event("offline"));
            window.dispatchEvent(new Event("online"));
        });
        await idle();
        expect(asked).toHaveLength(2);
    });

    it("asks for a new one at each Refresh and Try again, however young the last", async () => {
        const { asked, fetcher } = serve(NEW, new Error("GitHub can't be reached."), NEW, NEW);
        render(createElement(App, { engine, fetcher, path: PATH }));
        await waitFor(() => expect(asked).toHaveLength(2));
        await idle();
        fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
        // It isn't tried again by itself.
        fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
        await idle();
        fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
        await idle();
        expect(asked.slice(2)).toEqual(Array(3).fill("POST /-/projects/acme/app/refresh?anew"));
    });

    it("leaves none of it in the store", async () => {
        const { fetcher } = serve(NEW);
        const store = createGraphStore();
        render(createElement(App, { engine, store, fetcher, path: PATH }));
        await waitFor(() => expect(analysisOf(store, PATH)?.model.input.source.asOf).toBe(NEW.source.asOf));
        await idle();
        for (const name of ["loaded", "freshness", "progress", "input", "analysis"])
            expect(store.getState()).not.toHaveProperty(name);
    });
});

describe("a refresh's line", () => {
    it("only ever moves forward, from before the count is known", () => {
        const bars = [null, ...[0, 5, 50, 365].map((read) => ({ read, total: 365 }))].map(barOf);
        const values = bars.map((b) => b.value);
        expect(values).toEqual(values.toSorted((a, b) => a - b));
        expect(values.at(-1)).toBe(100);
        // One bar throughout: MUI's running one would jump back as the count comes in.
        expect(new Set(bars.map((b) => b.variant))).toEqual(new Set(["determinate"]));
        // What's said is the count's, not the start that's drawn.
        expect(bars.map((b) => b["aria-valuenow"])).toEqual([undefined, 0, 1, 14, 100]);
    });
});
