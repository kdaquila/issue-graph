// Color by's colouring (#39): option colours where the input gives them, the palette otherwise, an
// item's first value in the options' order, and the "none" colour for an item with no value.
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { coloring, legend, NONE_COLOR, PALETTE } from "../src/page/color-by.ts";
import { facets } from "../src/page/filters.ts";
import { otherWithFields, readJson } from "./helpers.ts";

const fielded = analyse(otherWithFields() as Input);
const sample = analyse(readJson("fixtures/sample/input.json") as Input);

describe("Color by", () => {
    it("offers every facet the Filters menu lists", () => {
        const list = facets(fielded.model.input);
        expect(list.map((f) => f.name)).toEqual([
            "Type",
            "Status",
            "Team",
            "Platforms",
            "Milestone",
            "Labels",
            "Assignees",
            "Author",
        ]);
        for (const f of list) expect(coloring(fielded.model, list, f.id)?.facet).toBe(f);
        expect(coloring(fielded.model, list, null)).toBeNull();
        expect(coloring(fielded.model, list, "field:gone")).toBeNull();
    });

    it("takes an option's own colour where given, and the palette by its place where not", () => {
        const list = facets(fielded.model.input);
        const team = legend(list.find((f) => f.id === "field:cf-team")!);
        expect(team).toEqual([
            { id: "", name: "No Team", color: NONE_COLOR },
            { id: "t-core", name: "Core", color: "#0969da" },
            { id: "t-growth", name: "Growth", color: "#1a7f37" },
        ]);
        const plat = legend(list.find((f) => f.id === "field:cf-plat")!);
        expect(plat.map((s) => s.color)).toEqual([NONE_COLOR, PALETTE[0], PALETTE[1], PALETTE[2]]);
        // Status has no "No …"; the fixture's statuses have no colour, so the palette in their order.
        const status = legend(list.find((f) => f.id === "status")!);
        expect(status.map((s) => s.color)).toEqual(PALETTE.slice(0, status.length));
    });

    it("colours an item by its value, its first in the options' order when it has several, else none", () => {
        const list = facets(fielded.model.input);
        const team = coloring(fielded.model, list, "field:cf-team")!;
        expect(team.color("PLAT-6")).toBe("#0969da");
        expect(team.color("PLAT-7")).toBe("#1a7f37");
        expect(team.color("PLAT-1")).toBe(NONE_COLOR);
        const plat = coloring(fielded.model, list, "field:cf-plat")!;
        // PLAT-7 is iOS and Android: iOS comes first among the options.
        expect(plat.color("PLAT-7")).toBe(PALETTE[1]);
        expect(plat.color("PLAT-10")).toBe(PALETTE[2]);
        expect(plat.color("PLAT-13")).toBe(NONE_COLOR);
    });

    it("reads hex colours, with or without their #", () => {
        const list = facets(sample.model.input);
        const labels = list.find((f) => f.id === "labels");
        expect(labels).toBeDefined();
        for (const s of legend(labels!)) expect(s.color === NONE_COLOR || /^#[0-9a-f]{6}$/i.test(s.color)).toBe(true);
    });
});
