// The filters, headless: every facet comes from the input's metadata (on both fixtures and on `other`
// given fields of its own), picks are or-ed within a facet and and-ed across, Status's default hides
// closed items (#77), a saved view is checked against a new input, and the view keeps what holds a match.
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { validateInput } from "../src/core/validate.ts";
import { filtersKey, filterView, restoreFilters, saveFilters } from "../src/page/filter-store.ts";
import {
    changedCount,
    counts,
    cssColor,
    defaultFilters,
    droppedNote,
    facets,
    fieldFacet,
    inRange,
    matching,
    NO_FILTERS,
    NO_VALUE,
    pickSummary,
    rangeFilters,
    rangeSummary,
    sameFilters,
    sanitize,
    showsClosed,
    validEnd,
    type Range,
} from "../src/page/filters.ts";
import { buildView, shownItems } from "../src/page/view.ts";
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

    it("lists statuses by category, open first, closed ones included, with no headings", () => {
        const status = facets(sample).find((f) => f.id === "status");
        expect(status?.options.map((o) => o.name)).toEqual([
            "Draft",
            "Backlog",
            "Todo",
            "In progress",
            "In review",
            "Done",
            "Not planned",
            "Duplicate",
        ]);
        expect(status?.options.every((o) => o.group === undefined)).toBe(true);
    });

    it("leaves out what the metadata doesn't have: no types, no type filter", () => {
        const bare: Input = { ...other, meta: { statuses: other.meta.statuses } }; // facets read the metadata only
        expect(names(bare)).toEqual(["Status"]);
    });
});

