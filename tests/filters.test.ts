// The filters, headless: every facet comes from the input's metadata (on both fixtures and on `other`
// given fields of its own), picks are or-ed within a facet and and-ed across, Under keeps a subtree,
// a saved view is checked against a new input, and the view keeps what holds a match.
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { validateInput } from "../src/core/validate.ts";
import { filterView } from "../src/page/filter-store.ts";
import {
    activeCount,
    asksForClosed,
    counts,
    cssColor,
    droppedNote,
    facets,
    fieldFacet,
    inRange,
    matching,
    NO_FILTERS,
    NO_VALUE,
    parents,
    pickSummary,
    rangeFilters,
    rangeSummary,
    sanitize,
    validEnd,
    type Range,
} from "../src/page/filters.ts";
import { buildView, matchCounts, shownItems } from "../src/page/view.ts";
import { otherWithFields, readJson } from "./helpers.ts";

function valid(doc: unknown): Input {
    const r = validateInput(doc);
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return r.doc;
}

const sample = valid(readJson("fixtures/sample/input.json"));
const other = valid(readJson("fixtures/other/input.json"));
const fielded = valid(otherWithFields());
const names = (input: Input) => facets(input).map((f) => f.name);

const milestone = (input: Input) =>
    facets(input)
        .find((f) => f.id === "milestone")
        ?.options.slice(1);

