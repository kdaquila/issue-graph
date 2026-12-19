import { describe, expect, it } from "vitest";
import { run } from "../src/cli/main.ts";
import { here } from "./helpers.ts";

describe("issue-graph validate", () => {
    it("summarises a valid input", () => {
        const { out, code } = run(["validate", here("fixtures/other/input.json")]);
        expect(code).toBe(0);
        expect(out).toMatch(/valid input@1\.0 from PLAT, as of 2026-12-01T12:00:00Z: 13 items, 4 statuses\.$/);
    });

    it("summarises a valid changeset", () => {
        const { out, code } = run(["validate", here("fixtures/changesets/example.json")]);
        expect(code).toBe(0);
        expect(out).toMatch(/valid changeset@1\.0, against 2026-12-01T12:00:00Z: 7 ops\.$/);
    });

    it("says when a file can't be read", () => {
        const { out, code } = run(["validate", here("fixtures/nowhere.json")]);
        expect(code).toBe(1);
        expect(out).toMatch(/can't be read/);
    });

    it("prints its usage for anything else", () => {
        expect(run([]).code).toBe(2);
        expect(run(["validate"]).code).toBe(2);
        expect(run(["frobnicate", "x"]).out).toBe("Usage: issue-graph validate <file>");
    });
});
