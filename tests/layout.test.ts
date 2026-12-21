// The layout, headless: ELK itself (elk.bundled, no worker) on the fixtures' views. It checks the
// layers run left to right along every link, every node sits inside its box, the same view always
// gives the same picture, and the budget on the sample fixture fully expanded.
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkNode } from "elkjs/lib/elk-api.js";
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse, type Analysis } from "../src/core/analyse.ts";
import { validateInput } from "../src/core/validate.ts";
import { absolute, CARD, fromElk, keepInPlace, layOut, toElk, toggleMiddle, type Layout } from "../src/page/layout.ts";
import { buildView, openable, type View } from "../src/page/view.ts";
import { makeInput } from "./build.ts";
import { readJson } from "./helpers.ts";

function load(path: string): Analysis {
    const r = validateInput(readJson(path));
    if (!r.ok) throw new Error(path);
    return analyse(r.doc as Input);
}

const elk = new ELK();
const sample = load("fixtures/sample/input.json");
const other = load("fixtures/other/input.json");

/** The `other` fixture's PLAT-1 renamed to ELK's own root's id. */
const rename = (id: string) => (id === "PLAT-1" ? "root" : id);

async function lay(view: View): Promise<Layout> {
    return fromElk(await elk.layout(toElk(view)));
}

/** The top-level nodes grouped into layers by their x, left to right, each top to bottom. */
function layers(view: View, layout: Layout): string[][] {
    const byX = new Map<number, { id: string; y: number }[]>();
    for (const n of view.nodes) {
        if (n.parent !== null) continue;
        const b = layout.nodes.get(n.id);
        if (b === undefined) throw new Error(n.id);
        const x = Math.round(b.x);
        byX.set(x, [...(byX.get(x) ?? []), { id: n.id, y: b.y }]);
    }
    return [...byX].toSorted(([a], [b]) => a - b).map(([, ns]) => ns.toSorted((a, b) => a.y - b.y).map((n) => n.id));
}

/** Every drawn link runs left to right: its source ends before its target starts. */
function leftToRight(view: View, layout: Layout, a: Analysis): string[] {
    const wrong: string[] = [];
    for (const e of view.edges) {
        if (e.links.every((l) => a.graph.component.get(l.blocker) === a.graph.component.get(l.item))) continue;
        const s = absolute(layout, view, e.source);
        const t = absolute(layout, view, e.target);
        if (s === undefined || t === undefined) throw new Error(e.id);
        if (s.x + s.width > t.x + 0.5) wrong.push(e.id);
    }
    return wrong;
}

/** The nodes not inside their box, and the sibling pairs that overlap. */
function misplaced(view: View, layout: Layout): string[] {
    const wrong: string[] = [];
    const at = (id: string) => {
        const b = layout.nodes.get(id);
        if (b === undefined) throw new Error(id);
        return b;
    };
    for (const n of view.nodes) {
        if (n.parent === null) continue;
        const c = at(n.id);
        const p = at(n.parent);
        if (c.x < 0 || c.y < 0 || c.x + c.width > p.width + 0.5 || c.y + c.height > p.height + 0.5) wrong.push(n.id);
    }
    for (const n of view.nodes) {
        const kids = n.children.filter((k) => view.byId.has(k));
        for (const [i, a] of kids.entries()) {
            for (const b of kids.slice(i + 1)) {
                const p = at(a);
                const q = at(b);
                if (p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height)
                    wrong.push(`${a}/${b}`);
            }
        }
    }
    return wrong;
}

/** Whether a point lies on a box, to a pixel. */
const on = (
    p: { x: number; y: number } | undefined,
    b: { x: number; y: number; width: number; height: number } | undefined,
): boolean =>
    p !== undefined &&
    b !== undefined &&
    p.x >= b.x - 1 &&
    p.x <= b.x + b.width + 1 &&
    p.y >= b.y - 1 &&
    p.y <= b.y + b.height + 1;

/** The edges whose route doesn't start on its source and end on its target. */
function loose(view: View, layout: Layout): string[] {
    return view.edges
        .filter((e) => {
            const route = layout.edges.get(e.id) ?? [];
            return (
                !on(route[0], absolute(layout, view, e.source)) || !on(route.at(-1), absolute(layout, view, e.target))
            );
        })
        .map((e) => e.id);
}

