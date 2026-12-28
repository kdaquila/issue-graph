import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Input } from "../schema/input.ts";
import { analysisAt, answerKey } from "../src/page/snapshot.ts";
import type { GraphStore } from "../src/page/store.ts";

/** A path in the app's folder, from a path relative to it. */
export function here(path: string): string {
    return fileURLToPath(new URL(`../${path}`, import.meta.url));
}

/** A JSON file in the app's folder, parsed. */
export function readJson(path: string): unknown {
    return JSON.parse(readFileSync(here(path), "utf8"));
}

/**
 * The `other` fixture with fields of its own (it has none), to prove the filters are discovered from
 * the metadata: a single-select Team, a multi-select Platforms, and a number and a text field, which
 * make no filter.
 */
export function otherWithFields(source: unknown = readJson("fixtures/other/input.json")): unknown {
    // jsdom's tests pass the fixture in: there, import.meta.url isn't a path to read beside.
    const doc = structuredClone(source) as {
        meta: Record<string, unknown>;
        items: { id: string; fields?: Record<string, unknown> }[];
    };
    doc.meta["fields"] = [
        {
            id: "cf-team",
            name: "Team",
            kind: "single",
            options: [
                { id: "t-core", name: "Core", color: "BLUE" },
                { id: "t-growth", name: "Growth", color: "GREEN" },
            ],
        },
        {
            id: "cf-plat",
            name: "Platforms",
            kind: "multi",
            options: [
                { id: "p-web", name: "Web" },
                { id: "p-ios", name: "iOS" },
                { id: "p-android", name: "Android" },
            ],
        },
        { id: "cf-points", name: "Story points", kind: "number" },
        { id: "cf-notes", name: "Notes", kind: "text" },
    ];
    const values: Record<string, Record<string, unknown>> = {
        "PLAT-6": { "cf-team": "t-core", "cf-plat": ["p-web"], "cf-points": 3 },
        "PLAT-7": { "cf-team": "t-growth", "cf-plat": ["p-ios", "p-android"] },
        "PLAT-10": { "cf-team": "t-core", "cf-plat": ["p-android"], "cf-notes": "later" },
        "PLAT-13": { "cf-team": "t-growth" },
    };
    for (const item of doc.items) {
        const v = values[item.id];
        if (v !== undefined) item.fields = v;
    }
    return doc;
}

/** The analysis of the snapshot in a store's cache, at an address. */
export const analysisOf = (store: GraphStore, path = "/") => analysisAt(store.client, path);

/** A store's view as the page's components read it. */
export const seen = (store: GraphStore, path = "/") => store.seen(store.getState(), analysisOf(store, path), path);

/** Puts a snapshot in the cache, as the server's answer; a page that's drawn shows it. */
export function putSnapshot(store: GraphStore, input: Input, path = "/"): void {
    store.client.setQueryData(answerKey(path), { state: "ready", input });
}

/** The same with no page drawn: the view is fitted to it as `App` does. */
export function showSnapshot(store: GraphStore, input: Input, path = "/"): void {
    putSnapshot(store, input, path);
    store.adopt(analysisOf(store, path)!, path);
}
