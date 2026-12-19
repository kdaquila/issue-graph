import { describe, expect, it } from "vitest";
import { analyse } from "../src/core/analyse.ts";
import { stateLabel, waitingOn } from "../src/core/states.ts";
import { makeInput } from "./build.ts";

describe("states", () => {
    it("reads a leaf's state from its status's category, startable and its blockers", () => {
        const a = analyse(
            makeInput([
                ["1", "done", null],
                ["2", "doing", null, ["3"]],
                ["3", "draft", null],
                ["4", "todo", null, ["3"]],
                ["5", "todo", null, ["1"]],
            ]),
        );
        expect(Object.fromEntries(a.states)).toEqual({
            "1": "done",
            "2": "inProgress", // active beats waiting
            "3": "notReady",
            "4": "waiting",
            "5": "ready", // its blocker is closed
        });
        expect(stateLabel(a.model, a.states, "3")).toBe("Draft");
        expect(stateLabel(a.model, a.states, "4")).toBe("Waiting");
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
        expect(a.states.get("i")).toBe("waiting");
        expect(waitingOn(a.model, "i")).toEqual([{ who: "w", blocker: "b" }]);
    });

    it("derives a parent's state from its open children's", () => {
        const a = analyse(
            makeInput([
                ["ready", "draft", null], // a parent's own status doesn't count
                ["r1", "todo", "ready"],
                ["r2", "draft", "ready"],
                ["notready", "todo", null],
                ["n1", "draft", "notready"],
                ["n2", "done", "notready"], // closed children don't count
                ["active", "todo", null],
                ["a1", "doing", "active"],
                ["a2", "draft", "active"],
                ["waiting", "todo", null],
                ["w1", "todo", "waiting", ["n1"]],
                ["w2", "draft", "waiting"],
                ["empty", "todo", null], // every child closed: read as a leaf
                ["e1", "done", "empty"],
                ["closed", "done", null],
                ["c1", "todo", "closed"],
            ]),
        );
        const parents = ["ready", "notready", "active", "waiting", "empty", "closed"];
        expect(parents.map((p) => a.states.get(p))).toEqual([
            "ready",
            "notReady",
            "inProgress",
            "waiting",
            "ready",
            "done",
        ]);
        expect(stateLabel(a.model, a.states, "notready")).toBe("Draft");
    });

    it("finds five states where a status isn't startable, four where none is", () => {
        const rows: [string, string, string | null][] = [
            ["1", "done", null],
            ["2", "doing", null],
            ["3", "todo", null],
            ["4", "todo", null],
        ];
        const four = analyse(makeInput([...rows, ["5", "todo", null, ["3"]]]));
        expect(new Set(four.states.values()).size).toBe(4);
        const five = analyse(makeInput([...rows, ["5", "todo", null, ["3"]], ["6", "draft", null]]));
        expect(new Set(five.states.values()).size).toBe(5);
    });
});

describe("the analyses", () => {
    it("lists ready and in-flight work items by the sort field's option order, then the file's", () => {
        const field = {
            id: "p",
            name: "Priority",
            kind: "single" as const,
            options: [
                { id: "hi", name: "High" },
                { id: "lo", name: "Low" },
            ],
        };
        const a = analyse(
            makeInput(
                [
                    ["1", "todo", null],
                    ["2", "todo", null, [], { fields: { p: "lo" } }],
                    ["3", "todo", null, [], { fields: { p: "hi" } }],
                    ["4", "doing", null],
                    ["5", "todo", "4"], // a parent with open children isn't a work item
                ],
                { profile: { sortField: "p" }, meta: { statuses: makeInput([]).meta.statuses, fields: [field] } },
            ),
        );
        expect(a.ready).toEqual(["3", "2", "1", "5"]);
        expect(a.inFlight).toEqual([]);
        expect(analyse(makeInput([["1", "todo", null]])).ready).toEqual(["1"]);
    });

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

    it("lists not-ready items holding work up, folding children that hold up just what their parent does", () => {
        const a = analyse(
            makeInput([
                ["d", "draft", null], // a not-ready parent
                ["d1", "draft", "d"],
                ["d2", "draft", "d"],
                ["dd", "draft", "d1"], // folded two levels up
                ["w1", "todo", null, ["d"]],
                ["w2", "todo", null, ["w1"]],
                ["lone", "draft", null],
                ["w3", "todo", null, ["lone"]],
                ["x", "draft", null],
                ["w4", "draft", null, ["x"]], // not-ready work isn't held up
            ]),
        );
        expect(a.stalled).toEqual([
            { item: "d", held: ["w1", "w2"], folded: ["d1", "d2", "dd"] },
            { item: "lone", held: ["w3"], folded: [] },
        ]);
    });

    it("memoises on the input", () => {
        const input = makeInput([["1", "todo", null]]);
        expect(analyse(input)).toBe(analyse(input));
        expect(analyse({ ...input })).not.toBe(analyse(input));
    });
});
