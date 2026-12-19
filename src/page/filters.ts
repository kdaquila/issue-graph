// The filters, discovered from the input's metadata (#354, section 7): type, status (grouped by its
// category), every single- and multi-select field, labels and assignees, each a facet of options in
// their defined order; and Under, a subtree. Picks are or-ed within a facet and and-ed across them.
// Pure: no DOM, no React. What's saved per source, and how a saved view is checked against a new
// input, is here too (.claude/rules/filters.md).
import type { Input, Item } from "../../schema/input.ts";
import type { Model } from "../core/model.ts";
import { isClosed, label } from "../core/model.ts";

/** One option of a facet: an id from the metadata, its name, and where it has them, a colour and a group. */
export interface FacetOption {
    readonly id: string;
    readonly name: string;
    readonly color?: string;
    /** The status's category, for the status facet's groups. */
    readonly group?: string;
}

/** A filter made from the metadata. Its id is what a saved view keys it by: a field's is `field:<its id>`. */
export interface Facet {
    readonly id: string;
    readonly name: string;
    readonly options: readonly FacetOption[];
    /** The option ids an item carries. */
    readonly values: (item: Item) => readonly string[];
}

/** What's picked: an Under subtree, and each facet's option ids. */
export interface Filters {
    readonly under: string | null;
    readonly picks: Readonly<Record<string, readonly string[]>>;
}

export const NO_FILTERS: Filters = { under: null, picks: {} };

const NONE: readonly string[] = [];
const CATEGORY_NAMES = { open: "Open", active: "Active", closed: "Closed" } as const;

/** The facets an input's metadata offers, in a fixed order: type, status, the fields as listed, labels, assignees. */
export function facets(input: Input): Facet[] {
    const { meta } = input;
    const out: Facet[] = [];
    const types = meta.types ?? [];
    if (types.length > 0)
        out.push({
            id: "type",
            name: "Type",
            options: types.map((t) => opt(t.id, t.name, t.color)),
            values: (i) => (i.type === undefined || i.type === null ? NONE : [i.type]),
        });
    // Grouped by category, open first, each group in the metadata's own order.
    const statuses = (["open", "active", "closed"] as const).flatMap((c) =>
        meta.statuses.filter((s) => s.category === c),
    );
    out.push({
        id: "status",
        name: "Status",
        options: statuses.map((s) => ({ ...opt(s.id, s.name, s.color), group: CATEGORY_NAMES[s.category] })),
        values: (i) => [i.status],
    });
    for (const f of meta.fields ?? []) {
        if ((f.kind !== "single" && f.kind !== "multi") || (f.options ?? []).length === 0) continue;
        out.push({
            id: fieldFacet(f.id),
            name: f.name,
            options: (f.options ?? []).map((o) => opt(o.id, o.name, o.color)),
            values: (i) => {
                const v = i.fields?.[f.id];
                return typeof v === "string" ? [v] : Array.isArray(v) ? v : NONE;
            },
        });
    }
    const labels = meta.labels ?? [];
    if (labels.length > 0)
        out.push({
            id: "labels",
            name: "Labels",
            options: labels.map((l) => opt(l.id, l.name, l.color)),
            values: (i) => i.labels ?? NONE,
        });
    const people = meta.people ?? [];
    if (people.length > 0)
        out.push({
            id: "assignees",
            name: "Assignees",
            options: people.map((p) => opt(p.id, p.name)),
            values: (i) => i.assignees ?? NONE,
        });
    return out;
}

/** A field's facet id: saved views key fields by id, so a renamed field keeps its picks. */
export function fieldFacet(fieldId: string): string {
    return `field:${fieldId}`;
}

function opt(id: string, name: string, color?: string): FacetOption {
    return color === undefined ? { id, name } : { id, name, color };
}

/** Whether anything is picked. */
export function active(filters: Filters): boolean {
    return filters.under !== null || Object.values(filters.picks).some((p) => p.length > 0);
}

/** The item and everything under it. */
export function subtree(model: Model, id: string): Set<string> {
    const out = new Set<string>();
    const stack = [id];
    for (let v = stack.pop(); v !== undefined; v = stack.pop()) {
        if (out.has(v)) continue;
        out.add(v);
        stack.push(...(model.children.get(v) ?? NONE));
    }
    return out;
}

/**
 * The items the filters keep, or null when nothing is picked. An item matches when it's under the
 * Under item (or is it), and carries one of the picks of every facet with picks.
 */
