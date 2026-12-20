import { describe, expect, it } from "vitest";
import { run } from "../src/cli/main.ts";
import { here } from "./helpers.ts";

describe("issue-graph validate", () => {
    it("summarises a valid input", () => {
        const { out, code } = run(["validate", here("fixtures/other/input.json")]);
        expect(code).toBe(0);
        expect(out).toMatch(/valid input@2\.0 from PLAT, as of 2026-12-01T12:00:00Z: 14 items, 4 statuses\.$/);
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
        expect(run(["frobnicate", "x"]).out).toMatch(/^Usage: issue-graph validate <file>\n.*report.*\n.*check/);
    });
});

describe("issue-graph report", () => {
    it.each(["fixtures/sample/input.json", "fixtures/other/input.json"])("reports on %s", (file) => {
        const { out, code } = run(["report", here(file)]);
        expect(code).toBe(0);
        const headings = out.split("\n").filter((l) => /^\S/.test(l));
        expect(headings).toEqual(["Critical path:", "Cycles:", "Checks:"]);
    });

    it("prints `#n [Status] title` lines, the status as stored, with where each sits", () => {
        const { out } = run(["report", "--only=critical", here("fixtures/sample/input.json")]);
        expect(out).toMatch(/^Critical path:\n {2}6 items:\n/);
        expect(out).toContain("    #45 [In progress] Rank by how few items are missing (under #38 › #43)");
        expect(out).toContain("    #38 [In progress] Search: find a recipe by what's in the cupboard");
    });

    it.each(["states", "ready", "stalled"])("refuses the retired %s section", (section) => {
        expect(run(["report", "--only", section, here("fixtures/sample/input.json")]).code).toBe(2);
    });

    it("refuses an unknown section or an invalid input", () => {
        expect(run(["report", "--only", "lanes", here("fixtures/sample/input.json")]).code).toBe(2);
        expect(run(["report"]).code).toBe(2);
        const refused = run(["report", here("fixtures/broken/dangling-parent.json")]);
        expect(refused.code).toBe(1);
        expect(refused.out).toMatch(/refused, 1 problem:\n\$\.items/);
        expect(run(["report", here("fixtures/changesets/example.json")]).code).toBe(1);
    });
});

describe("issue-graph check", () => {
    it("passes a clean input, counting what it found", () => {
        const sample = run(["check", here("fixtures/sample/input.json")]);
        expect(sample.code).toBe(0);
        const [count, ...lines] = sample.out.split("\n");
        expect(count).toBe(`${here("fixtures/sample/input.json")}: 0 errors, 0 warnings, 34 notes.`);
        expect(lines.length).toBe(34);
        expect(
            lines.every((l) =>
                /^note: #\d+ \(under #\d+\) blocks #\d+ \(under (#\d+|the top)\): a link across parents\.$/.test(l),
            ),
        ).toBe(true);
        const other = run(["check", here("fixtures/other/input.json")]);
        expect(other.code).toBe(0);
        expect(other.out.split("\n").slice(1)).toEqual([
            "warning: PLAT-10's blocker PLAT-7 is implied by PLAT-3 blocked by PLAT-2: the link can go.",
            "note: PLAT-7 (under PLAT-4) blocks PLAT-10 (under PLAT-3): a link across parents.",
        ]);
    });

    it("fails on an error", () => {
        const { out, code } = run(["check", here("fixtures/checks/cycle.json")]);
        expect(code).toBe(1);
        expect(out).toMatch(
            /: 1 error, 0 warnings, 0 notes\.\nerror: These wait on each other, so none can finish: A, B\.$/,
        );
    });
});
