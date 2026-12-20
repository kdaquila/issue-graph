// The edit layer: what the user changes, kept as the net ops of a changeset over the snapshot, and
// the changeset they export as. Pure: no DOM, no React (.claude/rules/page.md; #354, section 10).
// Each change folds into the list: setting a title twice is one op, setting it back is none, adding
// a link then removing it is nothing, and taking back a create takes every op that names it too.
import { CHANGESET_MAJOR, CHANGESET_MINOR, type Changeset, type Op } from "../../schema/changeset.ts";
import type { Input, Item } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import type { Check } from "../core/checks.ts";
import { isAncestor, label, type Model } from "../core/model.ts";
import { jsonPath, type Problem } from "../core/problems.ts";
import { validateChangeset } from "../core/validate.ts";
import type { Applied } from "../core/apply.ts";

/** One pending op, and the `asOf` of the snapshot it was made on. */
export interface Edit {
    readonly op: Op;
    readonly asOf: string;
}

/** A change the user makes, before it's folded into the ops. */
export type Change =
    | { readonly kind: "create"; readonly title: string; readonly body: string }
    | { readonly kind: "setTitle"; readonly item: string; readonly title: string }
    | { readonly kind: "setBody"; readonly item: string; readonly body: string }
    | { readonly kind: "setParent"; readonly item: string; readonly parent: string | null }
    | { readonly kind: "addBlocker"; readonly item: string; readonly blocker: string }
    | { readonly kind: "removeBlocker"; readonly item: string; readonly blocker: string };

const NEW_REF = /^new:([1-9][0-9]*)$/;

/** Whether an id is a new item's `new:n` ref. */
export function isNew(id: string): boolean {
    return NEW_REF.test(id);
}

const byId = new WeakMap<Input, ReadonlyMap<string, Item>>();

/** The snapshot's items by id, memoised. */
function snapshotItems(input: Input): ReadonlyMap<string, Item> {
    let map = byId.get(input);
    if (map === undefined) {
        map = new Map(input.items.map((i) => [i.id, i] as const));
        byId.set(input, map);
    }
    return map;
}

/** The next free `new:n`, one past the highest created so far. */
export function nextRef(edits: readonly Edit[]): string {
    let n = 0;
    for (const { op } of edits) {
        const m = op.op === "create" ? NEW_REF.exec(op.ref) : null;
        if (m !== null) n = Math.max(n, Number(m[1]));
    }
    return `new:${n + 1}`;
}

/** Whether an op names the item (as its item, its new parent or its blocker), or creates it. */
export function names(op: Op, id: string): boolean {
    switch (op.op) {
        case "create":
            return op.ref === id;
        case "setParent":
            return op.item === id || op.parent === id;
        case "addBlocker":
        case "removeBlocker":
            return op.item === id || op.blocker === id;
        default:
            return op.item === id;
    }
}

/**
 * The edits with one change folded in, and the ref a create made. `asOf` is the snapshot's: a new
 * op records it; a replaced op keeps the base, `updatedAt` and `asOf` it was first made against.
 */
