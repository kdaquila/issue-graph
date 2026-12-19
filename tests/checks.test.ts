import { describe, expect, it } from "vitest";
import { analyse } from "../src/core/analyse.ts";
import { makeInput } from "./build.ts";

const kinds = (input: ReturnType<typeof makeInput>) =>
    analyse(input).checks.map((c) => [c.level, c.kind, c.items.join(" ")].join(" "));

describe("the checks", () => {
    it("refuses a link between an item and its own ancestor or descendant", () => {
        const found = analyse(
            makeInput([
                ["w", "todo", null],
                ["e", "todo", "w", ["w"]],
                ["i", "todo", "e"],
                ["v", "todo", null, ["j"]],
                ["j", "todo", "v"],
            ]),
        ).checks.filter((c) => c.kind === "ancestorLink");
        expect(found.map((c) => c.message)).toEqual([
            "#e is blocked by #w, its own ancestor: it can never start.",
            "#v is blocked by #j, its own descendant: it can never start.",
        ]);
    });

    it("refuses an item blocked by itself", () => {
        expect(kinds(makeInput([["1", "todo", null, ["1"]]]))).toEqual(["error selfLink 1"]);
        expect(analyse(makeInput([["1", "todo", null, ["1"]]])).checks[0]?.message).toBe(
            "#1 is blocked by itself: it can never start.",
        );
    });

    it("reports a cycle once, as an error", () => {
        expect(
            kinds(
                makeInput([
                    ["1", "todo", null, ["2"]],
                    ["2", "todo", null, ["1"]],
                ]),
            ),
        ).toEqual(["error cycle 1 2"]);
    });

    it("checks depth against the profile on open items, and against the source's limits on all", () => {
        const rows: [string, string, string | null][] = [
            ["1", "todo", null],
            ["2", "todo", "1"],
            ["3", "done", "2"],
            ["4", "todo", "2"],
        ];
        expect(kinds(makeInput(rows, { profile: { maxDepth: 2 } }))).toEqual(["error tooDeep 4"]);
        const limited = makeInput(rows, { source: { asOf: "2026-12-19T00:00:00Z", limits: { maxDepth: 2 } } });
        expect(kinds(limited)).toEqual(["error sourceDepth 3", "error sourceDepth 4"]);
        expect(analyse(makeInput(rows, { profile: { maxDepth: 2 } })).checks[0]?.message).toBe(
            "#4 is at level 3, under #1 › #2: past 2 levels.",
        );
    });

    it("checks the source's limits on children and links, both ways", () => {
        const input = makeInput(
            [
                ["p", "todo", null],
                ["a", "done", "p"],
                ["b", "todo", "p", ["p2", "x"]],
                ["p2", "todo", null],
                ["x", "todo", null],
                ["y", "todo", null, ["x"]],
            ],
            { source: { asOf: "2026-12-19T00:00:00Z", limits: { maxChildren: 1, maxLinks: 1 } } },
        );
        expect(kinds(input).filter((k) => k.startsWith("error"))).toEqual([
            "error tooManyChildren p",
            "error tooManyLinks b",
            "error tooManyLinks x",
        ]);
    });

    it("warns of a link a parent's link already implies, either end", () => {
        const found = analyse(
            makeInput([
                ["b", "todo", null],
                ["p", "todo", null, ["b"]],
                ["c", "todo", "p", ["b"]], // p's link implies it
                ["q", "todo", null],
                ["q1", "todo", "q"],
                ["d", "todo", null, ["q", "q1"]], // q finishes after q1
            ]),
        ).checks.filter((c) => c.kind === "redundantLink");
        expect(found.map((c) => c.message)).toEqual([
            "#c's blocker #b is implied by #p blocked by #b: the link can go.",
            "#d's blocker #q1 is implied by #d blocked by #q: the link can go.",
        ]);
    });

    it("notes a link across parents, and leaves closed items and closed links alone", () => {
        expect(
            kinds(
                makeInput([
                    ["p", "todo", null],
                    ["p1", "todo", "p"],
                    ["q", "todo", null],
                    ["q1", "todo", "q", ["p1"]],
                    ["q2", "done", "q", ["p1"]],
                    ["q3", "todo", "q", ["z"]],
                    ["z", "done", "p"],
                ]),
            ),
        ).toEqual(["note crossingLink q1 p1"]);
    });

    it("puts errors first, then warnings, then notes", () => {
        const levels = analyse(
            makeInput([
                ["p", "todo", null],
                ["p1", "todo", "p"],
                ["q", "todo", null, ["p"]],
                ["q1", "todo", "q", ["p1", "p"]],
                ["r", "todo", null, ["s"]],
                ["s", "todo", null, ["r"]],
            ]),
        ).checks.map((c) => c.level);
        expect(levels).toEqual(levels.toSorted((a, b) => "ewn".indexOf(a[0] ?? "") - "ewn".indexOf(b[0] ?? "")));
        expect(new Set(levels)).toEqual(new Set(["error", "warning", "note"]));
    });
});
