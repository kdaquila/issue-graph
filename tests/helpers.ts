import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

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