describe("matching", () => {
    const model = analyse(fielded).model;
    const list = facets(fielded);
    const match = (picks: Record<string, string[]>) =>
        [...(matching(model, list, { picks, ranges: {} }) ?? [])].toSorted();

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
            ...(matching(model, list, { picks: {}, ranges: { [fieldFacet("cf-points")]: r } }) ?? []),
        ];
        expect(points({ from: "3", to: "3" })).toEqual(["PLAT-6"]);
        expect(points({ from: null, to: "2" })).toEqual([]);
        expect(points({ from: "1", to: null })).toEqual(["PLAT-6"]);
        expect(matching(model, list, { picks: {}, ranges: { x: { from: null, to: null } } })).toBeNull();

        const sampleModel = analyse(sample).model;
        const target = (r: Range) =>
            [
                ...(matching(sampleModel, facets(sample), {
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

    it("a closed status picked shows closed items, and so does Status set to Any (#77)", () => {
        expect(showsClosed(fielded, { picks: { status: ["10002"] }, ranges: {} })).toBe(true);
        expect(showsClosed(fielded, { picks: { status: ["10000"] }, ranges: {} })).toBe(false);
        expect(showsClosed(fielded, { picks: { status: [] }, ranges: {} })).toBe(true);
        expect(showsClosed(fielded, NO_FILTERS)).toBe(true);
        const a = analyse(fielded);
        const v = filterView({ analysis: a, filters: { picks: { status: ["10002"] }, ranges: {} } });
        expect(v.showDone).toBe(true);
        expect([...(v.matches ?? [])].toSorted()).toEqual(["PLAT-5", "PLAT-8"]);
    });

    it("the default sets Status to the open and active statuses, hiding closed items, and counts as set (#77)", () => {
        const byDefault = defaultFilters(fielded);
        expect(byDefault).toEqual({ picks: { status: ["10000", "10001"] }, ranges: {} });
        // Against nothing it's one set; against itself, nothing to clear (#115).
        expect(changedCount(byDefault)).toBe(1);
        expect(changedCount(byDefault, byDefault)).toBe(0);
        const v = filterView({ analysis: analyse(fielded), filters: byDefault });
        expect(v.showDone).toBe(false);
        expect(v.matches?.has("PLAT-8")).toBe(false); // Done
        expect(v.matches?.has("PLAT-7")).toBe(true);
        // A source with no closed status has nothing to hide.
        const allOpen = structuredClone(fielded);
        allOpen.meta.statuses = allOpen.meta.statuses.filter((st) => st.category !== "closed");
        expect(defaultFilters(allOpen)).toEqual(NO_FILTERS);
    });

    it("tells filters that pick the same apart from those that don't", () => {
        const byDefault = defaultFilters(fielded);
        expect(sameFilters(byDefault, { picks: { status: ["10001", "10000"] }, ranges: {} })).toBe(true);
        expect(sameFilters(byDefault, { picks: { status: ["10000"] }, ranges: {} })).toBe(false);
        expect(sameFilters(NO_FILTERS, { picks: { labels: [] }, ranges: { x: { from: null, to: null } } })).toBe(true);
        expect(sameFilters(NO_FILTERS, { picks: {}, ranges: { x: { from: "1", to: null } } })).toBe(false);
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
});

describe("saved views", () => {
    const model = analyse(fielded).model;
    const list = facets(fielded);

    it("keeps known picks, drops unknown ones and counts them", () => {
        const { filters, dropped } = sanitize(
            {
                // Under (#130; a view from before #77 may hold it too): kept, its item having children.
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
        expect(sanitize({ picks: { labels: ["ux"] } }, list, model).filters.ranges).toEqual({});
    });

    it("drops an Under whose item is gone or has no children, counted (#130), and ignores what isn't a view", () => {
        expect(sanitize({ under: "PLAT-13", picks: {} }, list, model)).toEqual({ filters: NO_FILTERS, dropped: 1 });
        expect(sanitize({ under: "PLAT-999", picks: {} }, list, model)).toEqual({ filters: NO_FILTERS, dropped: 1 });
        expect(sanitize({ under: 7, picks: {} }, list, model)).toEqual({ filters: NO_FILTERS, dropped: 0 });
        expect(sanitize("junk", list, model)).toEqual({ filters: NO_FILTERS, dropped: 0 });
    });

    it("keeps Status set to Any, but leaves out a Status whose picks are all gone (#77)", () => {
        expect(sanitize({ picks: { status: [] } }, list, model).filters.picks).toEqual({ status: [] });
        const gone = sanitize({ picks: { status: ["s-gone"] } }, list, model);
        expect(gone.filters.picks).toEqual({});
        expect(gone.dropped).toBe(1);
        expect(sanitize({ picks: { labels: [] } }, list, model).filters.picks).toEqual({});
    });

    it("keys fields by id, so a renamed field keeps its picks", () => {
        const renamed = structuredClone(fielded);
        const team = renamed.meta.fields?.[0];
        if (team === undefined) throw new Error("no field");
        team.name = "Squad";
        const saved = { picks: { [fieldFacet("cf-team")]: ["t-growth"] } };
        const r = sanitize(saved, facets(renamed), analyse(renamed).model);
        expect(r.dropped).toBe(0);
        expect(facets(renamed).find((f) => f.id === fieldFacet("cf-team"))?.name).toBe("Squad");
    });
});

describe("saving the default (#77)", () => {
    it("leaves Status out while it's the default, so a status added later is picked if open", () => {
        const store = new Map<string, string>();
        const storage = {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => void store.set(k, v),
            removeItem: (k: string) => void store.delete(k),
        } as unknown as Storage;
        const byDefault = defaultFilters(fielded);
        saveFilters(storage, fielded, { picks: { status: ["10001", "10000"], labels: ["ux"] }, ranges: {} }, byDefault);
        expect(JSON.parse(store.get(filtersKey(fielded))!).picks).toEqual({ labels: ["ux"] });
        // Any (every status) is saved as such.
        saveFilters(storage, fielded, { picks: { status: [] }, ranges: {} }, byDefault);
        expect(JSON.parse(store.get(filtersKey(fielded))!).picks).toEqual({ status: [] });

        saveFilters(storage, fielded, byDefault, byDefault);
        const next = structuredClone(fielded);
        next.meta.statuses.push({ id: "s-blocked", name: "Blocked", category: "active" });
        const r = restoreFilters(storage, analyse(next).model);
        expect(r.filters.picks["status"]).toEqual(["10000", "10001", "s-blocked"]);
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
    it("count each filter that's set once: a facet with picks, a range with an end", () => {
        expect(changedCount(NO_FILTERS)).toBe(0);
        expect(
            changedCount({
                picks: { status: ["10000", "10001"], labels: [], milestone: [NO_VALUE] },
                ranges: { "field:a": { from: "2", to: null }, "field:b": { from: null, to: null } },
            }),
        ).toBe(3);
    });

    it("say a filter's picks in short", () => {
        expect(pickSummary([])).toBe("Any");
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
