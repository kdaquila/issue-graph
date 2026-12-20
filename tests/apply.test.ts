import { describe, expect, it } from "vitest";
import type { Op } from "../schema/changeset.ts";
import { analyse } from "../src/core/analyse.ts";
import { applyOps } from "../src/core/apply.ts";
import { makeInput } from "./build.ts";

const base = () =>
    makeInput([
        ["1", "todo", null],
        ["2", "todo", "1", ["3"]],
        ["3", "todo", null],
    ]);

describe("applyOps", () => {
    it("applies each op, without changing the input, sharing the items it doesn't touch", () => {
        const input = base();
        const before = JSON.stringify(input);
        const ops: Op[] = [
            { op: "setParent", item: "3", parent: "1", base: { parent: null }, updatedAt: null },
            { op: "addBlocker", item: "3", blocker: "2", base: { blockedBy: [] }, updatedAt: null },
            { op: "setTitle", item: "3", title: "Three", base: { title: "Item 3" }, updatedAt: null },
            { op: "setBody", item: "3", body: "Body", base: { body: null }, updatedAt: null },
            { op: "removeBlocker", item: "2", blocker: "3", base: { blockedBy: ["3"] }, updatedAt: null },
        ];
        const out = applyOps(input, ops);
        expect(JSON.stringify(input)).toBe(before);
        expect(out.problems).toEqual([]);
        expect(out.stale).toEqual([]);
        expect(out.input.items[0]).toBe(input.items[0]);
        expect(out.input.items.map((i) => [i.id, i.title, i.parent, i.blockedBy, i.status])).toEqual([
            ["1", "Item 1", null, [], "todo"],
            ["2", "Item 2", "1", [], "todo"],
            ["3", "Three", "1", ["2"], "todo"],
        ]);
        expect(out.input.items[2]?.body).toBe("Body");
        expect(analyse(out.input).model.status.get("3")?.name).toBe("Todo");
    });

    it("skips what can't be applied, with why", () => {
        const ops: Op[] = [
            { op: "setTitle", item: "9", title: "x", base: { title: "x" }, updatedAt: null },
            { op: "setParent", item: "1", parent: "2", base: { parent: null }, updatedAt: null },
            { op: "addBlocker", item: "1", blocker: "1", base: { blockedBy: [] }, updatedAt: null },
            { op: "addBlocker", item: "1", blocker: "new:4", base: { blockedBy: [] }, updatedAt: null },
            { op: "setStatus", item: "1", status: "nope", base: { status: "todo" }, updatedAt: null },
            { op: "setType", item: "1", type: "bug", base: { type: null }, updatedAt: null },
            { op: "setField", item: "1", field: "pri", value: "high", base: { value: null }, updatedAt: null },
        ];
        const out = applyOps(base(), ops);
        expect(out.problems.map((p) => p.path)).toEqual([
            "$.ops[0].item",
            "$.ops[1].parent",
            "$.ops[2].blocker",
            "$.ops[3].blocker",
            "$.ops[4].status",
            "$.ops[5].type",
            "$.ops[6].field",
        ]);
        expect(out.problems[1]?.message).toBe("2 is 1 or under it: the parent chain would loop.");
        expect(out.input.items.map((i) => i.id)).toEqual(["1", "2", "3"]);
    });

    it("sets a status, a type and field values, checking them against the input's metadata (#82)", () => {
        const input = makeInput(
            [
                ["1", "todo", null, [], { type: "bug", fields: { pri: "high", tags: ["a"] } }],
                ["2", "todo", null],
            ],
            {},
        );
        input.meta.types = [
            { id: "bug", name: "Bug" },
            { id: "task", name: "Task" },
        ];
        input.meta.fields = [
            {
                id: "pri",
                name: "Priority",
                kind: "single",
                options: [
                    { id: "high", name: "High" },
                    { id: "low", name: "Low" },
                ],
            },
            {
                id: "tags",
                name: "Tags",
                kind: "multi",
                options: [
                    { id: "a", name: "A" },
                    { id: "b", name: "B" },
                ],
            },
            { id: "due", name: "Due", kind: "date" },
            { id: "est", name: "Estimate", kind: "number" },
        ];
        const ops: Op[] = [
            { op: "setStatus", item: "1", status: "done", base: { status: "todo" }, updatedAt: null },
            { op: "setType", item: "1", type: null, base: { type: "bug" }, updatedAt: null },
            { op: "setField", item: "1", field: "pri", value: null, base: { value: "high" }, updatedAt: null },
            { op: "setField", item: "1", field: "tags", value: ["b", "a"], base: { value: ["a"] }, updatedAt: null },
            { op: "setField", item: "2", field: "due", value: "2027-01-02", base: { value: null }, updatedAt: null },
            { op: "setField", item: "2", field: "est", value: 3, base: { value: 2 }, updatedAt: null },
            { op: "setField", item: "2", field: "pri", value: "urgent", base: { value: null }, updatedAt: null },
            { op: "setType", item: "2", type: "task", base: { type: null }, updatedAt: null },
        ];
        const out = applyOps(input, ops);
        expect(out.problems.map((p) => [p.path, p.message])).toEqual([
            ["$.ops[6].value", 'The value doesn\'t fit: field "Priority" has no option "urgent".'],
        ]);
        expect(out.stale.map((p) => p.path)).toEqual(["$.ops[5]"]); // the estimate was none, not 2
        const [one, two] = out.input.items;
        expect(one).toMatchObject({ status: "done", type: null, fields: { tags: ["b", "a"] } });
        expect(one?.fields?.["pri"]).toBeUndefined();
        expect(two).toMatchObject({ type: "task", fields: { due: "2027-01-02", est: 3 } });
        expect(analyse(out.input).model.status.get("1")?.category).toBe("closed");
    });

    it("applies an op over a changed value, and says so", () => {
        const ops: Op[] = [
            { op: "setTitle", item: "1", title: "One", base: { title: "Old" }, updatedAt: null },
            { op: "addBlocker", item: "2", blocker: "1", base: { blockedBy: [] }, updatedAt: null },
            { op: "addBlocker", item: "2", blocker: "3", base: { blockedBy: ["3"] }, updatedAt: null },
        ];
        const out = applyOps(base(), ops);
        expect(out.stale.map((p) => p.path)).toEqual(["$.ops[0]", "$.ops[1]"]);
        expect(out.input.items[0]?.title).toBe("One");
        expect(out.input.items[1]?.blockedBy).toEqual(["3", "1"]); // adding a link that's there changes nothing
    });

    it("memoises on the input and the ops", () => {
        const input = base();
        const ops: Op[] = [{ op: "setTitle", item: "1", title: "a", base: { title: "Item 1" }, updatedAt: null }];
        expect(applyOps(input, ops)).toBe(applyOps(input, ops));
        expect(applyOps(input, [...ops])).not.toBe(applyOps(input, ops));
        expect(applyOps(input, []).input).toBe(input);
        expect(analyse(applyOps(input, ops).input)).toBe(analyse(applyOps(input, ops).input));
    });
});
