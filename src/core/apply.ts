// applyOps: a snapshot with edits laid over it, for the editing step. Pure: it never changes the
// input it's given, and items it doesn't touch are shared with it. Memoised on the input and the
// ops (.claude/rules/analysis.md; #354, sections 6 and 10).
import type { Op } from "../../schema/changeset.ts";
import type { FieldValue, Input, Item } from "../../schema/input.ts";
import { jsonPath, type Problem } from "./problems.ts";
import { fieldValueProblem } from "./validate.ts";

export interface Applied {
    /** The input with every op that could be applied applied. */
    readonly input: Input;
    /** The ops that couldn't be applied, each skipped, with why: `$.ops[i]` and a sentence. */
    readonly problems: readonly Problem[];
    /**
     * The ops applied over a value that isn't their `base` any more: the item changed since the
     * edit was made (the snapshot is newer than the edits).
     */
    readonly stale: readonly Problem[];
}

const memo = new WeakMap<Input, WeakMap<readonly Op[], Applied>>();

/**
 * The input with the ops applied in order; every op names items the snapshot has. An op that can't
 * be applied (an unknown item, a parent that would make a loop, a status, type, field or field
 * value the input's metadata doesn't hold) is skipped and
 * listed in `problems`; one applied over a changed value is listed in `stale`. Adding a link that's
 * there, or removing one that isn't, changes nothing.
 */
export function applyOps(input: Input, ops: readonly Op[]): Applied {
    let byOps = memo.get(input);
    if (byOps === undefined) {
        byOps = new WeakMap();
        memo.set(input, byOps);
    }
    const known = byOps.get(ops);
    if (known !== undefined) return known;
    const applied = apply(input, ops);
    byOps.set(ops, applied);
    return applied;
}

/** Whether two field values are the same: a list's order doesn't count; null and undefined are none. */
export function sameValue(a: FieldValue | null | undefined, b: FieldValue | null | undefined): boolean {
    const x = a ?? null;
    const y = b ?? null;
    if (Array.isArray(x) && Array.isArray(y)) return same(x, y);
    return x === y;
}

/** Whether two lists hold the same ids, in any order. */
function same(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.toSorted().join("\n") === b.toSorted().join("\n");
}

function apply(input: Input, ops: readonly Op[]): Applied {
    if (ops.length === 0) return { input, problems: [], stale: [] };
    const items = new Map<string, Item>(input.items.map((i) => [i.id, i] as const));
    const snapshot: ReadonlyMap<string, Item> = new Map(items); // a base is the snapshot's value
    const problems: Problem[] = [];
    const stale: Problem[] = [];

    ops.forEach((op, i) => {
        const at = (key?: string) => jsonPath(key === undefined ? ["ops", i] : ["ops", i, key]);
        const skip = (key: string | undefined, message: string) => problems.push({ path: at(key), message });
        const item = items.get(op.item);
        const was = snapshot.get(op.item);
        if (item === undefined) {
            skip("item", `${JSON.stringify(op.item)} isn't an item in the snapshot.`);
            return;
        }
        switch (op.op) {
            case "setTitle":
                if (was !== undefined && was.title !== op.base.title)
                    stale.push({ path: at(), message: changed(op.item, "title") });
                items.set(item.id, { ...item, title: op.title });
                break;
            case "setBody":
                if (was !== undefined && (was.body ?? null) !== op.base.body)
                    stale.push({ path: at(), message: changed(op.item, "body") });
                items.set(item.id, { ...item, body: op.body });
                break;
            case "setParent": {
                if (op.parent !== null) {
                    if (!items.has(op.parent)) {
                        skip("parent", `${JSON.stringify(op.parent)} isn't an item, so it can't be a parent.`);
                        return;
                    }
                    for (let up: string | null = op.parent; up !== null; up = items.get(up)?.parent ?? null) {
                        if (up === op.item) {
                            skip("parent", `${op.parent} is ${op.item} or under it: the parent chain would loop.`);
                            return;
                        }
                    }
                }
                if (was !== undefined && was.parent !== op.base.parent)
                    stale.push({ path: at(), message: changed(op.item, "parent") });
                items.set(item.id, { ...item, parent: op.parent });
                break;
            }
            case "setStatus":
                if (!input.meta.statuses.some((st) => st.id === op.status)) {
                    skip("status", `${JSON.stringify(op.status)} isn't one of the input's statuses.`);
                    return;
                }
                if (was !== undefined && was.status !== op.base.status)
                    stale.push({ path: at(), message: changed(op.item, "status") });
                items.set(item.id, { ...item, status: op.status });
                break;
            case "setType":
                if (op.type !== null && !(input.meta.types ?? []).some((t) => t.id === op.type)) {
                    skip("type", `${JSON.stringify(op.type)} isn't one of the input's types.`);
                    return;
                }
                if (was !== undefined && (was.type ?? null) !== op.base.type)
                    stale.push({ path: at(), message: changed(op.item, "type") });
                items.set(item.id, { ...item, type: op.type });
                break;
            case "setField": {
                const field = (input.meta.fields ?? []).find((f) => f.id === op.field);
                if (field === undefined) {
                    skip("field", `${JSON.stringify(op.field)} isn't one of the input's fields.`);
                    return;
                }
                const wrong =
                    op.value === null
                        ? undefined
                        : fieldValueProblem(field, new Set((field.options ?? []).map((o) => o.id)), op.value);
                if (wrong !== undefined) {
                    skip("value", `The value doesn't fit: ${wrong}`);
                    return;
                }
                if (was !== undefined && !sameValue(was.fields?.[op.field], op.base.value))
                    stale.push({ path: at(), message: changed(op.item, `${field.name} value`) });
                const { [op.field]: _old, ...rest } = item.fields ?? {};
                const fields = op.value === null ? rest : { ...rest, [op.field]: op.value };
                const { fields: _f, ...bare } = item;
                items.set(item.id, Object.keys(fields).length === 0 ? bare : { ...bare, fields });
                break;
            }
            case "addBlocker":
            case "removeBlocker": {
                if (!items.has(op.blocker)) {
                    skip("blocker", `${JSON.stringify(op.blocker)} isn't an item, so it can't block one.`);
                    return;
                }
                if (op.op === "addBlocker" && op.blocker === op.item) {
                    skip("blocker", `${op.item} can't block itself.`);
                    return;
                }
                if (was !== undefined && !same(was.blockedBy, op.base.blockedBy)) {
                    stale.push({ path: at(), message: changed(op.item, "blockers") });
                }
                const has = item.blockedBy.includes(op.blocker);
                if (op.op === "addBlocker" && !has) {
                    items.set(item.id, { ...item, blockedBy: [...item.blockedBy, op.blocker] });
                } else if (op.op === "removeBlocker" && has) {
                    items.set(item.id, { ...item, blockedBy: item.blockedBy.filter((b) => b !== op.blocker) });
                }
                break;
            }
        }
    });
    return { input: { ...input, items: [...items.values()] }, problems, stale };
}

function changed(item: string, what: string): string {
    return `${item}'s ${what} has changed since this edit was made; the edit is applied over it.`;
}
