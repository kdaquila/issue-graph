import { describe, expect, it } from "vitest";
import { analyse } from "../src/core/analyse.ts";
import { waitingOn } from "../src/core/model.ts";
import { makeInput } from "./build.ts";

describe("statuses", () => {
    it("interprets no status: the analysis has no states and no work lists", () => {
        const a = analyse(
            makeInput([
                ["1", "draft", null],
                ["2", "todo", null, ["1"]],
            ]),
        );
        expect(Object.keys(a).toSorted()).toEqual(["checks", "critical", "cycles", "graph", "model"]);
    });

    it("waits on any ancestor's open blockers", () => {
        const a = analyse(
            makeInput([
                ["b", "todo", null],
                ["w", "todo", null, ["b"]],
                ["e", "todo", "w"],
                ["i", "todo", "e"],
            ]),
        );
        expect(waitingOn(a.model, "i")).toEqual([{ who: "w", blocker: "b" }]);
    });
});

describe("the analyses", () => {
    it("finds the longest chain, a parent with open children counting 0", () => {
        const a = analyse(
            makeInput([
                ["1", "todo", null],
                ["2", "todo", null, ["1"]],
                ["p", "todo", null, ["2"]],
                ["c1", "todo", "p"],
                ["c2", "todo", "p", ["c1"]],
                ["x", "todo", null],
            ]),
        );
        expect(a.critical).toEqual({ path: ["1", "2", "c1", "c2", "p"], length: 4 });
    });

    it("finds cycles, the hierarchy's own edges included, and leaves their links out of the chain", () => {
        const a = analyse(
            makeInput([
                ["1", "todo", null, ["2"]],
                ["2", "todo", null, ["1"]],
                ["p", "todo", null],
                ["c", "todo", "p", ["q"]],
                ["q", "todo", null, ["p"]], // p waits on c, c on q, q on p
                ["closed", "done", null, ["1"]],
            ]),
        );
        expect(a.cycles).toEqual([
            ["1", "2"],
            ["p", "c", "q"],
        ]);
        expect(a.critical.length).toBe(1);
    });

    it("memoises on the input", () => {
        const input = makeInput([["1", "todo", null]]);
        expect(analyse(input)).toBe(analyse(input));
        expect(analyse({ ...input })).not.toBe(analyse(input));
    });
});
