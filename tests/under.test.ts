// Only under #n (#130), headless: it keeps an item and its descendants and hides everything else,
// its ancestors included (the one filter that hides a kept item's ancestors); it and-s with the other
// filters; it's counted, cleared one at a time (#132) or with the rest, saved, restored and
// sanitised; a jump outside its subtree clears it. And Expand all and Collapse all never show what
// the filters hide, under any filter, Under's hidden ancestors above all (the owner's ask on #130).
//
// The `other` fixture's tree: PLAT-1 › PLAT-2 › PLAT-4 › PLAT-6 › {PLAT-8 (Done), PLAT-9}, PLAT-4 ›
// PLAT-7, PLAT-2 › PLAT-5 (Done), PLAT-1 › PLAT-3 › {PLAT-10, PLAT-11 (Won't Do)}, PLAT-1 › PLAT-14;
// PLAT-12 › PLAT-13. PLAT-10 waits on PLAT-7, PLAT-3 on PLAT-2, PLAT-12 on PLAT-1.
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { ancestors } from "../src/core/model.ts";
import { validateInput } from "../src/core/validate.ts";
import { filtersKey, filterView } from "../src/page/filter-store.ts";
import {
    active,
    changedCount,
    changedFilters,
    clearOne,
    defaultFilters,
    facets,
    matching,
    NO_FILTERS,
    parents,
    rangeFilters,
    sameFilters,
    subtree,
    UNDER,
    type Filters,
} from "../src/page/filters.ts";
import { createGraphStore, type GraphState } from "../src/page/store.ts";
import { buildView, openable, shownItems } from "../src/page/view.ts";
import { otherWithFields, readJson } from "./helpers.ts";

function valid(doc: unknown): Input {
    const r = validateInput(doc);
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return r.doc;
}

const other = valid(readJson("fixtures/other/input.json"));
const fielded = valid(otherWithFields());
const sorted = (ids: Iterable<string>) => [...ids].toSorted();

/** A localStorage stand-in. */
function memory(): Storage & { readonly map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
        map,
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => void map.set(k, v),
        removeItem: (k: string) => void map.delete(k),
    } as unknown as Storage & { readonly map: Map<string, string> };
}

/** A store with `input` loaded from `storage`. */
function loaded(input: Input, storage: Storage = memory()) {
    const store = createGraphStore(storage);
    store.getState().setLoaded({ state: "ready", input }, { kind: "server" });
    return store;
}

/** What the page draws for the store's state: the view the graph builds (Graph.tsx). */
function drawn(s: GraphState) {
    const { matches, showDone, under } = filterView(s);
    return buildView(s.analysis!, { expanded: s.expanded, showDone, matches, under });
}

describe("Under in the core (#130)", () => {
    const model = analyse(other).model;
    const list = facets(other);

    it("keeps the item and its descendants, and nothing else", () => {
        expect(sorted(subtree(model, "PLAT-4"))).toEqual(["PLAT-4", "PLAT-6", "PLAT-7", "PLAT-8", "PLAT-9"]);
        expect(sorted(matching(model, list, { under: "PLAT-4", picks: {}, ranges: {} })!)).toEqual([
            "PLAT-4",
            "PLAT-6",
            "PLAT-7",
            "PLAT-8",
            "PLAT-9",
        ]);
    });

    it("and-s with the other filters: Status's default hides the closed ones inside it", () => {
        const f: Filters = { ...defaultFilters(other), under: "PLAT-4" };
        expect(sorted(matching(model, list, f)!)).toEqual(["PLAT-4", "PLAT-6", "PLAT-7", "PLAT-9"]);
        expect(sorted(matching(model, list, { under: "PLAT-2", picks: { labels: ["backend"] }, ranges: {} })!)).toEqual(
            ["PLAT-4"],
        );
    });

    it("offers the items with children, depth first, each '#n title' with its depth", () => {
        const p = parents(model);
        expect(p.map((x) => x.id)).toEqual(["PLAT-1", "PLAT-2", "PLAT-4", "PLAT-6", "PLAT-3", "PLAT-12"]);
        expect(p.map((x) => x.depth)).toEqual([0, 1, 2, 3, 1, 0]);
        expect(p[0]!.name).toMatch(/^PLAT-1 \S/);
    });

    it("counts as set, and tells filters apart by it", () => {
        const byDefault = defaultFilters(other);
        const f = { ...byDefault, under: "PLAT-4" };
        expect(active({ under: "PLAT-4", picks: {}, ranges: {} })).toBe(true);
        expect(changedCount(f, byDefault)).toBe(1);
        expect(changedCount(byDefault, byDefault)).toBe(0);
        expect(sameFilters(f, byDefault)).toBe(false);
        expect(sameFilters(f, { ...byDefault, under: "PLAT-4" })).toBe(true);
        expect(sameFilters({ ...byDefault, under: null }, byDefault)).toBe(true);
    });
});