export function fold(
    base: Input,
    edits: readonly Edit[],
    change: Change,
    asOf: string = base.source.asOf,
): { edits: Edit[]; ref?: string } {
    const was = snapshotItems(base);
    const list = [...edits];
    const find = (test: (op: Op) => boolean) => list.findIndex((e) => test(e.op));
    /** Puts the op in place of the one at `at` (keeping where it sits), or adds it at the end. */
    const put = (at: number, op: Op) => {
        if (at < 0) list.push({ op, asOf });
        else list[at] = { op, asOf: list[at]?.asOf ?? asOf };
    };
    const drop = (at: number) => {
        if (at >= 0) list.splice(at, 1);
    };
    const updatedAt = (id: string) => was.get(id)?.updatedAt ?? null;

    switch (change.kind) {
        case "create": {
            const ref = nextRef(list);
            list.push({ op: { op: "create", ref, title: change.title, body: change.body }, asOf });
            return { edits: list, ref };
        }
        case "setTitle":
        case "setBody": {
            const created = find((op) => op.op === "create" && op.ref === change.item);
            const createOp = list[created]?.op;
            if (createOp?.op === "create") {
                const next =
                    change.kind === "setTitle"
                        ? { ...createOp, title: change.title }
                        : { ...createOp, body: change.body };
                put(created, next);
                return { edits: list };
            }
            const item = was.get(change.item);
            if (item === undefined) return { edits: list };
            const at = find((op) => op.op === change.kind && op.item === change.item);
            const old = list[at]?.op;
            if (change.kind === "setTitle") {
                if (change.title === item.title) drop(at);
                else {
                    const baseTitle = old?.op === "setTitle" ? old.base.title : item.title;
                    const stamp = old?.op === "setTitle" ? old.updatedAt : updatedAt(item.id);
                    put(at, {
                        op: "setTitle",
                        item: item.id,
                        title: change.title,
                        base: { title: baseTitle },
                        updatedAt: stamp,
                    });
                }
            } else {
                if (change.body === (item.body ?? "")) drop(at);
                else {
                    const baseBody = old?.op === "setBody" ? old.base.body : (item.body ?? null);
                    const stamp = old?.op === "setBody" ? old.updatedAt : updatedAt(item.id);
                    put(at, {
                        op: "setBody",
                        item: item.id,
                        body: change.body,
                        base: { body: baseBody },
                        updatedAt: stamp,
                    });
                }
            }
            return { edits: list };
        }
        case "setParent": {
            const at = find((op) => op.op === "setParent" && op.item === change.item);
            const old = list[at]?.op;
            const now = was.get(change.item)?.parent ?? null;
            if (change.parent === now) drop(at);
            else {
                put(at, {
                    op: "setParent",
                    item: change.item,
                    parent: change.parent,
                    base: old?.op === "setParent" ? old.base : { parent: now },
                    updatedAt: old?.op === "setParent" ? old.updatedAt : updatedAt(change.item),
                });
            }
            return { edits: list };
        }
        case "addBlocker":
        case "removeBlocker": {
            const { item, blocker } = change;
            const other = change.kind === "addBlocker" ? "removeBlocker" : "addBlocker";
            const undo = find((op) => op.op === other && op.item === item && op.blocker === blocker);
            if (undo >= 0) {
                drop(undo); // adding back a removed link, or removing an added one: no change
                return { edits: list };
            }
            const there = was.get(item)?.blockedBy.includes(blocker) ?? false;
            if (change.kind === "addBlocker" ? there : !there) return { edits: list };
            if (find((op) => op.op === change.kind && op.item === item && op.blocker === blocker) >= 0) {
                return { edits: list };
            }
            const blockedBy = [...(was.get(item)?.blockedBy ?? [])];
            if (change.kind === "addBlocker") {
                list.push({
                    op: { op: "addBlocker", item, blocker, base: { blockedBy }, updatedAt: updatedAt(item) },
                    asOf,
                });
            } else {
                list.push({
                    op: { op: "removeBlocker", item, blocker, base: { blockedBy }, updatedAt: updatedAt(item) },
                    asOf,
                });
            }
            return { edits: list };
        }
    }
}

/** The edits without the one at `index`; taking back a create takes every op naming its ref too. */
export function withdraw(edits: readonly Edit[], index: number): Edit[] {
    const gone = edits[index];
    if (gone === undefined) return [...edits];
    if (gone.op.op !== "create") return edits.filter((_, i) => i !== index);
    const ref = gone.op.ref;
    return edits.filter((e) => !names(e.op, ref));
}

/** The edits without those in `cleared`, and without any op left naming a `new:n` that's no longer created. */
export function clearEdits(edits: readonly Edit[], cleared: (e: Edit) => boolean): Edit[] {
    const kept = edits.filter((e) => !cleared(e));
    const created = new Set(kept.flatMap((e) => (e.op.op === "create" ? [e.op.ref] : [])));
    const orphan = (op: Op) =>
        [op.op === "create" ? null : op.item, op.op === "setParent" ? op.parent : null]
            .concat(op.op === "addBlocker" || op.op === "removeBlocker" ? [op.blocker] : [])
            .some((id) => id !== null && isNew(id) && !created.has(id));
    return kept.filter((e) => !orphan(e.op));
}

/** An op's identity for "was this exported": its JSON, which says everything it does. */
export function opKey(op: Op): string {
    return JSON.stringify(op);
}

