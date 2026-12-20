import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { isClosed } from "../src/core/model.ts";
import { validateInput } from "../src/core/validate.ts";
import { marks, trace } from "../src/page/trace.ts";
import { buildView, openable, shownItems } from "../src/page/view.ts";
import { readJson } from "./helpers.ts";

function load(path: string): Input {
    const r = validateInput(readJson(path));
    if (!r.ok) throw new Error(path);
    return r.doc;
}

const sample = analyse(load("fixtures/sample/input.json"));
const other = analyse(load("fixtures/other/input.json"));
const none = new Set<string>();

describe("the view", () => {
    it("opens collapsed to the top level: the open top-level items, as cards", () => {
        const v = buildView(sample, { expanded: none, showDone: false });
        const top = sample.model.roots.filter((id) => shownItems(sample.model, false).has(id));
        expect(v.nodes.map((n) => n.id)).toEqual(top);
        expect(v.nodes.every((n) => n.kind === "card" && n.parent === null)).toBe(true);
        expect(top.length).toBeGreaterThan(50);
    });

    it("shows every shown item expanded, and every item with Done on", () => {
        const open = buildView(sample, { expanded: openable(sample.model, false), showDone: false });
        expect(open.nodes.length).toBe(shownItems(sample.model, false).size);
        expect(open.nodes.length).toBe(
            [...sample.model.items.keys()].filter((id) => !isClosed(sample.model, id)).length,
        );
        const all = buildView(sample, { expanded: openable(sample.model, true), showDone: true });
        expect(all.nodes.length).toBe(sample.model.items.size);
        // A box comes before what's in it.
        const seen = new Set<string>();
        const early: string[] = [];
        for (const n of all.nodes) {
            if (n.parent !== null && !seen.has(n.parent)) early.push(n.id);
            seen.add(n.id);
        }
        expect(early).toEqual([]);
    });

    it("draws a hidden item's links from its highest closed box, merged with a count", () => {
        const v = buildView(other, { expanded: none, showDone: false });
        expect(v.nodes.map((n) => n.id)).toEqual(["PLAT-1", "PLAT-12"]);
        expect(v.standIn.get("PLAT-9")).toBe("PLAT-1");
        expect(v.edges).toEqual([
            {
                id: "PLAT-1->PLAT-12",
                source: "PLAT-1",
                target: "PLAT-12",
                links: [{ blocker: "PLAT-1", item: "PLAT-12" }],
                crossing: false,
                met: false,
                added: false,
                removed: false,
            },
        ]);
        // PLAT-2 blocks PLAT-3, PLAT-7 blocks PLAT-10: both inside PLAT-1, so hidden there.
        const one = buildView(other, { expanded: new Set(["PLAT-1"]), showDone: false });
        expect(one.edges.map((e) => [e.id, e.links.length, e.crossing])).toEqual([
            ["PLAT-2->PLAT-3", 2, true],
            ["PLAT-1->PLAT-12", 1, false],
        ]);
    });

    it("hides links inside an open box between an item and its own box", () => {
        const v = buildView(other, { expanded: openable(other.model, true), showDone: true });
        for (const e of v.edges) {
            expect(other.model.items.get(e.target)?.parent === e.source).toBe(false);
            expect(e.source).not.toBe(e.target);
        }
        // PLAT-8 (closed) blocks PLAT-9: drawn with Done on, as met.
        expect(v.edges.find((e) => e.id === "PLAT-8->PLAT-9")?.met).toBe(true);
    });
});

describe("the trace", () => {
    it("walks the item graph, inherited waits included", () => {
        const t = trace(other, "PLAT-10");
        // PLAT-10 waits on PLAT-7 (its own link) and on PLAT-2's subtree (PLAT-3's blocker).
        expect([...t.up].toSorted()).toEqual(["PLAT-2", "PLAT-4", "PLAT-6", "PLAT-7", "PLAT-9"]);
        expect([...t.down].toSorted()).toEqual(["PLAT-1", "PLAT-12", "PLAT-13", "PLAT-3"]);
    });

    it("puts the selection and what it waits on in the selected state, and the rest, downstream included, in the unselected one (#39)", () => {
        const v = buildView(other, { expanded: openable(other.model, false), showDone: false });
        const m = marks(other, v, "PLAT-13", "none");
        expect(m.nodes.get("PLAT-13")).toBe("selected");
        expect(m.nodes.get("PLAT-1")).toBe("up");
        expect(m.edges.get("PLAT-1->PLAT-12")).toBe("up");
        expect(m.nodes.get("PLAT-14")).toBe("up");
        // Nothing is faded or marked downstream: every other node is plain.
        const t = trace(other, "PLAT-13");
        for (const n of v.nodes) expect(["selected", "up", "plain"]).toContain(m.nodes.get(n.id));
        const downOnly = v.nodes.filter((n) => t.down.has(n.id) && !t.up.has(n.id));
        expect(downOnly.length).toBeGreaterThan(0);
        expect(downOnly.map((n) => m.nodes.get(n.id))).toEqual(downOnly.map(() => "plain"));
        expect([...m.edges.values()].every((e) => e === "up" || e === "plain")).toBe(true);
        const chain = marks(other, v, null, "critical");
        expect(chain.nodes.get("PLAT-13")).toBe("lit"); // on the longest chain
        expect(chain.nodes.get("PLAT-14")).toBe("plain");
    });

    it("gives a selected parent's open descendants the selected state", () => {
        const v = buildView(other, { expanded: openable(other.model, false), showDone: false });
        const parent = v.nodes.find((n) => n.kind === "box")!;
        const m = marks(other, v, parent.id, "none");
        expect(m.nodes.get(parent.id)).toBe("selected");
        for (const c of parent.children) expect(["selected", "up"]).toContain(m.nodes.get(c));
    });
});
