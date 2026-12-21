// The card's chip (#110; Color by's colouring, #39, before it): option colours where the input gives
// them, the palette otherwise, one chip per value in the options' order, none for no value, and
// text that reads on every chip.
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import {
    cardChips,
    contrast,
    DARK_TEXT,
    LIGHT_TEXT,
    luminance,
    optionSwatches,
    PALETTE,
    swatches,
    textOn,
} from "../src/page/card-chip.ts";
import { cssColor, facets } from "../src/page/filters.ts";
import { otherWithFields, readJson } from "./helpers.ts";

const fielded = analyse(otherWithFields() as Input);
const sample = analyse(readJson("fixtures/sample/input.json") as Input);

const names = (chips: readonly { name: string }[]) => chips.map((c) => c.name);

describe("Card chip", () => {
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
        for (const f of list) expect(cardChips(fielded.model, list, f.id)?.facet).toBe(f);
        expect(cardChips(fielded.model, list, null)).toBeNull();
        expect(cardChips(fielded.model, list, "field:gone")).toBeNull();
    });

    it("takes an option's own colour where given, and the palette by its place where not, with no 'No …'", () => {
        const list = facets(fielded.model.input);
        const team = swatches(list.find((f) => f.id === "field:cf-team")!);
        expect(team).toEqual([
            { id: "t-core", name: "Core", color: "#0969da", text: textOn("#0969da") },
            { id: "t-growth", name: "Growth", color: "#1a7f37", text: textOn("#1a7f37") },
        ]);
        const plat = swatches(list.find((f) => f.id === "field:cf-plat")!);
        expect(plat.map((s) => s.color)).toEqual([PALETTE[0], PALETTE[1], PALETTE[2]]);
        // The fixture's statuses have no colour, so the palette in their order: Status's chips too.
        const status = swatches(list.find((f) => f.id === "status")!);
        expect(status.map((s) => s.color)).toEqual(PALETTE.slice(0, status.length));
    });

    it("gives an item one chip per value, in the options' order, and none with no value", () => {
        const list = facets(fielded.model.input);
        const team = cardChips(fielded.model, list, "field:cf-team")!;
        expect(names(team.chips("PLAT-6"))).toEqual(["Core"]);
        expect(team.chips("PLAT-1")).toEqual([]);
        const plat = cardChips(fielded.model, list, "field:cf-plat")!;
        // PLAT-7 is iOS and Android, in the options' order whatever the item's.
        expect(names(plat.chips("PLAT-7"))).toEqual(["iOS", "Android"]);
        expect(plat.chips("PLAT-7")).toBe(plat.chips("PLAT-7"));
        expect(plat.chips("PLAT-13")).toEqual([]);
        expect(names(cardChips(fielded.model, list, "status")!.chips("PLAT-1"))).toEqual(["In Progress"]);
    });

    it("gives the panel Status's swatches always, another facet's only where its options have colours (#120)", () => {
        const list = facets(fielded.model.input);
        const of = (id: string) => optionSwatches(list.find((f) => f.id === id)!);
        // Status's are its card chips' colours, the palette here, keyed by the status's id.
        const status = of("status")!;
        expect([...status.values()]).toEqual(swatches(list.find((f) => f.id === "status")!));
        expect(status.get("10001")?.name).toBe("In Progress");
        // Team's options have colours; Platforms', Type's and Milestone's don't.
        expect(of("field:cf-team")?.get("t-core")?.color).toBe("#0969da");
        expect(of("field:cf-plat")).toBeNull();
        expect(of("type")).toBeNull();
        expect(of("milestone")).toBeNull();
    });

    it("reads hex colours, with or without their #", () => {
        const list = facets(sample.model.input);
        const labels = list.find((f) => f.id === "labels");
        expect(labels).toBeDefined();
        for (const s of swatches(labels!)) expect(s.color).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it("picks dark or white text, whichever reads better, on every chip colour", () => {
        expect(textOn("#ffffff")).toBe(DARK_TEXT);
        expect(textOn("#000000")).toBe(LIGHT_TEXT);
        expect(textOn("not a colour")).toBe(DARK_TEXT);
        // The palette, GitHub's named colours and the sample's labels: at least 4.5:1 (WCAG AA) on each.
        const named = ["GRAY", "BLUE", "GREEN", "YELLOW", "ORANGE", "RED", "PINK", "PURPLE"].map((n) => cssColor(n)!);
        const labels = swatches(facets(sample.model.input).find((f) => f.id === "labels")!).map((s) => s.color);
        for (const c of [...PALETTE, ...named, ...labels]) {
            const ratio = contrast(luminance(c)!, luminance(textOn(c))!);
            expect({ c, ok: ratio >= 4.5 }).toEqual({ c, ok: true });
        }
    });
});
