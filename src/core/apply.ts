// applyOps: a snapshot with edits laid over it, for the editing step. Pure: it never changes the
// input it's given, and items it doesn't touch are shared with it. Memoised on the input and the
// ops (.claude/rules/analysis.md; #354, sections 6 and 10).
import type { Op } from "../../schema/changeset.ts";
import { RESERVED_OPS } from "../../schema/changeset.ts";
import type { Input, Item } from "../../schema/input.ts";
import { jsonPath, type Problem } from "./problems.ts";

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
 * The input with the ops applied in order. A new item (`create`) takes its ref as its id, the first
 * open status in `meta.statuses` and no parent or links (its own ops add those). An op that can't
 * be applied (an unknown item, a parent that would make a loop, a reserved op) is skipped and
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
    const newStatus = input.meta.statuses.find((s) => s.category === "open")?.id ?? input.meta.statuses[0]?.id;

    ops.forEach((op, i) => {
        const at = (key?: string) => jsonPath(key === undefined ? ["ops", i] : ["ops", i, key]);
        const skip = (key: string | undefined, message: string) => problems.push({ path: at(key), message });
        if (RESERVED_OPS.includes(op.op)) {
            skip("op", `${op.op} is reserved for a later version, so it isn't applied.`);
            return;
        }
        if (op.op === "create") {
            if (items.has(op.ref)) {
                skip("ref", `${op.ref} is already an item, so it isn't created again.`);
                return;
            }
            if (newStatus === undefined) return;
            items.set(op.ref, {
                id: op.ref,
                key: op.ref,
                title: op.title,
                body: op.body,
                status: newStatus,
                parent: null,
                blockedBy: [],
            });
            return;
        }
        if (op.op === "setStatus" || op.op === "setField") return;
        const item = items.get(op.item);
        const was = snapshot.get(op.item);
        if (item === undefined) {
            skip("item", `${JSON.stringify(op.item)} isn't an item in the snapshot or created before this op.`);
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
