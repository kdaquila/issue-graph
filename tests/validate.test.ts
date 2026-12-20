import { describe, expect, it } from "vitest";
import { formatProblem } from "../src/core/problems.ts";
import { readVersion, validateChangeset, validateDocument, validateInput } from "../src/core/validate.ts";

const statuses = [
    { id: "todo", name: "To do", category: "open" },
    { id: "done", name: "Done", category: "closed" },
];
const item = (id: string, extra: object = {}) => ({
    id,
    title: id,
    status: "todo",
    parent: null,
    blockedBy: [],
    ...extra,
});
const input = (over: object = {}) => ({
    schema: "issue-graph/input@2.0",
    source: { asOf: "2026-12-01T12:00:00Z" },
    meta: { statuses },
    items: [item("A")],
    ...over,
});
const changeset = (ops: object[]) => ({
    schema: "issue-graph/changeset@1.0",
    id: "c",
    source: {},
    base: { asOf: "2026-12-01T12:00:00Z" },
    ops,
});

function problems(result: { ok: true } | { ok: false; problems: { path: string; message: string }[] }): string[] {
    return result.ok ? [] : result.problems.map(formatProblem);
}

describe("versions", () => {
    it("accepts any minor version of major 2", () => {
        const read = readVersion(input({ schema: "issue-graph/input@2.7" }));
        expect(read).toEqual({ ok: true, version: { kind: "input", major: 2, minor: 7 } });
    });

    it("refuses another major in one line", () => {
        const result = validateInput(input({ schema: "issue-graph/input@1.0", items: "not even a list" }));
        expect(problems(result)).toHaveLength(1);
    });

    it("refuses a changeset where an input is wanted", () => {
        expect(problems(validateInput(changeset([])))).toEqual([
            "$.schema: This is an issue-graph/changeset document, not an issue-graph/input one.",
        ]);
    });

    it("refuses what isn't an object", () => {
        expect(problems(validateInput([1, 2]))[0]).toMatch(/^\$: Not an Issue Graph document/);
    });

    it("tells the kinds apart", () => {
        expect(validateDocument(input()).kind).toBe("input");
        expect(validateDocument(changeset([])).kind).toBe("changeset");
        expect(validateDocument({}).kind).toBeNull();
    });
});

