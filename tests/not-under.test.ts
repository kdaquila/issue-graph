// Not under #n (#171), headless: it hides the items picked, their descendants and all that depends
// on them, down the chain, over the links the graph draws (#173); it and-s with Under and the other
// filters; it's counted, cleared, saved, restored and sanitised as they are.
//
// The `other` fixture's tree: PLAT-1 › PLAT-2 › PLAT-4 › PLAT-6 › {PLAT-8 (Done), PLAT-9}, PLAT-4 ›
// PLAT-7, PLAT-2 › PLAT-5 (Done), PLAT-1 › PLAT-3 › {PLAT-10, PLAT-11 (Won't Do)}, PLAT-1 › PLAT-14;
// PLAT-12 › PLAT-13. PLAT-10 waits on PLAT-7, PLAT-7 on PLAT-6, PLAT-9 on PLAT-8,
// PLAT-3 on PLAT-2, PLAT-12 on PLAT-1.
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { validateInput } from "../src/core/validate.ts";
import { filtersKey, filterView } from "../src/page/filter-store.ts";
import {
    active,
    asideOptions,
    changedCount,
    changedFilters,
    clearOne,
    defaultFilters,
    facets,
    matching,
    NOT_UNDER,
    rangeFilters,
    sameFilters,
    sanitize,
    setAside,
    type Filters,
} from "../src/page/filters.ts";
import { createGraphStore } from "../src/page/store.ts";
import { buildView, shownItems } from "../src/page/view.ts";
import { readJson, seen, showSnapshot } from "./helpers.ts";

const checked = validateInput(readJson("fixtures/other/input.json"));
if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
const other: Input = checked.doc;
const model = analyse(other).model;
const list = facets(other);
const sorted = (ids: Iterable<string>) => [...ids].toSorted();
const none: Filters = { picks: {}, ranges: {} };

function memory(): Storage {
    const map = new Map<string, string>();
    return {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => void map.set(k, v),
        removeItem: (k: string) => void map.delete(k),
    } as unknown as Storage;
}

function loaded(storage: Storage = memory(), input: Input = other) {
    const store = createGraphStore(storage);
    showSnapshot(store, input);
    return store;
}

/** The keys drawn with everything open. */
function drawn(store: ReturnType<typeof loaded>): string[] {
    store.getState().expandAll();
    const s = seen(store);
    const { matches, showDone, under } = filterView(s);
    return sorted(
        buildView(s.analysis!, { expanded: new Set(model.items.keys()), showDone, matches, under }).nodes.map(
            (n) => n.id,
        ),
    );
}

/** `other` with one item's fields replaced. */
function changed(id: string, patch: Partial<Input["items"][number]>): Input {
    const input = structuredClone(other);
    Object.assign(
        input.items.find((i) => i.id === id)!,
        patch,
    );
    return input;
}

