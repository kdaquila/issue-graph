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
            { op: "create", ref: "new:1", title: "New", body: "" },
            { op: "setParent", item: "new:1", parent: "1", base: { parent: null }, updatedAt: null },
            { op: "addBlocker", item: "new:1", blocker: "2", base: { blockedBy: [] }, updatedAt: null },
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
            ["3", "Three", null, [], "todo"],
            ["new:1", "New", "1", ["2"], "draft"], // the first open status
        ]);
        expect(out.input.items[2]?.body).toBe("Body");
        expect(analyse(out.input).model.status.get("new:1")?.name).toBe("Draft");
    });

    it("skips what can't be applied, with why", () => {
        const ops: Op[] = [
            { op: "setTitle", item: "9", title: "x", base: { title: "x" }, updatedAt: null },
            { op: "setParent", item: "1", parent: "2", base: { parent: null }, updatedAt: null },
            { op: "addBlocker", item: "1", blocker: "1", base: { blockedBy: [] }, updatedAt: null },
            { op: "addBlocker", item: "1", blocker: "new:4", base: { blockedBy: [] }, updatedAt: null },
            { op: "create", ref: "new:1", title: "a", body: "" },
            { op: "create", ref: "new:1", title: "b", body: "" },
            { op: "setStatus", item: "1", status: "done", base: { status: "todo" }, updatedAt: null },
        ];
        const out = applyOps(base(), ops);
        expect(out.problems.map((p) => p.path)).toEqual([
            "$.ops[0].item",
            "$.ops[1].parent",
            "$.ops[2].blocker",
            "$.ops[3].blocker",
            "$.ops[5].ref",
            "$.ops[6].op",
        ]);
        expect(out.problems[1]?.message).toBe("2 is 1 or under it: the parent chain would loop.");
        expect(out.input.items.map((i) => i.id)).toEqual(["1", "2", "3", "new:1"]);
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
        const ops: Op[] = [{ op: "create", ref: "new:1", title: "a", body: "" }];
        expect(applyOps(input, ops)).toBe(applyOps(input, ops));
        expect(applyOps(input, [...ops])).not.toBe(applyOps(input, ops));
        expect(applyOps(input, []).input).toBe(input);
        expect(analyse(applyOps(input, ops).input)).toBe(analyse(applyOps(input, ops).input));
    });
});
