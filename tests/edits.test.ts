// The edit layer, headless: folding changes into net ops, taking them back, clearing what was
// exported, the changeset they export as (checked against the generated changeset.schema.json),
// and the verdict that gates export.
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { applyOps } from "../src/core/apply.ts";
import { validateChangeset, validateInput } from "../src/core/validate.ts";
import {
    changeMarks,
    clearEdits,
    describeChange,
    editsInside,
    fold,
    judge,
    linkRefusal,
    mayBringError,
    newErrors,
    opKey,
    toChangeset,
    withdraw,
    type Change,
    type Edit,
} from "../src/page/edits.ts";
import { readJson } from "./helpers.ts";

function load(path: string): Input {
    const r = validateInput(readJson(path));
    if (!r.ok) throw new Error(path);
    return r.doc;
}

// The `other` fixture, with an updatedAt on PLAT-3 so ops can carry one.
const raw = load("fixtures/other/input.json");
const base: Input = {
    ...raw,
    items: raw.items.map((i) => (i.id === "PLAT-3" ? { ...i, updatedAt: "2026-11-29T16:20:00Z" } : i)),
};
const schema = readJson("schema/changeset.schema.json") as Record<string, unknown>;

function run(...changes: Change[]): Edit[] {
    let edits: Edit[] = [];
    for (const c of changes) edits = fold(base, edits, c);
    return edits;
}

function verdict(edits: readonly Edit[]) {
    const applied = applyOps(
        base,
        edits.map((e) => e.op),
    );
    return judge(base, edits, applied, analyse(base), analyse(applied.input));
}