describe("the input's semantic checks", () => {
    it("passes a minimal input", () => {
        expect(problems(validateInput(input()))).toEqual([]);
    });

    it("finds duplicate ids in the metadata, and duplicate options within a field", () => {
        const result = validateInput(
            input({
                meta: {
                    statuses: [...statuses, { id: "todo", name: "Again", category: "open" }],
                    fields: [
                        {
                            id: "f",
                            name: "F",
                            kind: "single",
                            options: [
                                { id: "o", name: "O" },
                                { id: "o", name: "P" },
                            ],
                        },
                    ],
                },
            }),
        );
        expect(problems(result)).toEqual([
            '$.meta.statuses[2].id: Duplicate status id "todo": $.meta.statuses[0].id has it too.',
            '$.meta.fields[0].options[1].id: Duplicate option (in field "F") id "o": $.meta.fields[0].options[0].id has it too.',
        ]);
    });

    it("refuses options on a field that isn't a select", () => {
        const result = validateInput(
            input({ meta: { statuses, fields: [{ id: "d", name: "Due", kind: "date", options: [] }] } }),
        );
        expect(problems(result)).toEqual([
            '$.meta.fields[0].options: Field "Due" is a date field: only single and multi fields have options.',
        ]);
    });

    it("refuses the retired profile keys and `startable` (#8)", () => {
        const retired = [
            input({ profile: { sortField: "t" } }),
            input({ profile: { maxDepth: 3 } }),
            input({ meta: { statuses: [{ id: "todo", name: "Todo", category: "open", startable: false }] } }),
        ];
        expect(retired.map((doc) => problems(validateInput(doc)).map((p) => p.split(":")[0]))).toEqual([
            ["$.profile.sortField"],
            ["$.profile.maxDepth"],
            ["$.meta.statuses[0].startable"],
        ]);
    });

    it("resolves every kind of reference", () => {
        const result = validateInput(
            input({
                items: [
                    item("A", {
                        type: "t",
                        labels: ["l"],
                        assignees: ["p"],
                        author: "q",
                        milestone: "m",
                        fields: { f: "x" },
                    }),
                ],
            }),
        );
        expect(problems(result).map((p) => p.split(":")[0])).toEqual([
            "$.items[0].type",
            "$.items[0].labels[0]",
            "$.items[0].assignees[0]",
            "$.items[0].author",
            "$.items[0].milestone",
            "$.items[0].fields.f",
        ]);
    });

    it("checks each field kind's values", () => {
        const fields = [
            { id: "s", name: "S", kind: "single", options: [{ id: "a", name: "A" }] },
            { id: "m", name: "M", kind: "multi", options: [{ id: "a", name: "A" }] },
            { id: "d", name: "D", kind: "date" },
            { id: "n", name: "N", kind: "number" },
            { id: "t", name: "T", kind: "text" },
        ];
        const good = validateInput(
            input({
                meta: { statuses, fields },
                items: [item("A", { fields: { s: "a", m: ["a"], d: "2026-12-19", n: 3, t: "x" } })],
            }),
        );
        expect(problems(good)).toEqual([]);
        const bad = validateInput(
            input({
                meta: { statuses, fields },
                items: [item("A", { fields: { s: ["a"], m: ["a", "b"], d: "soon", n: "3", t: 3 } })],
            }),
        );
        expect(problems(bad)).toHaveLength(5);
    });

    it("reports each parent loop once, a self-parent included", () => {
        const result = validateInput(
            input({
                items: [
                    item("A", { parent: "A" }),
                    item("B", { parent: "C" }),
                    item("C", { parent: "B" }),
                    item("D", { parent: "C" }),
                ],
            }),
        );
        expect(problems(result)).toEqual([
            '$.items[0].parent: The parent chain loops: "A" → "A".',
            '$.items[1].parent: The parent chain loops: "B" → "C" → "B".',
        ]);
    });

    it("refuses a blocker listed twice", () => {
        const result = validateInput(input({ items: [item("A"), item("B", { blockedBy: ["A", "A"] })] }));
        expect(problems(result)).toEqual(["$.items[1].blockedBy: Has the same entry twice."]);
    });
});

describe("the changeset's checks", () => {
    const base = { updatedAt: null };
    it("refuses a create made twice, and a title set on a new item", () => {
        const result = validateChangeset(
            changeset([
                { op: "create", ref: "new:1", title: "X", body: "" },
                { op: "create", ref: "new:1", title: "Y", body: "" },
                { op: "setTitle", item: "new:1", title: "Z", base: { title: "X" }, ...base },
            ]),
        );
        expect(problems(result)).toEqual([
            "$.ops[1].ref: new:1 is created twice: $.ops[0].ref creates it too.",
            "$.ops[2].item: new:1 is a new item: its title goes in its create op.",
        ]);
    });

    it("refuses two changes to the same thing, an add and a remove of one link included", () => {
        const result = validateChangeset(
            changeset([
                { op: "setParent", item: "A", parent: "B", base: { parent: null }, ...base },
                { op: "setParent", item: "A", parent: "C", base: { parent: null }, ...base },
                { op: "addBlocker", item: "A", blocker: "B", base: { blockedBy: [] }, ...base },
                { op: "removeBlocker", item: "A", blocker: "B", base: { blockedBy: [] }, ...base },
                { op: "addBlocker", item: "A", blocker: "C", base: { blockedBy: [] }, ...base },
            ]),
        );
        expect(problems(result)).toEqual([
            "$.ops[1]: $.ops[0] changes the same thing: a changeset holds one net change for each.",
            "$.ops[3]: $.ops[2] changes the same thing: a changeset holds one net change for each.",
        ]);
    });

    it("checks a new ref's form", () => {
        const result = validateChangeset(changeset([{ op: "create", ref: "new:0", title: "X", body: "" }]));
        expect(problems(result)).toEqual(["$.ops[0].ref: Should be a new item's ref, such as new:1."]);
    });
});