/** The changeset the edits export as. `base.asOf` is the oldest snapshot any op was made on. */
export function toChangeset(base: Input, edits: readonly Edit[], id: string, createdAt: string): Changeset {
    const { kind, name, url } = base.source;
    const asOf = edits.map((e) => e.asOf).reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a), base.source.asOf);
    return {
        schema: `issue-graph/changeset@${CHANGESET_MAJOR}.${CHANGESET_MINOR}`,
        id,
        createdAt,
        source: {
            ...(kind === undefined ? {} : { kind }),
            ...(name === undefined ? {} : { name }),
            ...(url === undefined ? {} : { url }),
        },
        base: { asOf },
        ops: edits.map((e) => e.op),
    };
}

/** What's wrong with the edits: errors block export, warnings don't. */
export interface Verdict {
    readonly errors: readonly Problem[];
    readonly warnings: readonly Problem[];
}

/** A check's identity across two analyses: its kind and its items. */
function checkKey(c: Check): string {
    return `${c.kind} ${c.items.join(",")}`;
}

/**
 * The edits judged before export. Errors: an op that can't apply (an unknown or dangling ref, a
 * parent that would loop, a self-link), an empty title, any error check the edits bring in that the
 * snapshot didn't have (a cycle, an ancestor or descendant link, depth past `maxDepth`, the source's
 * limits), and anything the changeset's own validator refuses. Warnings: ops over a value that has
 * changed, ops made on an older snapshot, and warning checks the edits bring in. Errors the snapshot
 * already had are the snapshot's, not the edits', and don't block.
 */
export function judge(
    base: Input,
    edits: readonly Edit[],
    applied: Applied,
    before: Analysis,
    after: Analysis,
): Verdict {
    const errors: Problem[] = [...applied.problems];
    const warnings: Problem[] = [...applied.stale];
    edits.forEach(({ op, asOf }, i) => {
        if ((op.op === "create" || op.op === "setTitle") && op.title.trim() === "") {
            errors.push({ path: jsonPath(["ops", i, "title"]), message: `${opItem(op)}'s title is empty.` });
        }
        if (asOf !== base.source.asOf && Date.parse(asOf) < Date.parse(base.source.asOf)) {
            warnings.push({
                path: jsonPath(["ops", i]),
                message: `Made on an older snapshot (${asOf}): check ${opItem(op)} still wants it.`,
            });
        }
    });
    const had = new Set(before.checks.map(checkKey));
    for (const c of after.checks) {
        if (had.has(checkKey(c)) || c.level === "note") continue;
        const where = c.items.map((id) => label(after.model, id)).join(", ");
        (c.level === "error" ? errors : warnings).push({ path: where, message: c.message });
    }
    if (errors.length === 0 && edits.length > 0) {
        const doc = toChangeset(base, edits, "check", base.source.asOf);
        const result = validateChangeset(doc);
        if (!result.ok) errors.push(...result.problems);
    }
    return { errors, warnings };
}

function opItem(op: Op): string {
    return op.op === "create" ? op.ref : op.item;
}

/** An op in words, for the Changes list. */
export function describeOp(op: Op, name: (id: string) => string): string {
    switch (op.op) {
        case "create":
            return `New item ${op.ref}: “${op.title}”`;
        case "setTitle":
            return `${name(op.item)}: title “${op.base.title}” → “${op.title}”`;
        case "setBody":
            return `${name(op.item)}: body edited`;
        case "setParent":
            return `${name(op.item)}: parent ${op.base.parent === null ? "none (top level)" : name(op.base.parent)} → ${
                op.parent === null ? "none (top level)" : name(op.parent)
            }`;
        case "addBlocker":
            return `${name(op.item)}: now blocked by ${name(op.blocker)}`;
        case "removeBlocker":
            return `${name(op.item)}: no longer blocked by ${name(op.blocker)}`;
        default:
            return `${op.op} ${op.item}`;
    }
}

/** What the edits change, for the graph: each touched item's mark, and the links added and removed. */
export interface Marks {
    /** "new" for a created item, "edited" for one whose title, body, parent or blockers changed. */
    readonly items: ReadonlyMap<string, "new" | "edited">;
    /** Added links, as `blocker>item`. */
    readonly added: ReadonlySet<string>;
    /** Removed links. */
    readonly removed: readonly { readonly blocker: string; readonly item: string }[];
}