describe("facets from the metadata", () => {
    it("sample: type, status, its single- and multi-select fields in their order, then milestone, labels, assignees and author; its date and number fields as ranges", () => {
        expect(names(sample)).toEqual([
            "Type",
            "Status",
            "Component",
            "Priority",
            "Workstream",
            "Milestone",
            "Labels",
            "Assignees",
            "Author",
        ]);
        const priority = facets(sample).find((f) => f.id === fieldFacet("priority"));
        expect(priority?.options.map((o) => o.name)).toEqual(["No Priority", "High", "Medium", "Low"]);
        expect(rangeFilters(sample).map((r) => `${r.kind}:${r.name}`)).toEqual([
            "date:Start date",
            "date:Target date",
            "number:Estimate",
        ]);
    });

    it("other: no fields, so type, status, milestone, labels, assignees and author, and no ranges", () => {
        expect(names(other)).toEqual(["Type", "Status", "Milestone", "Labels", "Assignees", "Author"]);
        expect(rangeFilters(other)).toEqual([]);
    });

    it("other with fields of its own: its single and multi fields, its number field as a range, not its text one", () => {
        expect(names(fielded)).toEqual([
            "Type",
            "Status",
            "Team",
            "Platforms",
            "Milestone",
            "Labels",
            "Assignees",
            "Author",
        ]);
        expect(rangeFilters(fielded).map((r) => `${r.kind}:${r.name}`)).toEqual(["number:Story points"]);
    });

    it("offers No … first in every facet but Status, which every item has", () => {
        const first = facets(fielded).map((f) => [f.id, f.options[0]?.id === NO_VALUE ? f.options[0].name : null]);
        expect(first).toEqual([
            ["type", "No Type"],
            ["status", null],
            [fieldFacet("cf-team"), "No Team"],
            [fieldFacet("cf-plat"), "No Platforms"],
            ["milestone", "No Milestone"],
            ["labels", "No Labels"],
            ["assignees", "No Assignees"],
            ["author", "No Author"],
        ]);
        expect(
            facets(fielded)
                .find((f) => f.id === "status")
                ?.options.some((o) => o.id === NO_VALUE),
        ).toBe(false);
    });

    it("milestones: open first, grouped only when some are closed", () => {
        expect(milestone(other)).toEqual([{ id: "m-q1", name: "Q1" }]);
        const more = structuredClone(other);
        more.meta.milestones = [
            { id: "m-0", name: "Q0", closed: true },
            { id: "m-q1", name: "Q1" },
        ];
        expect(milestone(more)?.map((o) => `${o.group}:${o.name}`)).toEqual(["Open:Q1", "Closed:Q0"]);
    });

    it("groups statuses by category, open first, closed ones included", () => {
        const status = facets(sample).find((f) => f.id === "status");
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
        [...(matching(model, list, { under, picks, ranges: {} }) ?? [])].toSorted();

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

    it("No … keeps the items without a value, alone or beside a pick", () => {
        expect(match({ milestone: ["m-q1"] })).toEqual(["PLAT-4"]);
        expect(match({ author: ["u-ada"] })).toEqual(["PLAT-9"]);
        expect(match({ [fieldFacet("cf-team")]: [NO_VALUE] }).length).toBe(10); // 14 items, 4 with a team
        expect(match({ [fieldFacet("cf-team")]: [NO_VALUE, "t-core"] })).not.toContain("PLAT-7");
        expect(match({ [fieldFacet("cf-team")]: [NO_VALUE, "t-core"] }).length).toBe(12);
        expect(match({ labels: [NO_VALUE], assignees: [NO_VALUE] })).not.toContain("PLAT-8");
        const team = list.find((f) => f.id === fieldFacet("cf-team"));
        if (team === undefined) throw new Error("no team facet");
        expect(counts(model, team, true).get(NO_VALUE)).toBe(10);
    });

    it("ranges keep the values inside both ends, either open, and nothing without a value", () => {
        const points = (r: Range) => [
            ...(matching(model, list, { under: null, picks: {}, ranges: { [fieldFacet("cf-points")]: r } }) ?? []),
        ];
        expect(points({ from: "3", to: "3" })).toEqual(["PLAT-6"]);
        expect(points({ from: null, to: "2" })).toEqual([]);
        expect(points({ from: "1", to: null })).toEqual(["PLAT-6"]);
        expect(matching(model, list, { under: null, picks: {}, ranges: { x: { from: null, to: null } } })).toBeNull();

        const sampleModel = analyse(sample).model;
        const target = (r: Range) =>
            [
                ...(matching(sampleModel, facets(sample), {
                    under: null,
                    picks: {},
                    ranges: { [fieldFacet("target-date")]: r },
                }) ?? []),
            ].toSorted();
        const inside = [...sampleModel.items.values()]
            .filter((i) => {
                const d = i.fields?.["target-date"];
                return typeof d === "string" && d >= "2026-12-15" && d <= "2026-12-16";
            })
            .map((i) => i.id)
            .toSorted();
        expect(inside.length).toBeGreaterThan(0);
        expect(target({ from: "2026-12-15", to: "2026-12-16" })).toEqual(inside);
    });

    it("reads a range's ends by kind", () => {
        expect(validEnd("date", "2026-12-19")).toBe(true);
        expect(validEnd("date", "2026-12")).toBe(false);
        expect(validEnd("number", "-2.5")).toBe(true);
        expect(validEnd("number", "")).toBe(false);
        expect(validEnd("number", "x")).toBe(false);
        expect(inRange("number", 10, { from: "9", to: null })).toBe(true); // numbers, not text: "10" < "9"
        expect(inRange("date", undefined, { from: null, to: null })).toBe(false);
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
        expect(asksForClosed(fielded, { under: null, picks: { status: ["10002"] }, ranges: {} })).toBe(true);
        expect(asksForClosed(fielded, { under: null, picks: { status: ["10000"] }, ranges: {} })).toBe(false);
        const a = analyse(fielded);
        const v = filterView({
            analysis: a,
            filters: { under: null, picks: { status: ["10002"] }, ranges: {} },
            showDone: false,
        });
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
    const matches = matching(a.model, facets(fielded), {
        under: null,
        picks: { assignees: ["u-grace"] },
        ranges: {},
    });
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
        expect(filters).toEqual({
            under: "PLAT-2",
            picks: { [fieldFacet("cf-team")]: ["t-core"], labels: ["ux"] },
            ranges: {},
        });
        expect(dropped).toBe(3);
        expect(droppedNote(dropped)).toBe("3 saved filter picks no longer exist in this input and were dropped.");
        expect(droppedNote(0)).toBeNull();
    });

    it("keeps known ranges, drops those of a field that's gone and ends that don't read, and counts them", () => {
        const { filters, dropped } = sanitize(
            {
                under: null,
                picks: {},
                ranges: {
                    [fieldFacet("cf-points")]: { from: "2", to: "soon" },
                    [fieldFacet("cf-gone")]: { from: "1", to: "2" },
                    [fieldFacet("cf-notes")]: { from: "a", to: null },
                    junk: 3,
                },
            },
            list,
            model,
        );
        expect(filters.ranges).toEqual({ [fieldFacet("cf-points")]: { from: "2", to: null } });
        expect(dropped).toBe(4);
        // A view saved before ranges existed has none.
        expect(sanitize({ under: null, picks: { labels: ["ux"] } }, list, model).filters.ranges).toEqual({});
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

describe("the Filters button and its menu's rows (#21)", () => {
    it("count each filter that's set once: Under, a facet with picks, a range with an end", () => {
        expect(activeCount(NO_FILTERS)).toBe(0);
        expect(
            activeCount({
                under: "PLAT-1",
                picks: { status: ["10000", "10001"], labels: [], milestone: [NO_VALUE] },
                ranges: { "field:a": { from: "2", to: null }, "field:b": { from: null, to: null } },
            }),
        ).toBe(4);
    });

    it("say a filter's picks in short", () => {
        expect(pickSummary([])).toBe("Any");
        expect(pickSummary([], "Anywhere")).toBe("Anywhere");
        expect(pickSummary(["To Do"])).toBe("To Do");
        expect(pickSummary(["To Do", "In Progress"])).toBe("To Do, In Progress");
        expect(pickSummary(["a", "b", "c"])).toBe("3 selected");
    });

    it("say a range in short, either end open", () => {
        expect(rangeSummary({ from: null, to: null })).toBe("Any");
        expect(rangeSummary({ from: "2", to: null })).toBe("From 2");
        expect(rangeSummary({ from: null, to: "2026-12-31" })).toBe("To 2026-12-31");
        expect(rangeSummary({ from: "1", to: "5" })).toBe("1 – 5");
    });
});
