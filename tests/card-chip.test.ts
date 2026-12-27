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
import { statusColor } from "../src/page/status-colors.ts";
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
    });

    it("keeps the chips of the options picked alone, each in the colour it has among them all (#161)", () => {
        const list = facets(fielded.model.input);
        const id = [...fielded.model.items.values()].find((i) => {
            const v = i.fields?.["cf-plat"];
            return Array.isArray(v) && v.length > 1;
        })!.id;
        const every = cardChips(fielded.model, list, "field:cf-plat")!.chips(id);
        const last = every.at(-1)!;
        expect(cardChips(fielded.model, list, "field:cf-plat", new Set([last.id]))!.chips(id)).toEqual([last]);
        expect(cardChips(fielded.model, list, "field:cf-plat", new Set())!.chips(id)).toEqual([]);
    });

    it("gives a status the app's colour by default, and its own from the input where it has one", () => {
        const input = structuredClone(sample.model.input);
        const colours = () => {
            const status = facets(input).find((f) => f.id === "status")!;
            // The Filters menu reads the option's own colour, the chips and the panel the swatch's.
            expect(status.options.map((o) => cssColor(o.color))).toEqual(swatches(status).map((s) => s.color));
            return Object.fromEntries(swatches(status).map((s) => [s.name, s.color]));
        };
        const [blue, green, purple, red] = ["#1f6feb", "#238636", "#8957e5", "#da3633"];
        const defaults = {
            Draft: blue,
            Backlog: blue,
            Todo: blue,
            "In progress": green,
            "In review": green,
            Done: purple,
            "Not planned": red,
            Duplicate: red,
        };
        expect(colours()).toEqual(defaults);
        input.meta.statuses.find((s) => s.name === "Todo")!.color = "ff8800";
        // One that isn't a colour is as good as none.
        input.meta.statuses.find((s) => s.name === "Done")!.color = "plaid";
        expect(colours()).toEqual({ ...defaults, Todo: "#ff8800" });
    });

    it("gives a status of another name its category's colour, and reads a name whatever its case", () => {
        expect(statusColor({ name: "Shaping", category: "open" })).toBe("#1f6feb");
        expect(statusColor({ name: "QA", category: "active" })).toBe("#238636");
        expect(statusColor({ name: "Shipped", category: "closed" })).toBe("#8957e5");
        expect(statusColor({ name: "NOT_PLANNED", category: "closed" })).toBe("#da3633");
        expect(statusColor({ name: " cancelled ", category: "closed" })).toBe("#da3633");
        expect(statusColor({ name: "Cancelled", category: "open" })).toBe("#1f6feb");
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
        // Status's are its card chips' colours, keyed by the status's id.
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