export const NO_MARKS: Marks = { items: new Map(), added: new Set(), removed: [] };

export function changeMarks(edits: readonly Edit[]): Marks {
    if (edits.length === 0) return NO_MARKS;
    const items = new Map<string, "new" | "edited">();
    const added = new Set<string>();
    const removed: { blocker: string; item: string }[] = [];
    for (const { op } of edits) {
        if (op.op === "create") {
            items.set(op.ref, "new");
            continue;
        }
        if (!items.has(op.item)) items.set(op.item, "edited");
        if (op.op === "addBlocker") added.add(`${op.blocker}>${op.item}`);
        if (op.op === "removeBlocker") removed.push({ blocker: op.blocker, item: op.item });
    }
    return { items, added, removed };
}

/**
 * Why a link from `blocker` to `item` can't be added, judged on the input on screen (`model`), or
 * null if it can: a self-link, or one already there. Cheap, so a drag checks it while it's held
 * (#376); what the link would bring in (a cycle) is judged when it's dropped (the slice's `link`, with `newErrors`).
 */
export function linkRefusal(model: Model, blocker: string, item: string): string | null {
    if (blocker === item) return `${label(model, item)} can't block itself.`;
    if (!model.items.has(blocker) || !model.items.has(item)) return "Link two items on the graph.";
    if (model.items.get(item)?.blockedBy.includes(blocker) === true) {
        return `${label(model, blocker)} already blocks ${label(model, item)}.`;
    }
    return null;
}

/**
 * Whether a link from `blocker` to `item` could bring in an error, judged cheaply on the analysis on
 * screen: either is the other's ancestor; `blocker` already waits, through the item graph, on `item`
 * or anything under it (the link reaches them all, as an ancestor's blocker does), so it would close
 * a loop; or the link would take either item past the source's limit on links. Errs towards yes. The blocker picker asks it of each option it
 * shows and judges only those it flags in full, as a drop is judged (the slice's `linkRefused`), so
 * a keystroke doesn't analyse the input a dozen times (#2).
 */
export function mayBringError(analysis: Analysis, blocker: string, item: string): boolean {
    const { model, graph } = analysis;
    const max = model.input.source.limits?.maxLinks;
    const links = (model.items.get(item)?.blockedBy.length ?? 0) + 1;
    if (max !== undefined && (links > max || (model.blocks.get(blocker)?.length ?? 0) + 1 > max)) return true;
    if (isAncestor(model, blocker, item) || isAncestor(model, item, blocker)) return true;
    // The item and everything under it, then what waits on any of them.
    const stack = [item];
    for (let i = 0; i < stack.length; i++) stack.push(...(model.children.get(stack[i] ?? "") ?? []));
    const seen = new Set(stack);
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
        if (id === blocker) return true;
        for (const next of graph.succ.get(id) ?? []) {
            if (!seen.has(next)) {
                seen.add(next);
                stack.push(next);
            }
        }
    }
    return false;
}

/**
 * The errors an edit list brings in over another's: the new verdict's errors that the old one
 * didn't have, matched by message, each as many times as it occurs. Not by path: an op's path holds
 * its index, which shifts when a fold drops an earlier op. A drag-made link that brings one in (a
 * cycle, an ancestor or descendant link) is refused (#376).
 */
export function newErrors(before: Verdict, after: Verdict): Problem[] {
    const had = new Map<string, number>();
    for (const p of before.errors) had.set(p.message, (had.get(p.message) ?? 0) + 1);
    return after.errors.filter((p) => {
        const n = had.get(p.message) ?? 0;
        if (n > 0) had.set(p.message, n - 1);
        return n === 0;
    });
}

/**
 * How many items under `id` (its descendants on screen, at any depth) carry a pending edit, so a
 * closed card can say that edits sit inside it (#376).
 */
export function editsInside(model: Model, marks: Marks, id: string): number {
    if (marks.items.size === 0) return 0;
    let n = 0;
    const stack = [...(model.children.get(id) ?? [])];
    for (let c = stack.pop(); c !== undefined; c = stack.pop()) {
        if (marks.items.has(c)) n++;
        stack.push(...(model.children.get(c) ?? []));
    }
    return n;
}
