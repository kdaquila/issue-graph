// The layout, headless: ELK itself (elk.bundled, no worker) on the fixtures' views. It checks the
// layers run left to right along every link, every node sits inside its box, the same view always
// gives the same picture, and the budget on the ogp fixture fully expanded.
import ELK from "elkjs/lib/elk.bundled.js";
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse, type Analysis } from "../src/core/analyse.ts";
import { validateInput } from "../src/core/validate.ts";
import { absolute, CARD, fromElk, toElk, type Layout } from "../src/page/layout.ts";
import { buildView, openable, type View } from "../src/page/view.ts";
import { readJson } from "./helpers.ts";

function load(path: string): Analysis {
    const r = validateInput(readJson(path));
    if (!r.ok) throw new Error(path);
    return analyse(r.doc as Input);
}

const elk = new ELK();
const ogp = load("fixtures/ogp/input.json");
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

    it("runs every link left to right on the ogp fixture, collapsed and fully expanded", async () => {
        for (const expanded of [new Set<string>(), openable(ogp.model, false)]) {
            const view = buildView(ogp, { expanded, showDone: false });
            const laid = await lay(view);
            expect(leftToRight(view, laid, ogp)).toEqual([]);
            for (const e of view.edges) expect(laid.edges.get(e.id)?.length ?? 0).toBeGreaterThanOrEqual(2);
        }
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
        const view = buildView(ogp, { expanded: new Set(), showDone: false });
        const a = await lay(view);
        const b = await lay(buildView(ogp, { expanded: new Set(), showDone: false }));
        expect([...b.nodes]).toEqual([...a.nodes]);
        expect([...b.edges]).toEqual([...a.edges]);
        expect(a.nodes.get(view.nodes[0]?.id ?? "")?.width).toBe(CARD.width);
    });

    it("lays the ogp fixture out fully expanded, Done included, within its budget", async () => {
        const view = buildView(ogp, { expanded: openable(ogp.model, true), showDone: true });
        const graph = toElk(view);
        let best = Infinity;
        for (let i = 0; i < 3; i++) {
            const t = performance.now();
            await elk.layout(structuredClone(graph));
            best = Math.min(best, performance.now() - t);
        }
        // Measured about 0.1 s on the owner's machine (.claude/rules/page.md); the budget is 2 s.
        expect(view.nodes.length).toBe(ogp.model.items.size);
        expect(best).toBeLessThan(2000);
    }, 30000);
});