describe("what Not under hides (#171)", () => {
    it("is the item, its descendants, what any of them block, and those items' descendants", () => {
        // PLAT-7 blocks PLAT-10 alone.
        expect(sorted(setAside(model, ["PLAT-7"], false))).toEqual(["PLAT-10", "PLAT-7"]);
        // PLAT-2's subtree; PLAT-3, which waits on it, with its children.
        expect(sorted(setAside(model, ["PLAT-2"], false))).toEqual(
            sorted([
                "PLAT-2",
                "PLAT-4",
                "PLAT-5",
                "PLAT-6",
                "PLAT-7",
                "PLAT-8",
                "PLAT-9",
                "PLAT-3",
                "PLAT-10",
                "PLAT-11",
            ]),
        );
        // A descendant's dependents too: PLAT-7, under PLAT-4, blocks PLAT-10.
        expect(setAside(model, ["PLAT-4"], false).has("PLAT-10")).toBe(true);
        // PLAT-1 holds or blocks everything.
        expect(setAside(model, ["PLAT-1"], false).size).toBe(model.items.size);
    });

    it("never what blocks the item, nor its parent", () => {
        expect(sorted(setAside(model, ["PLAT-10"], false))).toEqual(["PLAT-10"]);
        expect(sorted(setAside(model, ["PLAT-12"], false))).toEqual(["PLAT-12", "PLAT-13"]);
    });

    it("follows a chain, and a loop once", () => {
        const chain = analyse(changed("PLAT-14", { blockedBy: ["PLAT-10"] })).model;
        expect(sorted(setAside(chain, ["PLAT-7"], false))).toEqual(["PLAT-10", "PLAT-14", "PLAT-7"]);
        const loop = analyse(changed("PLAT-7", { blockedBy: ["PLAT-10"] })).model;
        expect(sorted(setAside(loop, ["PLAT-7"], false))).toEqual(["PLAT-10", "PLAT-7"]);
    });

    it("stops at a link with a closed end while closed items are hidden, but still takes a closed item's descendants", () => {
        const closed = other.meta.statuses.find((s) => s.category === "closed")!.id;
        const done = analyse(changed("PLAT-7", { status: closed })).model;
        expect(sorted(setAside(done, ["PLAT-7"], false))).toEqual(["PLAT-7"]);
        const waiter = analyse(changed("PLAT-10", { status: closed })).model;
        expect(sorted(setAside(waiter, ["PLAT-7"], false))).toEqual(["PLAT-7"]);
        const parent = analyse(changed("PLAT-12", { status: closed })).model;
        expect(sorted(setAside(parent, ["PLAT-12"], false))).toEqual(["PLAT-12", "PLAT-13"]);
    });

    it("follows links through closed items while they show, as the graph draws them (#173)", () => {
        const input = structuredClone(other);
        const closed = input.meta.statuses.find((s) => s.category === "closed")!.id;
        for (const i of input.items) if (["PLAT-7", "PLAT-10"].includes(i.id)) i.status = closed;
        input.items.find((i) => i.id === "PLAT-14")!.blockedBy = ["PLAT-10"];
        const done = analyse(input).model;
        expect(sorted(setAside(done, ["PLAT-7"], true))).toEqual(["PLAT-10", "PLAT-14", "PLAT-7"]);
        // By the Status filter: Any shows closed items, the default hides them.
        const kept = (f: Filters) => matching(done, facets(input), { ...f, notUnder: ["PLAT-7"] })!;
        expect(kept({ ...none, picks: { status: [] } }).has("PLAT-14")).toBe(false);
        expect(kept(defaultFilters(input)).has("PLAT-14")).toBe(true);
    });

    it("takes several, and-ed with Under and the other filters", () => {
        const kept = matching(model, list, { ...none, notUnder: ["PLAT-7", "PLAT-12"] })!;
        for (const id of ["PLAT-7", "PLAT-10", "PLAT-12", "PLAT-13"]) expect(kept.has(id)).toBe(false);
        expect(kept.size).toBe(model.items.size - 4);
        const inside = matching(model, list, { ...none, under: "PLAT-4", notUnder: ["PLAT-7"] })!;
        expect(sorted(inside)).toEqual(["PLAT-4", "PLAT-6", "PLAT-8", "PLAT-9"]);
        const open = matching(model, list, { ...defaultFilters(other), notUnder: ["PLAT-2"] })!;
        expect(sorted(open)).toEqual(["PLAT-1", "PLAT-12", "PLAT-13", "PLAT-14"]);
    });
});

