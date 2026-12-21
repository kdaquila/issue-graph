import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { isClosed } from "../src/core/model.ts";
import { validateInput } from "../src/core/validate.ts";
import { buildView, openable, selectedNode, shownItems } from "../src/page/view.ts";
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

describe("the selected node (#117)", () => {
    it("is the selected item's own node, or the closed box standing for it, and nothing else", () => {
        const open = buildView(other, { expanded: openable(other.model, false), showDone: false });
        expect(selectedNode(open, "PLAT-13")).toBe("PLAT-13");
        expect(selectedNode(open, null)).toBeNull();
        expect(selectedNode(open, "nowhere")).toBeNull();
        // Closed, a parent stands for what's under it: PLAT-1 for PLAT-2.
        const shut = buildView(other, { expanded: new Set(), showDone: false });
        expect(shut.byId.has("PLAT-2")).toBe(false);
        expect(selectedNode(shut, "PLAT-2")).toBe("PLAT-1");
    });
});