describe("folding changes into net ops", () => {
    it("folds a status, a type and a field value like a title: one op each, and none once set back (#82)", () => {
        const withField: Input = {
            ...base,
            meta: {
                ...base.meta,
                fields: [
                    {
                        id: "pri",
                        name: "Priority",
                        kind: "single",
                        options: [
                            { id: "hi", name: "High" },
                            { id: "lo", name: "Low" },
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
                ],
            },
            items: base.items.map((i) => (i.id === "PLAT-3" ? { ...i, fields: { tags: ["a"] } } : i)),
        };
        let edits: Edit[] = [];
        const go = (c: Change) => (edits = fold(withField, edits, c));
        go({ kind: "setStatus", item: "PLAT-3", status: "10001" });
        go({ kind: "setStatus", item: "PLAT-3", status: "10002" });
        go({ kind: "setType", item: "PLAT-3", type: null });
        go({ kind: "setField", item: "PLAT-3", field: "pri", value: "hi" });
        go({ kind: "setField", item: "PLAT-3", field: "tags", value: ["b", "a"] });
        expect(edits.map((e) => e.op)).toEqual([
            {
                op: "setStatus",
                item: "PLAT-3",
                status: "10002",
                base: { status: "10000" },
                updatedAt: "2026-11-29T16:20:00Z",
            },
            { op: "setType", item: "PLAT-3", type: null, base: { type: "epic" }, updatedAt: "2026-11-29T16:20:00Z" },
            {
                op: "setField",
                item: "PLAT-3",
                field: "pri",
                value: "hi",
                base: { value: null },
                updatedAt: "2026-11-29T16:20:00Z",
            },
            {
                op: "setField",
                item: "PLAT-3",
                field: "tags",
                value: ["b", "a"],
                base: { value: ["a"] },
                updatedAt: "2026-11-29T16:20:00Z",
            },
        ]);
        // Back to the snapshot's values (a list in another order is the same; an empty one is none).
        go({ kind: "setStatus", item: "PLAT-3", status: "10000" });
        go({ kind: "setType", item: "PLAT-3", type: "epic" });
        go({ kind: "setField", item: "PLAT-3", field: "pri", value: [] });
        go({ kind: "setField", item: "PLAT-3", field: "tags", value: ["a"] });
        expect(edits).toEqual([]);
        // The ops export as a changeset@2.1 that validates, and the Changes dialog says them in words.
        go({ kind: "setStatus", item: "PLAT-3", status: "10002" });
        go({ kind: "setField", item: "PLAT-3", field: "tags", value: ["a", "b"] });
        go({ kind: "setType", item: "PLAT-3", type: "story" });
        const doc = toChangeset(withField, edits, "c", "2026-12-20T00:00:00Z");
        expect(doc.schema).toBe("issue-graph/changeset@2.1");
        expect(validateChangeset(JSON.parse(JSON.stringify(doc))).ok).toBe(true);
        expect(Value.Check(schema as never, doc)).toBe(true);
        expect(edits.map((e) => describeChange(e.op, String, withField.meta))).toEqual([
            "status To Do → Done",
            "Tags A → A, B",
            "type Epic → Story",
        ]);
    });

    it("keeps one op per title, with the snapshot's base and updatedAt, and none once set back", () => {
        const twice = run(
            { kind: "setTitle", item: "PLAT-3", title: "Settings" },
            { kind: "setTitle", item: "PLAT-3", title: "Account settings page" },
        );
        expect(twice.map((e) => e.op)).toEqual([
            {
                op: "setTitle",
                item: "PLAT-3",
                title: "Account settings page",
                base: { title: "Account settings" },
                updatedAt: "2026-11-29T16:20:00Z",
            },
        ]);
        expect(twice[0]?.asOf).toBe(base.source.asOf);
        const back = fold(base, twice, { kind: "setTitle", item: "PLAT-3", title: "Account settings" });
        expect(back).toEqual([]);
    });

    it("records a body's base as null where the snapshot has none, and drops an edit back to it", () => {
        const edits = run({ kind: "setBody", item: "PLAT-3", body: "Where people change their details.\n" });
        expect(edits[0]?.op).toMatchObject({ op: "setBody", base: { body: null } });
        expect(fold(base, edits, { kind: "setBody", item: "PLAT-3", body: "" })).toEqual([]);
    });

    it("nets out a link added then removed, and a link removed then added back", () => {
        expect(
            run(
                { kind: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" },
                { kind: "removeBlocker", item: "PLAT-13", blocker: "PLAT-14" },
            ),
        ).toEqual([]);
        expect(
            run(
                { kind: "removeBlocker", item: "PLAT-12", blocker: "PLAT-1" },
                { kind: "addBlocker", item: "PLAT-12", blocker: "PLAT-1" },
            ),
        ).toEqual([]);
        // Adding a link that's there, or removing one that isn't, is no change.
        expect(run({ kind: "addBlocker", item: "PLAT-12", blocker: "PLAT-1" })).toEqual([]);
        expect(run({ kind: "removeBlocker", item: "PLAT-13", blocker: "PLAT-1" })).toEqual([]);
        const removed = run({ kind: "removeBlocker", item: "PLAT-12", blocker: "PLAT-1" });
        expect(removed[0]?.op).toEqual({
            op: "removeBlocker",
            item: "PLAT-12",
            blocker: "PLAT-1",
            base: { blockedBy: ["PLAT-1"] },
            updatedAt: null,
        });
    });

    it("keeps one parent op per item, dropped when moved back", () => {
        const moved = run(
            { kind: "setParent", item: "PLAT-11", parent: null },
            { kind: "setParent", item: "PLAT-11", parent: "PLAT-12" },
        );
        expect(moved.map((e) => e.op)).toEqual([
            { op: "setParent", item: "PLAT-11", parent: "PLAT-12", base: { parent: "PLAT-3" }, updatedAt: null },
        ]);
        expect(fold(base, moved, { kind: "setParent", item: "PLAT-11", parent: "PLAT-3" })).toEqual([]);
    });

    it("makes no new items: a change to an item the snapshot hasn't got changes nothing", () => {
        expect(fold(base, [], { kind: "setTitle", item: "new:1", title: "Card details" })).toEqual([]);
        expect(fold(base, [], { kind: "setBody", item: "new:1", body: "Collect the card.\n" })).toEqual([]);
    });

    it("keeps an op's first base and asOf when it's edited again on a newer snapshot", () => {
        const old = run({ kind: "setTitle", item: "PLAT-3", title: "Settings" });
        const newer: Input = {
            ...base,
            source: { ...base.source, asOf: "2026-12-05T12:00:00Z" },
            items: base.items.map((i) => (i.id === "PLAT-3" ? { ...i, title: "Account page" } : i)),
        };
        const again = fold(newer, old, { kind: "setTitle", item: "PLAT-3", title: "Settings page" });
        expect(again[0]).toMatchObject({ asOf: base.source.asOf, op: { base: { title: "Account settings" } } });
    });
});

describe("taking edits back", () => {
    const edits = run(
        { kind: "setParent", item: "PLAT-11", parent: "PLAT-12" },
        { kind: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" },
        { kind: "setTitle", item: "PLAT-3", title: "Account settings page" },
    );

    it("withdraws one op", () => {
        expect(withdraw(edits, 2).map((e) => e.op.op)).toEqual(["setParent", "addBlocker"]);
        expect(withdraw(edits, 0).map((e) => e.op.op)).toEqual(["addBlocker", "setTitle"]);
    });

    it("clears exported ops, keeping the rest", () => {
        const exported = new Set([opKey(edits[0]!.op), opKey(edits[2]!.op)]);
        expect(clearEdits(edits, (e) => exported.has(opKey(e.op))).map((e) => e.op.op)).toEqual(["addBlocker"]);
        const later = fold(base, edits, { kind: "setBody", item: "PLAT-13", body: "New." });
        expect(clearEdits(later, (e) => exported.has(opKey(e.op))).map((e) => e.op.op)).toEqual([
            "addBlocker",
            "setBody",
        ]);
    });

    it("marks edited items, added and removed links", () => {
        const m = changeMarks(fold(base, edits, { kind: "removeBlocker", item: "PLAT-12", blocker: "PLAT-1" }));
        expect([...m.items]).toEqual(["PLAT-11", "PLAT-13", "PLAT-3", "PLAT-12"]);
        expect([...m.added]).toEqual(["PLAT-14>PLAT-13"]);
        expect(m.removed).toEqual([{ blocker: "PLAT-1", item: "PLAT-12" }]);
    });
});

describe("the changeset", () => {
    const edits = run(
        { kind: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" },
        { kind: "setTitle", item: "PLAT-3", title: "Account settings page" },
        { kind: "setBody", item: "PLAT-3", body: "Where people change their details.\n" },
        { kind: "removeBlocker", item: "PLAT-12", blocker: "PLAT-1" },
        { kind: "setParent", item: "PLAT-11", parent: null },
    );

    it("validates against changeset.schema.json and the validator, with the oldest asOf as its base", () => {
        const doc = toChangeset(base, edits, "2b0c7d1e", "2026-12-02T10:00:00Z");
        expect(Value.Check(schema, doc)).toBe(true);
        const checked = validateChangeset(JSON.parse(JSON.stringify(doc)));
        expect(checked.ok).toBe(true);
        expect(doc.source).toEqual({ kind: "synthetic", name: "PLAT" });
        expect(doc.base.asOf).toBe(base.source.asOf);
        expect(doc.ops).toHaveLength(5);
        const older = [{ ...edits[0]!, asOf: "2026-11-30T00:00:00Z" }, ...edits.slice(1)];
        expect(toChangeset(base, older, "x", "2026-12-02T10:00:00Z").base.asOf).toBe("2026-11-30T00:00:00Z");
    });

    it("applies back to the edited input: the round trip", () => {
        const doc = toChangeset(base, edits, "x", "2026-12-02T10:00:00Z");
        const { input, problems } = applyOps(base, doc.ops);
        expect(problems).toEqual([]);
        const byId = new Map(input.items.map((i) => [i.id, i]));
        expect(byId.get("PLAT-3")).toMatchObject({ title: "Account settings page" });
        expect(byId.get("PLAT-13")?.blockedBy).toEqual(["PLAT-14"]);
        expect(byId.get("PLAT-12")?.blockedBy).toEqual([]);
        expect(byId.get("PLAT-11")?.parent).toBeNull();
    });
});

describe("the verdict that gates export", () => {
    it("passes clean edits", () => {
        expect(verdict(run({ kind: "setTitle", item: "PLAT-3", title: "Settings" }))).toEqual({
            errors: [],
            warnings: [],
        });
    });

    it("blocks a cycle the edits make", () => {
        // PLAT-12 waits on PLAT-1; PLAT-1 waiting on PLAT-13 (under PLAT-12) closes a loop.
        const v = verdict(run({ kind: "addBlocker", item: "PLAT-1", blocker: "PLAT-13" }));
        expect(v.errors.map((e) => e.message).join("\n")).toMatch(/cycle|wait on each other/i);
    });

    it("blocks a link between an item and its ancestor", () => {
        const v = verdict(run({ kind: "addBlocker", item: "PLAT-7", blocker: "PLAT-2" }));
        expect(v.errors.length).toBeGreaterThan(0);
    });

    it("blocks an empty title and a dangling ref", () => {
        expect(verdict(run({ kind: "setTitle", item: "PLAT-3", title: "  " })).errors.map((e) => e.path)).toContain(
            "$.ops[0].title",
        );
        const dangling: Edit[] = [
            {
                op: {
                    op: "setParent",
                    item: "PLAT-13",
                    parent: "PLAT-99",
                    base: { parent: "PLAT-12" },
                    updatedAt: null,
                },
                asOf: base.source.asOf,
            },
        ];
        expect(verdict(dangling).errors.length).toBeGreaterThan(0);
    });

    it("blocks depth past the source's maxDepth", () => {
        const deep: Input = { ...base, source: { ...base.source, limits: { maxDepth: 4 } } };
        // PLAT-14 is at level 2; under PLAT-9 (level 5) it would be at 6.
        const edits = fold(deep, [], { kind: "setParent", item: "PLAT-14", parent: "PLAT-9" });
        const applied = applyOps(
            deep,
            edits.map((e) => e.op),
        );
        const v = judge(deep, edits, applied, analyse(deep), analyse(applied.input));
        expect(v.errors.map((e) => e.message).join("\n")).toMatch(/deep|level/i);
    });

    it("warns, without blocking, on ops made on an older snapshot or over a changed value", () => {
        const edits = run({ kind: "setTitle", item: "PLAT-3", title: "Settings" });
        const newer: Input = {
            ...base,
            source: { ...base.source, asOf: "2026-12-05T12:00:00Z" },
            items: base.items.map((i) => (i.id === "PLAT-3" ? { ...i, title: "Account page" } : i)),
        };
        const applied = applyOps(
            newer,
            edits.map((e) => e.op),
        );
        const v = judge(newer, edits, applied, analyse(newer), analyse(applied.input));
        expect(v.errors).toEqual([]);
        expect(v.warnings.map((w) => w.message).join("\n")).toMatch(/older snapshot/);
        expect(v.warnings.map((w) => w.message).join("\n")).toMatch(/changed since/);
    });
});

describe("drag to link (#376)", () => {
    const model = analyse(base).model;

    it("refuses a self-link and a link already there, and passes a new one", () => {
        expect(linkRefusal(model, "PLAT-13", "PLAT-13")).toMatch(/can't block itself/);
        expect(linkRefusal(model, "PLAT-1", "PLAT-12")).toMatch(/PLAT-1 already blocks PLAT-12/);
        expect(linkRefusal(model, "PLAT-14", "PLAT-13")).toBeNull();
        expect(linkRefusal(model, "PLAT-99", "PLAT-13")).not.toBeNull();
    });

    it("flags, cheaply, every link that could bring in an error, and passes the rest (#2)", () => {
        const a = analyse(base);
        // PLAT-12 waits on PLAT-1, so anything under PLAT-12 blocking PLAT-1, or what's under it, loops.
        expect(mayBringError(a, "PLAT-13", "PLAT-1")).toBe(true);
        expect(mayBringError(a, "PLAT-13", "PLAT-4")).toBe(true);
        expect(mayBringError(a, "PLAT-12", "PLAT-1")).toBe(true);
        // Ancestors and descendants.
        expect(mayBringError(a, "PLAT-2", "PLAT-7")).toBe(true);
        expect(mayBringError(a, "PLAT-7", "PLAT-2")).toBe(true);
        // No loop, either way round the existing link.
        expect(mayBringError(a, "PLAT-14", "PLAT-13")).toBe(false);
        expect(mayBringError(a, "PLAT-1", "PLAT-13")).toBe(false);
        // A link that would take an item past the source's limit on links; not one that stays under it.
        const limit = (maxLinks: number) => analyse({ ...base, source: { ...base.source, limits: { maxLinks } } });
        expect(mayBringError(limit(50), "PLAT-14", "PLAT-13")).toBe(false);
        expect(mayBringError(limit(1), "PLAT-1", "PLAT-13")).toBe(true); // PLAT-1 already blocks PLAT-12
        expect(mayBringError(limit(1), "PLAT-6", "PLAT-3")).toBe(true); // PLAT-3 is already blocked by PLAT-2
    });

    it("never passes a link the verdict refuses, on every pair in the fixture, with a tight limit on links too (#2)", () => {
        for (const input of [base, { ...base, source: { ...base.source, limits: { maxLinks: 1 } } }]) {
            const a = analyse(input);
            const clean = judge(input, [], applyOps(input, []), a, a);
            for (const blocker of a.model.items.keys()) {
                for (const item of a.model.items.keys()) {
                    if (linkRefusal(a.model, blocker, item) !== null || mayBringError(a, blocker, item)) continue;
                    const edits = fold(input, [], { kind: "addBlocker", item, blocker });
                    const applied = applyOps(
                        input,
                        edits.map((e) => e.op),
                    );
                    const after = judge(input, edits, applied, a, analyse(applied.input));
                    expect(newErrors(clean, after), `${blocker} → ${item}`).toEqual([]);
                }
            }
        }
    });

    it("finds the errors a link brings in, not those already there", () => {
        const clean = verdict([]);
        const cycle = verdict(run({ kind: "addBlocker", item: "PLAT-1", blocker: "PLAT-13" }));
        const brought = newErrors(clean, cycle);
        expect(brought.map((e) => e.message).join("\n")).toMatch(/wait on each other/);
        expect(newErrors(cycle, cycle)).toEqual([]);
        expect(newErrors(clean, verdict(run({ kind: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" })))).toEqual([]);
        // An error already there whose op moved (a fold dropped an op before it) isn't new.
        const dangling = { path: "$.ops[1].item", message: '"X" isn\'t an item in the snapshot.' };
        expect(
            newErrors(
                { errors: [dangling], warnings: [] },
                { errors: [{ ...dangling, path: "$.ops[0].item" }], warnings: [] },
            ),
        ).toEqual([]);
        expect(
            newErrors({ errors: [dangling], warnings: [] }, { errors: [dangling, dangling], warnings: [] }),
        ).toHaveLength(1);
    });

    it("counts the pending edits under a parent, at any depth", () => {
        const edits = run(
            { kind: "setTitle", item: "PLAT-10", title: "Deeper" },
            { kind: "addBlocker", item: "PLAT-13", blocker: "PLAT-14" },
        );
        const marks = changeMarks(edits);
        // PLAT-10 is under PLAT-3, under PLAT-1; PLAT-13 is under PLAT-12.
        expect(editsInside(model, marks, "PLAT-1")).toBe(1);
        expect(editsInside(model, marks, "PLAT-3")).toBe(1);
        expect(editsInside(model, marks, "PLAT-12")).toBe(1);
        expect(editsInside(model, marks, "PLAT-10")).toBe(0);
        expect(editsInside(model, changeMarks([]), "PLAT-1")).toBe(0);
    });
});