describe("Not under as a filter (#171)", () => {
    it("counts as one, tells filters apart whatever its order, and has a chip after Under's", () => {
        const byDefault = defaultFilters(other);
        const f: Filters = { ...byDefault, under: "PLAT-1", notUnder: ["PLAT-7", "PLAT-14"] };
        expect(active({ ...none, notUnder: ["PLAT-7"] })).toBe(true);
        expect(changedCount(f, byDefault)).toBe(2);
        expect(sameFilters(f, { ...f, notUnder: ["PLAT-14", "PLAT-7"] })).toBe(true);
        expect(sameFilters(f, { ...f, notUnder: ["PLAT-7"] })).toBe(false);
        const said = (g: Filters) =>
            changedFilters(model, list, rangeFilters(other), g, byDefault).map((c) => `${c.name}: ${c.summary}`);
        expect(said(f)).toEqual(["Under: PLAT-1", "Not under: PLAT-7, PLAT-14"]);
        expect(said({ ...byDefault, notUnder: ["PLAT-7", "PLAT-14", "PLAT-12"] })).toEqual(["Not under: 3 selected"]);
        const cleared = clearOne(f, NOT_UNDER, byDefault);
        expect("notUnder" in cleared).toBe(false);
        expect(cleared.under).toBe("PLAT-1");
    });

    it("offers every item shown, leaves too, in the tree's order, and one picked though it's closed", () => {
        const open = shownItems(model, false);
        const offered = asideOptions(model, open, []);
        expect(sorted(offered.map((o) => o.id))).toEqual(sorted(open));
        expect(offered[0]).toMatchObject({ id: "PLAT-1", depth: 0 });
        expect(offered.find((o) => o.id === "PLAT-9")).toMatchObject({ depth: 4 });
        expect(open.has("PLAT-8")).toBe(false);
        expect(asideOptions(model, open, ["PLAT-8"]).some((o) => o.id === "PLAT-8")).toBe(true);
    });

    it("drops saved items that are gone, each counted, and what isn't a list", () => {
        expect(sanitize({ notUnder: ["PLAT-7", "PLAT-7", "PLAT-998", "PLAT-999", 3] }, list, model)).toEqual({
            filters: { ...none, notUnder: ["PLAT-7"] },
            dropped: 2,
        });
        expect(sanitize({ notUnder: ["PLAT-999"] }, list, model)).toEqual({ filters: none, dropped: 1 });
        expect(sanitize({ notUnder: "PLAT-7" }, list, model)).toEqual({ filters: none, dropped: 0 });
    });
});

describe("Not under in the store (#171)", () => {
    it("hides them however much is opened, a parent left with nothing inside staying", () => {
        const store = loaded();
        store.getState().setNotUnder(["PLAT-13", "PLAT-2", "PLAT-999"]);
        expect(store.getState().filters.notUnder).toEqual(["PLAT-13", "PLAT-2"]);
        expect(drawn(store)).toEqual(["PLAT-1", "PLAT-12", "PLAT-14"]);
        expect(sorted(store.getState().expanded)).toEqual(["PLAT-1"]);
        store.getState().setNotUnder([]);
        expect(store.getState().filters).toEqual(defaultFilters(other));
    });

    it("is cleared by Clear filters, Reset view and its chip's ×", () => {
        const store = loaded();
        const clears = [
            () => store.getState().clearFilters(),
            () => store.getState().resetView(),
            () => store.getState().clearFilter(NOT_UNDER),
        ];
        for (const clear of clears) {
            store.getState().setNotUnder(["PLAT-7"]);
            clear();
            expect(store.getState().filters).toEqual(defaultFilters(other));
        }
    });

    it("is saved and restored, an item that's gone dropped with the note", () => {
        const storage = memory();
        loaded(storage).getState().setNotUnder(["PLAT-13", "PLAT-7"]);
        expect(JSON.parse(storage.getItem(filtersKey(other))!).notUnder).toEqual(["PLAT-13", "PLAT-7"]);
        expect(loaded(storage).getState().filters.notUnder).toEqual(["PLAT-13", "PLAT-7"]);
        const smaller = structuredClone(other);
        smaller.items = smaller.items.filter((i) => i.id !== "PLAT-13");
        const again = loaded(storage, smaller);
        expect(again.getState().filters.notUnder).toEqual(["PLAT-7"]);
        expect(again.getState().filterNote).toMatch(/^1 saved filter pick no longer exists/);
    });

    it("is cleared, with the note, by a jump to an item it hides, and kept by one to another", () => {
        const store = loaded();
        store.getState().setNotUnder(["PLAT-7"]);
        store.getState().jump("PLAT-13");
        expect(store.getState().filters.notUnder).toEqual(["PLAT-7"]);
        store.getState().jump("PLAT-10");
        expect(store.getState().filters.notUnder).toBeUndefined();
        expect(store.getState().filterNote).toBe("Filters cleared to show PLAT-10.");
    });
});
