// The filters, headless: every facet comes from the input's metadata (on both fixtures and on `other`
// given fields of its own), picks are or-ed within a facet and and-ed across, Under keeps a subtree,
// a saved view is checked against a new input, and the view keeps what holds a match.
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { validateInput } from "../src/core/validate.ts";
import { filterView } from "../src/page/filter-store.ts";
import {
    asksForClosed,
    counts,
    cssColor,
    droppedNote,
    facets,
    fieldFacet,
    matching,
    NO_FILTERS,
    parents,
    sanitize,
} from "../src/page/filters.ts";
import { buildView, matchCounts, shownItems } from "../src/page/view.ts";
import { otherWithFields, readJson } from "./helpers.ts";

function valid(doc: unknown): Input {
    const r = validateInput(doc);
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return r.doc;
}

const ogp = valid(readJson("fixtures/ogp/input.json"));
const other = valid(readJson("fixtures/other/input.json"));
const fielded = valid(otherWithFields());
const names = (input: Input) => facets(input).map((f) => f.name);

describe("facets from the metadata", () => {
    it("ogp: type, status, its single- and multi-select fields in their order, and no date fields", () => {
        expect(names(ogp)).toEqual(["Type", "Status", "Component", "Priority", "Workstream"]);
        const priority = facets(ogp).find((f) => f.id === fieldFacet("priority"));
        expect(priority?.options.map((o) => o.name)).toEqual(["High", "Medium", "Low"]);
    });

    it("other: no fields, so type, status, labels and assignees only", () => {
        expect(names(other)).toEqual(["Type", "Status", "Labels", "Assignees"]);
    });

    it("other with fields of its own: its single and multi fields, not its number or text ones", () => {
        expect(names(fielded)).toEqual(["Type", "Status", "Team", "Platforms", "Labels", "Assignees"]);
    });

    it("groups statuses by category, open first, closed ones included", () => {
        const status = facets(ogp).find((f) => f.id === "status");
        expect(status?.options.map((o) => `${o.group}:${o.name}`)).toEqual([
            "Open:Draft",
            "Open:Backlog",
            "Open:Todo",
            "Active:In progress",
            "Active:In review",
            "Closed:Done",
            "Closed:Not planned",
            "Closed:Duplicate",
        ]);
    });

    it("leaves out what the metadata doesn't have: no types, no type filter", () => {
        const bare: Input = { ...other, meta: { statuses: other.meta.statuses } }; // facets read the metadata only
        expect(names(bare)).toEqual(["Status"]);
    });
});

describe("matching", () => {
    const model = analyse(fielded).model;
    const list = facets(fielded);
    const match = (picks: Record<string, string[]>, under: string | null = null) =>
        [...(matching(model, list, { under, picks }) ?? [])].toSorted();

    it("is off with nothing picked", () => {
        expect(matching(model, list, NO_FILTERS)).toBeNull();
    });

    it("ors picks within a facet, ands them across facets", () => {
        expect(match({ [fieldFacet("cf-plat")]: ["p-web", "p-android"] })).toEqual(["PLAT-10", "PLAT-6", "PLAT-7"]);
        expect(match({ [fieldFacet("cf-plat")]: ["p-web", "p-android"], [fieldFacet("cf-team")]: ["t-core"] })).toEqual(
            ["PLAT-10", "PLAT-6"],
        );
        expect(match({ labels: ["backend"], assignees: ["u-ada"] })).toEqual([]);
        expect(match({ type: ["epic"] })).toEqual(["PLAT-2", "PLAT-3"]);
    });

    it("Under keeps the parent and everything under it", () => {
        expect(match({}, "PLAT-4")).toEqual(["PLAT-4", "PLAT-6", "PLAT-7", "PLAT-8", "PLAT-9"]);
        expect(match({ assignees: ["u-grace"] }, "PLAT-4")).toEqual(["PLAT-7"]);
        expect(parents(model).map((p) => `${p.depth}:${p.id}`)).toEqual([
            "0:PLAT-1",
            "1:PLAT-2",
            "2:PLAT-4",
            "3:PLAT-6",
            "1:PLAT-3",
            "0:PLAT-12",
        ]);
    });

    it("a closed status picked shows closed items, as Done does", () => {
        expect(asksForClosed(fielded, { under: null, picks: { status: ["10002"] } })).toBe(true);
        expect(asksForClosed(fielded, { under: null, picks: { status: ["10000"] } })).toBe(false);
        const a = analyse(fielded);
        const v = filterView({ analysis: a, filters: { under: null, picks: { status: ["10002"] } }, showDone: false });
        expect(v.showDone).toBe(true);
        expect([...(v.matches ?? [])].toSorted()).toEqual(["PLAT-5", "PLAT-8"]);
    });

    it("counts each option among the items shown, closed ones for status", () => {
        const status = list.find((f) => f.id === "status");
        if (status === undefined) throw new Error("no status facet");
        expect(counts(model, status, false).get("10002")).toBe(2);
        const labels = list.find((f) => f.id === "labels");
        if (labels === undefined) throw new Error("no labels facet");
        expect(counts(model, labels, false).get("ux")).toBeUndefined(); // PLAT-8 is done
        expect(counts(model, labels, true).get("ux")).toBe(1);
    });
});

