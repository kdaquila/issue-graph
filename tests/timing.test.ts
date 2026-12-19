// The analysis of a generated 3,000-item input stays under a budget (#357): 100 ms. Today's Python
// takes 165 ms at that size (#354, section 6). The best of several runs is timed, after a warm-up,
// so one slow run on a busy machine doesn't fail the gate.
import { describe, expect, it } from "vitest";
import type { Input, Item } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { STATUSES } from "./build.ts";

const BUDGET_MS = 100;

/** A seeded random number generator (mulberry32), so the input is the same every run. */
function random(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * About `n` items shaped like this repository's issues, ten times over: workstreams of epics of
 * issues (three levels), three in four not ready, a tenth closed, a few in progress, siblings
 * mostly in a chain and about one link in five across the tree, always to an earlier item.
 */
export function generate(n: number, seed = 357): Input {
    const rand = random(seed);
    const items: Item[] = [];
    const status = () => {
        const r = rand();
        return r < 0.1 ? "done" : r < 0.13 ? "doing" : r < 0.88 ? "draft" : "todo";
    };
    const add = (parent: string | null, blockedBy: string[]) => {
        const id = String(items.length + 1);
        const earlier = items.length > 0 && rand() < 0.2 ? [String(1 + Math.floor(rand() * items.length))] : [];
        const links = [...new Set([...blockedBy, ...earlier])].filter((b) => b !== parent);
        items.push({ id, key: `#${id}`, title: `Item ${id}`, status: status(), parent, blockedBy: links });
        return id;
    };
    while (items.length < n) {
        const w = add(null, []);
        let prevEpic: string | null = null;
        for (let e = 0; e < 10 && items.length < n; e++) {
            const epic = add(w, prevEpic !== null && rand() < 0.5 ? [prevEpic] : []);
            prevEpic = epic;
            let prev: string | null = null;
            for (let i = 0; i < 9 && items.length < n; i++) {
                prev = add(epic, prev !== null && rand() < 0.7 ? [prev] : []);
            }
        }
    }
    // A link to an earlier item can be one to an ancestor; the checks flag those, and they're kept.
    return {
        schema: "issue-graph/input@1.0",
        source: { asOf: "2026-12-19T00:00:00Z", limits: { maxDepth: 8, maxChildren: 100, maxLinks: 50 } },
        profile: { maxDepth: 3 },
        meta: { statuses: STATUSES.map((s) => ({ ...s })) },
        items,
    };
}

describe("the analysis' speed", () => {
    it(`analyses 3,000 items in under ${BUDGET_MS} ms`, () => {
        const input = generate(3000);
        expect(input.items).toHaveLength(3000);
        analyse({ ...input }); // warm-up
        let best = Infinity;
        for (let run = 0; run < 5; run++) {
            const fresh = { ...input }; // a new object, so the memo doesn't answer
            const start = performance.now();
            const a = analyse(fresh);
            best = Math.min(best, performance.now() - start);
            expect(a.states.size).toBe(3000);
        }
        console.log(`analyse, 3,000 items: ${best.toFixed(1)} ms (best of 5)`);
        expect(best).toBeLessThan(BUDGET_MS);
    });
});
