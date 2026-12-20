import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli/main.ts";
import { validateChangeset, validateInput } from "../src/core/validate.ts";
import { generate } from "../fixtures/sample/generate.ts";
import { here, readJson } from "./helpers.ts";

describe("the fixtures", () => {
    it.each(["fixtures/sample/input.json", "fixtures/other/input.json"])("%s validates", (file) => {
        const result = validateInput(readJson(file));
        expect(result.ok ? [] : result.problems).toEqual([]);
    });

    it("the example changeset validates", () => {
        const result = validateChangeset(readJson("fixtures/changesets/example.json"));
        expect(result.ok ? [] : result.problems).toEqual([]);
    });

    it("sample is what its generator writes", () => {
        expect(readJson("fixtures/sample/input.json")).toEqual(generate());
    });

    it("sample has every status, four levels (open ones too), links across parents, closed items and all the metadata", () => {
        const result = validateInput(readJson("fixtures/sample/input.json"));
        if (!result.ok) throw new Error("sample doesn't validate");
        const doc = result.doc;
        const used = new Set(doc.items.map((i) => i.status));
        expect(doc.meta.statuses.filter((s) => !used.has(s.id))).toEqual([]);
        const parent = new Map(doc.items.map((i) => [i.id, i.parent]));
        const depth = (id: string | null): number => (id === null ? 0 : 1 + depth(parent.get(id) ?? null));
        expect(Math.max(...doc.items.map((i) => depth(i.id)))).toBe(4);
        const closed = new Set(doc.meta.statuses.filter((s) => s.category === "closed").map((s) => s.id));
        expect(doc.items.some((i) => depth(i.id) === 4 && !closed.has(i.status))).toBe(true);
        expect(doc.items.some((i) => i.blockedBy.some((b) => parent.get(b) !== i.parent))).toBe(true);
        expect(doc.meta.fields?.map((f) => f.kind).toSorted()).toEqual([
            "date",
            "date",
            "multi",
            "number",
            "single",
            "single",
        ]);
        expect([doc.meta.labels?.length, doc.meta.people?.length, doc.meta.milestones?.length]).toEqual([5, 4, 3]);
        expect(doc.items.length).toBeGreaterThan(300);
    });

    it("other has no profile, no fields, and five levels", () => {
        const result = validateInput(readJson("fixtures/other/input.json"));
        if (!result.ok) throw new Error("other doesn't validate");
        const doc = result.doc;
        expect(doc.profile).toBeUndefined();
        expect(doc.meta.fields).toBeUndefined();
        const parent = new Map(doc.items.map((i) => [i.id, i.parent]));
        const depth = (id: string | null): number => (id === null ? 0 : 1 + depth(parent.get(id) ?? null));
        expect(Math.max(...doc.items.map((i) => depth(i.id)))).toBe(5);
    });
});

describe("the broken fixtures", () => {
    const expected = readJson("fixtures/broken/expected.json") as Record<string, string[]>;
    const files = readdirSync(here("fixtures/broken")).filter((f) => f.endsWith(".json") && f !== "expected.json");

    it("each one has its expected problems listed, and each listed one exists", () => {
        const listed = Object.keys(expected).filter((k) => k !== "//");
        expect(listed.toSorted()).toEqual(files.toSorted());
    });

    it.each(files)("%s is refused with its expected problems", (file) => {
        const { out, code } = run(["validate", here(`fixtures/broken/${file}`)]);
        expect(code).toBe(1);
        const lines = out.split("\n").slice(1);
        const wanted = expected[file] ?? [];
        expect(lines).toHaveLength(wanted.length);
        lines.forEach((line, k) => expect(line.startsWith(wanted[k] ?? "\0")).toBe(true));
    });
});