describe("the bar's chips (#132)", () => {
    const model = analyse(fielded).model;
    const list = facets(fielded);
    const ranges = rangeFilters(fielded);
    const byDefault = defaultFilters(fielded);

    it("are none at the default, one per filter set, in the menu's order, each its name and summary", () => {
        expect(changedFilters(model, list, ranges, byDefault, byDefault)).toEqual([]);
        const f: Filters = {
            under: "PLAT-2",
            picks: { status: ["10000", "10001", "10002"], labels: ["backend"] },
            ranges: { "field:cf-points": { from: "2", to: null } },
        };
        const chips = changedFilters(model, list, ranges, f, byDefault);
        expect(chips.map((c) => `${c.name}: ${c.summary}`)).toEqual([
            "Under: PLAT-2",
            "Status: 3 selected",
            "Labels: backend",
            "Story points: From 2",
        ]);
        expect(chips.length).toBe(changedCount(f, byDefault));
        // Status set to Any where the default picks open ones is a chip too.
        expect(changedFilters(model, list, ranges, { picks: { status: [] }, ranges: {} }, byDefault)).toEqual([
            { id: "status", name: "Status", summary: "Any" },
        ]);
    });

    it("clear one filter alone back to its default: Status to its open and active ones", () => {
        const f: Filters = {
            under: "PLAT-2",
            picks: { status: [], labels: ["backend"] },
            ranges: { "field:cf-points": { from: "2", to: null } },
        };
        const noUnder = clearOne(f, UNDER, byDefault);
        expect(noUnder.under ?? null).toBeNull();
        expect(noUnder.picks).toEqual(f.picks);
        expect(clearOne(f, "status", byDefault).picks["status"]).toEqual(byDefault.picks["status"]);
        expect(clearOne(f, "status", byDefault).under).toBe("PLAT-2");
        expect(clearOne(f, "labels", byDefault).picks).toEqual({ status: [] });
        expect(clearOne(f, "field:cf-points", byDefault).ranges).toEqual({});
    });
});

describe("the view under Under (#130)", () => {
    const a = analyse(other);
    const model = a.model;
    const list = facets(other);
    const all = new Set(model.items.keys());

    it("draws the item at the top level, its ancestors hidden though they hold kept items, even when open", () => {
        const f: Filters = { under: "PLAT-4", picks: {}, ranges: {} };
        const matches = matching(model, list, f);
        const v = buildView(a, { expanded: all, showDone: true, matches, under: "PLAT-4" });
        expect(v.nodes.map((n) => n.id)).toEqual(["PLAT-4", "PLAT-6", "PLAT-8", "PLAT-9", "PLAT-7"]);
        expect(v.byId.get("PLAT-4")!.parent).toBeNull();
        for (const id of ancestors(model, "PLAT-4")) {
            expect(v.byId.has(id)).toBe(false);
            expect(v.standIn.has(id)).toBe(false);
        }
        // Links out of the subtree go with what they reach: PLAT-10 waits on PLAT-7, and isn't drawn.
        expect(v.edges.every((e) => subtree(model, "PLAT-4").has(e.source))).toBe(true);
        expect(v.edges.some((e) => e.links.some((l) => l.item === "PLAT-10"))).toBe(false);
    });

    it("keeps an ancestor inside the subtree that holds a match, quieter, as the other filters do", () => {
        const f: Filters = { under: "PLAT-2", picks: { labels: ["backend"] }, ranges: {} };
        const matches = matching(model, list, f)!;
        expect(sorted(shownItems(model, true, matches, "PLAT-2"))).toEqual(["PLAT-2", "PLAT-4"]);
        expect(matches.has("PLAT-2")).toBe(false); // drawn as `ctx`
    });
});