export function matching(model: Model, list: readonly Facet[], filters: Filters): Set<string> | null {
    if (!active(filters)) return null;
    const under = filters.under === null ? null : subtree(model, filters.under);
    const checks = list
        .map((f) => ({ f, picked: new Set(filters.picks[f.id] ?? NONE) }))
        .filter((c) => c.picked.size > 0);
    const out = new Set<string>();
    for (const item of model.items.values()) {
        if (under !== null && !under.has(item.id)) continue;
        if (checks.every(({ f, picked }) => f.values(item).some((v) => picked.has(v)))) out.add(item.id);
    }
    return out;
}

/** Whether the picks ask for closed items: a closed status picked shows them, as Done does. */
export function asksForClosed(input: Input, filters: Filters): boolean {
    const closed = new Set(input.meta.statuses.filter((s) => s.category === "closed").map((s) => s.id));
    return (filters.picks["status"] ?? NONE).some((id) => closed.has(id));
}

/**
 * Each option's count of items, among those shown under the Done rule (every item for the status
 * facet, whose closed options would otherwise count nothing).
 */
export function counts(model: Model, facet: Facet, showDone: boolean): Map<string, number> {
    const out = new Map<string, number>();
    for (const item of model.items.values()) {
        if (facet.id !== "status" && !showDone && isClosed(model, item.id)) continue;
        for (const v of facet.values(item)) out.set(v, (out.get(v) ?? 0) + 1);
    }
    return out;
}

/** The parents Under offers, depth first in the tree's order, with their depth for indenting. */
export function parents(model: Model): { id: string; name: string; depth: number }[] {
    const out: { id: string; name: string; depth: number }[] = [];
    const visit = (id: string, depth: number) => {
        const kids = model.children.get(id) ?? NONE;
        if (kids.length === 0) return;
        out.push({ id, name: `${label(model, id)} ${model.items.get(id)?.title ?? ""}`, depth });
        for (const k of kids) visit(k, depth + 1);
    };
    for (const r of model.roots) visit(r, 0);
    return out;
}

/**
 * A saved view checked against this input: picks of a facet, an option or an item that no longer
 * exists are dropped, and counted, so the page can say so once.
 */
export function sanitize(saved: unknown, list: readonly Facet[], model: Model): { filters: Filters; dropped: number } {
    if (typeof saved !== "object" || saved === null) return { filters: NO_FILTERS, dropped: 0 };
    const raw = saved as { under?: unknown; picks?: unknown };
    let dropped = 0;
    let under: string | null = null;
    if (typeof raw.under === "string") {
        if (model.children.get(raw.under)?.length) under = raw.under;
        else dropped++;
    }
    const picks: Record<string, string[]> = {};
    if (typeof raw.picks === "object" && raw.picks !== null) {
        const byId = new Map(list.map((f) => [f.id, new Set(f.options.map((o) => o.id))] as const));
        for (const [id, value] of Object.entries(raw.picks as Record<string, unknown>)) {
            const ids = Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
            const known = byId.get(id);
            const kept = known === undefined ? [] : ids.filter((v) => known.has(v));
            dropped += ids.length - kept.length;
            if (kept.length > 0) picks[id] = kept;
        }
    }
    return { filters: { under, picks }, dropped };
}

/** The note for picks a saved view lost. */
export function droppedNote(dropped: number): string | null {
    if (dropped === 0) return null;
    return `${dropped} saved filter pick${dropped === 1 ? "" : "s"} no longer exist${dropped === 1 ? "s" : ""} in this input and ${dropped === 1 ? "was" : "were"} dropped.`;
}

/** A colour from the metadata as CSS: a hex code (with or without its #), or one of GitHub's colour names. */
export function cssColor(color: string | undefined): string | undefined {
    if (color === undefined) return undefined;
    if (/^#?[0-9a-f]{6}$/i.test(color)) return color.startsWith("#") ? color : `#${color}`;
    return NAMED[color.toUpperCase()];
}

const NAMED: Readonly<Record<string, string>> = {
    GRAY: "#8c959f",
    BLUE: "#0969da",
    GREEN: "#1a7f37",
    YELLOW: "#bf8700",
    ORANGE: "#bc4c00",
    RED: "#cf222e",
    PINK: "#bf3989",
    PURPLE: "#8250df",
};