describe("the view under a filter", () => {
    const a = analyse(fielded);
    const matches = matching(a.model, facets(fielded), { under: null, picks: { assignees: ["u-grace"] } });
    if (matches === null) throw new Error("no filter");

    it("keeps the matches and what holds them, and hides the rest with their links", () => {
        expect([...shownItems(a.model, false, matches)].toSorted()).toEqual(["PLAT-1", "PLAT-2", "PLAT-4", "PLAT-7"]);
        const v = buildView(a, { expanded: new Set(["PLAT-1", "PLAT-2", "PLAT-4"]), showDone: false, matches });
        expect(v.nodes.map((n) => n.id)).toEqual(["PLAT-1", "PLAT-2", "PLAT-4", "PLAT-7"]);
        expect(v.edges).toEqual([]); // PLAT-6, which PLAT-7 waits on, is hidden
    });

    it("a closed box counts the matches it stands for", () => {
        const v = buildView(a, { expanded: new Set(), showDone: false, matches });
        expect(v.nodes.map((n) => n.id)).toEqual(["PLAT-1"]);
        expect(matchCounts(v, matches).get("PLAT-1")).toBe(1);
    });
});

describe("saved views", () => {
    const model = analyse(fielded).model;
    const list = facets(fielded);

    it("keeps known picks, drops unknown ones and counts them", () => {
        const { filters, dropped } = sanitize(
            {
                under: "PLAT-2",
                picks: {
                    [fieldFacet("cf-team")]: ["t-core", "t-gone"],
                    [fieldFacet("cf-gone")]: ["x", "y"],
                    labels: ["ux"],
                    status: "not a list",
                },
            },
            list,
            model,
        );
        expect(filters).toEqual({ under: "PLAT-2", picks: { [fieldFacet("cf-team")]: ["t-core"], labels: ["ux"] } });
        expect(dropped).toBe(3);
        expect(droppedNote(dropped)).toBe("3 saved filter picks no longer exist in this input and were dropped.");
        expect(droppedNote(0)).toBeNull();
    });

    it("drops an Under that's no longer a parent, and ignores what isn't a view", () => {
        expect(sanitize({ under: "PLAT-13", picks: {} }, list, model)).toEqual({ filters: NO_FILTERS, dropped: 1 });
        expect(sanitize("junk", list, model)).toEqual({ filters: NO_FILTERS, dropped: 0 });
    });

    it("keys fields by id, so a renamed field keeps its picks", () => {
        const renamed = structuredClone(fielded);
        const team = renamed.meta.fields?.[0];
        if (team === undefined) throw new Error("no field");
        team.name = "Squad";
        const saved = { under: null, picks: { [fieldFacet("cf-team")]: ["t-growth"] } };
        const r = sanitize(saved, facets(renamed), analyse(renamed).model);
        expect(r.dropped).toBe(0);
        expect(facets(renamed).find((f) => f.id === fieldFacet("cf-team"))?.name).toBe("Squad");
    });
});

describe("colours", () => {
    it("reads hex codes and GitHub's colour names", () => {
        expect(cssColor("d73a4a")).toBe("#d73a4a");
        expect(cssColor("#D73A4A")).toBe("#D73A4A");
        expect(cssColor("BLUE")).toBe("#0969da");
        expect(cssColor("plaid")).toBeUndefined();
        expect(cssColor(undefined)).toBeUndefined();
    });
});