describe("Expand all and Collapse all never show what the filters hide (#130)", () => {
    const model = analyse(other).model;

    /** Every node drawn is shown under the filters: kept, or holding a kept item inside Under's subtree. */
    function check(s: GraphState) {
        const { matches, showDone, under } = filterView(s);
        const shown = shownItems(model, showDone, matches, under);
        const inside = under === null ? null : subtree(model, under);
        const v = drawn(s);
        for (const n of v.nodes) {
            expect(shown.has(n.id), `${n.id} is hidden`).toBe(true);
            expect(inside === null || inside.has(n.id), `${n.id} is outside Under`).toBe(true);
            // A node the filters don't keep is a container drawn quieter: it holds a kept item.
            const holds =
                matches === null || matches.has(n.id) || [...subtree(model, n.id)].some((d) => matches.has(d));
            expect(holds, `${n.id} holds no match`).toBe(true);
        }
        return v;
    }

    const cases: { name: string; set: (s: GraphState) => void }[] = [
        { name: "the default", set: () => {} },
        { name: "Any status", set: (s) => s.setPicks("status", []) },
        { name: "Labels: ux (on a closed item only)", set: (s) => s.setPicks("labels", ["ux"]) },
        { name: "Labels: backend", set: (s) => s.setPicks("labels", ["backend"]) },
        { name: "Type: no type", set: (s) => s.setPicks("type", [""]) },
        { name: "Under PLAT-4", set: (s) => s.setUnder("PLAT-4") },
        { name: "Under PLAT-6, Status Any", set: (s) => (s.setPicks("status", []), s.setUnder("PLAT-6")) },
        {
            name: "Under PLAT-2 and Labels: backend",
            set: (s) => (s.setUnder("PLAT-2"), s.setPicks("labels", ["backend"])),
        },
        { name: "Under PLAT-12", set: (s) => s.setUnder("PLAT-12") },
    ];

    for (const c of cases) {
        it(`under ${c.name}`, () => {
            const store = loaded(other);
            c.set(store.getState());
            // Everything opened by hand first, ancestors included: still nothing hidden is drawn.
            store.setState({ expanded: new Set(model.items.keys()) });
            check(store.getState());
            store.getState().expandAll();
            const open = check(store.getState());
            const { matches, showDone, under } = filterView(store.getState());
            expect(sorted(store.getState().expanded)).toEqual(sorted(openable(model, showDone, matches, under)));
            store.getState().collapseAll();
            const closed = check(store.getState());
            expect(closed.nodes.every((n) => n.parent === null)).toBe(true);
            expect(closed.nodes.length).toBeLessThanOrEqual(open.nodes.length);
        });
    }

    it("never opens Under's hidden ancestors, and collapsed shows Under's item alone, at the top", () => {
        const store = loaded(other);
        store.getState().setUnder("PLAT-6");
        store.getState().expandAll();
        for (const id of ancestors(model, "PLAT-6")) expect(store.getState().expanded.has(id)).toBe(false);
        expect(drawn(store.getState()).nodes.map((n) => n.id)).toEqual(["PLAT-6", "PLAT-9"]);
        store.getState().collapseAll();
        expect(drawn(store.getState()).nodes.map((n) => [n.id, n.parent, n.kind])).toEqual([["PLAT-6", null, "card"]]);
    });
});