/** An engine that's down: it refuses every graph. */
async function down(): Promise<ElkNode> {
    throw new Error("down");
}

describe("the layout", () => {
    it("lays the other fixture out in layers along its links, collapsed and open", async () => {
        const collapsed = buildView(other, { expanded: new Set(), showDone: false });
        expect(layers(collapsed, await lay(collapsed))).toEqual([["PLAT-1"], ["PLAT-12"]]);

        const open = buildView(other, { expanded: openable(other.model, true), showDone: true });
        const laid = await lay(open);
        expect(leftToRight(open, laid, other)).toEqual([]);
        // Inside PLAT-1: PLAT-2 before PLAT-3 (its blocker); PLAT-14 has no links.
        const x = (id: string) => absolute(laid, open, id)?.x ?? NaN;
        expect(x("PLAT-2")).toBeLessThan(x("PLAT-3"));
        expect(x("PLAT-6")).toBeLessThan(x("PLAT-7"));
        expect(x("PLAT-8")).toBeLessThan(x("PLAT-9"));
        // Every node sits inside its box.
        for (const n of open.nodes) {
            if (n.parent === null) continue;
            const c = laid.nodes.get(n.id);
            const p = laid.nodes.get(n.parent);
            if (c === undefined || p === undefined) throw new Error(n.id);
            expect(c.x).toBeGreaterThanOrEqual(0);
            expect(c.y).toBeGreaterThanOrEqual(0);
            expect(c.x + c.width).toBeLessThanOrEqual(p.width + 0.5);
            expect(c.y + c.height).toBeLessThanOrEqual(p.height + 0.5);
        }
    });

    it("runs every link left to right on the sample fixture, collapsed and fully expanded", async () => {
        for (const expanded of [new Set<string>(), openable(sample.model, false)]) {
            const view = buildView(sample, { expanded, showDone: false });
            const laid = await lay(view);
            expect(leftToRight(view, laid, sample)).toEqual([]);
            for (const e of view.edges) expect(laid.edges.get(e.id)?.length ?? 0).toBeGreaterThanOrEqual(2);
        }
    });

    it("wraps an open box's unlinked children into a grid no more than twice as tall as it is wide", async () => {
        // #22 in the sample: ten sub-issues with no links among them (six open), one column before #373.
        const view = buildView(sample, { expanded: new Set(["16", "22"]), showDone: false });
        const laid = await lay(view);
        const box = laid.nodes.get("22");
        if (box === undefined) throw new Error("22");
        expect(box.height).toBeLessThanOrEqual(2 * box.width);
        expect(misplaced(view, laid)).toEqual([]);
        // In the file's order, row by row.
        const kids = view.byId.get("22")?.children ?? [];
        expect(kids.length).toBe(6);
        const place = kids.map((k) => laid.nodes.get(k) ?? { x: NaN, y: NaN });
        const rowMajor = place.toSorted((a, b) => a.y - b.y || a.x - b.x);
        expect(place).toEqual(rowMajor);

        const all = buildView(sample, { expanded: openable(sample.model, true), showDone: true });
        const allLaid = await lay(all);
        expect(misplaced(all, allLaid)).toEqual([]);
        expect(loose(all, allLaid)).toEqual([]);
        const tall = all.nodes.filter((n) => {
            if (n.kind !== "box" || n.children.length < 2) return false;
            if (all.edges.some((e) => n.children.includes(e.source) || n.children.includes(e.target))) return false;
            const b = allLaid.nodes.get(n.id);
            return b === undefined || b.height > 2 * b.width;
        });
        expect(tall.map((n) => n.id)).toEqual([]);
    });

    it("keeps a box's linked children in layers beside the grid of its unlinked ones", async () => {
        // P holds A -> B (linked), C, D, E (unlinked cards) and F, an open box with G -> H inside.
        const doc = makeInput([
            ["P", "todo", null],
            ["A", "todo", "P"],
            ["B", "todo", "P", ["A"]],
            ["C", "todo", "P"],
            ["D", "todo", "P"],
            ["E", "todo", "P"],
            ["F", "todo", "P"],
            ["G", "todo", "F"],
            ["H", "todo", "F", ["G"]],
            ["Q", "todo", null, ["P"]],
        ]);
        const checked = validateInput(doc);
        if (!checked.ok) throw new Error("refused");
        const a = analyse(checked.doc);
        const view = buildView(a, { expanded: new Set(["P", "F"]), showDone: false });
        const graph = toElk(view);
        const p = graph.children?.find((c) => c.id === "n:P");
        expect(p?.children?.map((c) => c.id)).toEqual(["n:A", "n:B", "g:P"]);
        expect(p?.children?.[2]?.children?.map((c) => c.id)).toEqual(["n:C", "n:D", "n:E", "n:F"]);

        const laid = await lay(view);
        expect([...laid.nodes.keys()].toSorted()).toEqual(view.nodes.map((n) => n.id).toSorted());
        expect(misplaced(view, laid)).toEqual([]);
        expect(leftToRight(view, laid, a)).toEqual([]);
        expect(loose(view, laid)).toEqual([]);
        const x = (id: string) => absolute(laid, view, id)?.x ?? NaN;
        expect(x("A")).toBeLessThan(x("B"));
        expect(x("G")).toBeLessThan(x("H"));
    });

    it("starts unlinked groups at the left edge, not centred under a wide open box (#20)", async () => {
        // W opens into a chain of six; L and M are loose cards; X -> Y a small chain of its own.
        const doc = makeInput([
            ["W", "todo", null],
            ["A1", "todo", "W"],
            ["A2", "todo", "W", ["A1"]],
            ["A3", "todo", "W", ["A2"]],
            ["A4", "todo", "W", ["A3"]],
            ["A5", "todo", "W", ["A4"]],
            ["A6", "todo", "W", ["A5"]],
            ["L", "todo", null],
            ["M", "todo", null],
            ["X", "todo", null],
            ["Y", "todo", null, ["X"]],
        ]);
        const checked = validateInput(doc);
        if (!checked.ok) throw new Error("refused");
        const a = analyse(checked.doc);
        const view = buildView(a, { expanded: new Set(["W"]), showDone: false });
        const laid = await lay(view);
        expect(misplaced(view, laid)).toEqual([]);
        expect(leftToRight(view, laid, a)).toEqual([]);
        expect(loose(view, laid)).toEqual([]);
        const at = (id: string) => laid.nodes.get(id) ?? { x: NaN, y: NaN, width: NaN, height: NaN };
        const left = at("W").x;
        // The box is wider than the rest put together, so a centred card would sit far right of it.
        expect(at("W").width).toBeGreaterThan(4 * CARD.width);
        for (const id of ["L", "M", "X"]) expect(at(id).x).toBe(left);
        // Y as far left as its link allows: one layer gap after X.
        expect(at("Y").x).toBeLessThan(at("X").x + 2 * CARD.width);
        expect(laid.width).toBeLessThanOrEqual(at("W").width + 2 * left + 0.5);
    });

    it("keeps a box's ▸ or ▾ on screen when it's opened or closed, wherever the layout moves it (#26, #95)", async () => {
        // Every box open, then each nested one closed and opened again: closing a box inside a box
        // moves it in the new layout, and the view pans by as much, at the same zoom.
        const all = openable(sample.model, true);
        const nested = [...all].filter((id) => sample.model.items.get(id)?.parent != null).slice(0, 5);
        expect(nested.length).toBe(5);
        const open = buildView(sample, { expanded: all, showDone: true });
        const openLaid = { view: open, layout: await lay(open) };
        const viewport = { x: 40, y: -30, zoom: 0.37 };
        // The toggle's middle: the same way in from the left on a card and a box, halfway down a
        // card (62) or a box's header (56).
        const screen = (laid: typeof openLaid, vp: typeof viewport, id: string) => {
            const b = absolute(laid.layout, laid.view, id);
            if (b === undefined) throw new Error(id);
            return { x: vp.x + b.x * vp.zoom, y: vp.y + (b.y + toggleMiddle(laid.view, id)) * vp.zoom };
        };
        let moved = 0;
        for (const id of nested) {
            const closed = buildView(sample, { expanded: new Set([...all].filter((x) => x !== id)), showDone: true });
            const closedLaid = { view: closed, layout: await lay(closed) };
            const shut = keepInPlace(id, openLaid, closedLaid, viewport);
            expect(shut.zoom).toBe(viewport.zoom);
            expect(screen(closedLaid, shut, id).x).toBeCloseTo(screen(openLaid, viewport, id).x, 6);
            expect(screen(closedLaid, shut, id).y).toBeCloseTo(screen(openLaid, viewport, id).y, 6);
            // Closed, its card's top left sits 3 higher than the box's did, its ▸ where ▾ was.
            const top = (laid: typeof openLaid, vp: typeof viewport) =>
                vp.y + (absolute(laid.layout, laid.view, id)?.y ?? Number.NaN) * vp.zoom;
            expect(top(closedLaid, shut)).toBeCloseTo(top(openLaid, viewport) - 3 * viewport.zoom, 6);
            const again = keepInPlace(id, closedLaid, openLaid, shut);
            expect(again.x).toBeCloseTo(viewport.x, 6);
            expect(again.y).toBeCloseTo(viewport.y, 6);
            if (shut.x !== viewport.x || shut.y !== viewport.y) moved++;
        }
        // The case the view would jump on: the layout does move most of them.
        expect(moved).toBeGreaterThan(0);
        // An item in only one of the pictures leaves the view as it was.
        const top = buildView(sample, { expanded: new Set(), showDone: true });
        const nestedOnly = nested[0] ?? "";
        expect(keepInPlace(nestedOnly, openLaid, { view: top, layout: await lay(top) }, viewport)).toBe(viewport);
    });

    it("lays out again without compaction when ELK refuses it, and passes other refusals on", async () => {
        const view = buildView(other, { expanded: new Set(), showDone: false });
        const graph = toElk(view);
        const seen: (string | undefined)[] = [];
        const picky = async (g: ElkNode) => {
            const strategy = g.layoutOptions?.["elk.layered.compaction.postCompaction.strategy"];
            seen.push(strategy);
            if (strategy !== undefined) throw new Error("Invalid hitboxes");
            return elk.layout(g);
        };
        const laid = fromElk(await layOut(picky, graph));
        expect(seen).toEqual(["LEFT", undefined]);
        expect([...laid.nodes.keys()].toSorted()).toEqual(view.nodes.map((n) => n.id).toSorted());
        // The graph handed in is left as it was.
        expect(graph.layoutOptions?.["elk.layered.compaction.postCompaction.strategy"]).toBe("LEFT");

        const bare = { ...graph, layoutOptions: {} };
        await expect(layOut(down, bare)).rejects.toThrow("down");
    });

    it("lays out an item whose id is ELK's own root's", async () => {
        const doc = structuredClone(readJson("fixtures/other/input.json")) as Input;
        for (const item of doc.items) {
            item.id = rename(item.id);
            item.parent = item.parent === null ? null : rename(item.parent);
            item.blockedBy = item.blockedBy.map(rename);
        }
        const checked = validateInput(doc);
        if (!checked.ok) throw new Error("the renamed fixture is refused");
        const a = analyse(checked.doc);
        const view = buildView(a, { expanded: openable(a.model, true), showDone: true });
        const laid = await lay(view);
        expect([...laid.nodes.keys()].toSorted()).toEqual(view.nodes.map((n) => n.id).toSorted());
        expect(leftToRight(view, laid, a)).toEqual([]);
        expect(laid.edges.has("root->PLAT-12")).toBe(true);
    });

    it("gives the same picture for the same view", async () => {
        const view = buildView(sample, { expanded: new Set(), showDone: false });
        const a = await lay(view);
        const b = await lay(buildView(sample, { expanded: new Set(), showDone: false }));
        expect([...b.nodes]).toEqual([...a.nodes]);
        expect([...b.edges]).toEqual([...a.edges]);
        expect(a.nodes.get(view.nodes[0]?.id ?? "")?.width).toBe(CARD.width);
    });

    it("lays the sample fixture out fully expanded, Done included, within its budget", async () => {
        const view = buildView(sample, { expanded: openable(sample.model, true), showDone: true });
        const graph = toElk(view);
        let best = Infinity;
        for (let i = 0; i < 3; i++) {
            const t = performance.now();
            await elk.layout(structuredClone(graph));
            best = Math.min(best, performance.now() - t);
        }
        // Measured about 0.1 s on the owner's machine (.claude/rules/page.md); the budget is 2 s.
        expect(view.nodes.length).toBe(sample.model.items.size);
        expect(best).toBeLessThan(2000);
    }, 30000);
});
