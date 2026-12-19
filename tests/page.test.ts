import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { counts } from "../src/page/counts.ts";
import { loadInput, readInput } from "../src/page/load.ts";
import { here } from "./helpers.ts";

const other = readFileSync(here("fixtures/other/input.json"), "utf8");

describe("the placeholder page's data", () => {
    it("counts an input's items by category, and its metadata", () => {
        const loaded = readInput(other);
        if (loaded.state !== "ready") throw new Error(loaded.state);
        expect(counts(loaded.input)).toEqual({
            items: 14,
            byCategory: { open: 6, active: 5, closed: 3 },
            withParent: 12,
            links: 5,
            meta: { statuses: 4, types: 5, fields: 0, labels: 2, people: 2, milestones: 1 },
        });
    });

    it("loads from the local server, and says when there's no file", async () => {
        const ok = (await loadInput(async () => new Response(other))) as { state: string };
        expect(ok.state).toBe("ready");
        const missing = await loadInput(async () => new Response("", { status: 404 }));
        expect(missing).toEqual({ state: "missing" });
        const broken = await loadInput(async () => new Response("{"));
        expect(broken.state).toBe("refused");
    });
});