describe("Under in the store (#130)", () => {
    it("opens the item, refuses a leaf or an unknown item, and clears", () => {
        const store = loaded(other);
        store.getState().setUnder("PLAT-13");
        store.getState().setUnder("PLAT-999");
        expect(store.getState().filters.under ?? null).toBeNull();
        store.getState().setUnder("PLAT-2");
        expect(store.getState().filters.under).toBe("PLAT-2");
        expect(store.getState().expanded.has("PLAT-2")).toBe(true);
        expect(store.getState().expanded.has("PLAT-1")).toBe(false);
        expect(drawn(store.getState()).nodes[0]).toMatchObject({ id: "PLAT-2", parent: null, kind: "box" });
        store.getState().setUnder(null);
        expect(store.getState().filters.under ?? null).toBeNull();
    });

    it("is cleared by Clear filters, Reset view and its chip's ×, the others kept by the chip", () => {
        const store = loaded(other);
        store.getState().setUnder("PLAT-2");
        store.getState().clearFilters();
        expect(store.getState().filters).toEqual(defaultFilters(other));
        store.getState().setUnder("PLAT-2");
        store.getState().resetView();
        expect(store.getState().filters).toEqual(defaultFilters(other));
        store.getState().setUnder("PLAT-2");
        store.getState().setPicks("labels", ["backend"]);
        store.getState().clearFilter(UNDER);
        expect(store.getState().filters.under ?? null).toBeNull();
        expect(store.getState().filters.picks["labels"]).toEqual(["backend"]);
        store.getState().clearFilter("labels");
        expect(store.getState().filters).toEqual(defaultFilters(other));
    });

    it("is kept when a field is turned off, while that field's filter is cleared", () => {
        const store = loaded(other);
        store.getState().setUnder("PLAT-2");
        store.getState().setPicks("labels", ["backend"]);
        store.getState().setFieldShown("labels", false);
        expect(store.getState().filters.under).toBe("PLAT-2");
        expect(store.getState().filters.picks["labels"]).toBeUndefined();
    });

    it("is saved per source and restored over a reload; a gone item is dropped with the note", () => {
        const storage = memory();
        const store = loaded(other, storage);
        store.getState().setUnder("PLAT-4");
        expect(JSON.parse(storage.map.get(filtersKey(other))!).under).toBe("PLAT-4");
        const again = loaded(other, storage);
        expect(again.getState().filters.under).toBe("PLAT-4");
        expect(again.getState().filterNote).toBeNull();

        const smaller = structuredClone(other);
        smaller.items = smaller.items.filter((i) => !["PLAT-6", "PLAT-7", "PLAT-8", "PLAT-9"].includes(i.id));
        for (const i of smaller.items) i.blockedBy = i.blockedBy.filter((b) => b !== "PLAT-7");
        const leaf = loaded(smaller, storage);
        expect(leaf.getState().filters.under ?? null).toBeNull();
        expect(leaf.getState().filterNote).toMatch(/^1 saved filter pick no longer exists/);
    });

    it("is cleared, with the note, by a jump outside its subtree, and kept by one inside it", () => {
        const store = loaded(other);
        store.getState().setUnder("PLAT-4");
        store.getState().jump("PLAT-9");
        expect(store.getState().filters.under).toBe("PLAT-4");
        expect(store.getState().filterNote).toBeNull();
        store.getState().jump("PLAT-13");
        expect(store.getState().filters.under ?? null).toBeNull();
        expect(store.getState().filterNote).toBe("Filters cleared to show PLAT-13.");
        expect(drawn(store.getState()).byId.has("PLAT-13")).toBe(true);
    });

    it("leaves Status's default as it was: the default filters have no Under", () => {
        expect(defaultFilters(other).under).toBeUndefined();
        expect(NO_FILTERS.under).toBeUndefined();
    });
});
