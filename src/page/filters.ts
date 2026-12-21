// The filters, discovered from the input's metadata (#354, section 7): type, status (grouped by its
// category), every single- and multi-select field, milestone, labels, assignees and author, each a
// facet of options in their defined order with a "No …" option for items lacking a value (#375);
// a from-to range on every date and number field (#375). Picks are or-ed within a facet and and-ed
// across them, and with the ranges. Closed items are hidden by the Status filter's default (#77):
// every open and active status picked, the closed ones not.
// Pure: no DOM, no React. What's saved per source, and how a saved view is checked against a new
// input, is here too (.claude/rules/filters.md).
import type { Input, Item } from "../../schema/input.ts";
import type { Model } from "../core/model.ts";
import { isClosed } from "../core/model.ts";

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

/** A range filter made from a date or number field. Its id is `field:<its id>`, as a facet's. */
export interface RangeFilter {
    readonly id: string;
    readonly name: string;
    readonly kind: "date" | "number";
    /** The item's value, or undefined when it has none (or one of the wrong kind). */
    readonly value: (item: Item) => string | number | undefined;
}

/** A range's ends, as the inputs give them (a date such as 2026-12-19, or a number); null is open. */
export interface Range {
    readonly from: string | null;
    readonly to: string | null;
}

/**
 * What's picked: each facet's option ids, and each range's ends. Status's picks are kept even when
 * empty (`[]`: "Any", every status, closed ones included); with no `status` key at all, the source's
 * default applies (`defaultFilters`).
 */
export interface Filters {
    readonly picks: Readonly<Record<string, readonly string[]>>;
    readonly ranges: Readonly<Record<string, Range>>;
}

export const NO_FILTERS: Filters = { picks: {}, ranges: {} };

/** The Status facet's id: the one filter that's always there, and holds the closed items' default (#77). */
export const STATUS = "status";

/**
 * The filters a source opens with, and Clear filters and Reset view go back to (#77): Status set to
 * every open and active status, so closed items are hidden by a filter that shows as set. A plan
 * opens whole, done steps and all (#1), so its default sets nothing. An input whose statuses are all
 * closed (or none open) gets no default either: nothing to pick.
 */
export function defaultFilters(input: Input, plan: boolean): Filters {
    if (plan) return NO_FILTERS;
    const open = input.meta.statuses.filter((s) => s.category !== "closed").map((s) => s.id);
    if (open.length === 0 || open.length === input.meta.statuses.length) return NO_FILTERS;
    // Ordered as the facet lists them (open, then active), so a saved default reads as one.
    const order = statusOrder(input);
    return { picks: { [STATUS]: open.toSorted((a, b) => order(a) - order(b)) }, ranges: {} };
}

function statusOrder(input: Input): (id: string) => number {
    const rank = { open: 0, active: 1, closed: 2 } as const;
    const at = new Map(input.meta.statuses.map((s, i) => [s.id, rank[s.category] * 10_000 + i] as const));
    return (id) => at.get(id) ?? Number.MAX_SAFE_INTEGER;
}

/** Whether two filters pick the same: each facet's picks as sets (an empty one as none), and the same ranges. */
export function sameFilters(a: Filters, b: Filters): boolean {
    const picks = (f: Filters) =>
        new Map(Object.entries(f.picks).flatMap(([k, v]) => (v.length === 0 ? [] : [[k, new Set(v)] as const])));
    const pa = picks(a);
    const pb = picks(b);
    if (pa.size !== pb.size) return false;
    for (const [k, v] of pa) {
        const w = pb.get(k);
        if (w === undefined || w.size !== v.size || [...v].some((x) => !w.has(x))) return false;
    }
    const ranges = (f: Filters) => Object.entries(f.ranges).filter(([, r]) => setRange(r));
    const ra = ranges(a);
    const rb = new Map(ranges(b));
    return ra.length === rb.size && ra.every(([k, r]) => rb.get(k)?.from === r.from && rb.get(k)?.to === r.to);
}

/**
 * The "No …" option's id, for items lacking a value. Never a real option's: ids are never empty
 * (schema/common.ts).
 */
export const NO_VALUE = "";

const NONE: readonly string[] = [];
const ONLY_NO_VALUE: readonly string[] = [NO_VALUE];
const CATEGORY_NAMES = { open: "Open", active: "Active", closed: "Closed" } as const;

/** The facets an input's metadata offers, in a fixed order: type, status, the fields as listed, labels, assignees. */
export function facets(input: Input): Facet[] {
    const { meta } = input;
    const out: Facet[] = [];
    // Every facet but Status (which every item has) offers "No …" first, for items without a value.
    const push = (id: string, name: string, options: FacetOption[], values: (i: Item) => readonly string[]) =>
        out.push({
            id,
            name,
            options: [{ id: NO_VALUE, name: `No ${name}` }, ...options],
            values: (i) => {
                const v = values(i);
                return v.length === 0 ? ONLY_NO_VALUE : v;
            },
        });
    const types = meta.types ?? [];
    if (types.length > 0)
        push(
            "type",
            "Type",
            types.map((t) => opt(t.id, t.name, t.color)),
            (i) => one(i.type),
        );
    // Grouped by category, open first, each group in the metadata's own order.
    const statuses = (["open", "active", "closed"] as const).flatMap((c) =>
        meta.statuses.filter((s) => s.category === c),
    );
    out.push({
        id: STATUS,
        name: "Status",
        options: statuses.map((s) => ({ ...opt(s.id, s.name, s.color), group: CATEGORY_NAMES[s.category] })),
        values: (i) => [i.status],
    });
    for (const f of meta.fields ?? []) {
        if ((f.kind !== "single" && f.kind !== "multi") || (f.options ?? []).length === 0) continue;
        push(
            fieldFacet(f.id),
            f.name,
            (f.options ?? []).map((o) => opt(o.id, o.name, o.color)),
            (i) => {
                const v = i.fields?.[f.id];
                return typeof v === "string" ? [v] : Array.isArray(v) ? v : NONE;
            },
        );
    }
    // Open milestones first, then closed ones, each in the metadata's order; grouped only if any closed.
    const milestones = meta.milestones ?? [];
    if (milestones.length > 0) {
        const grouped = milestones.some((m) => m.closed === true);
        const ordered = [
            ...milestones.filter((m) => m.closed !== true),
            ...milestones.filter((m) => m.closed === true),
        ];
        push(
            "milestone",
            "Milestone",
            ordered.map((m) =>
                grouped ? { ...opt(m.id, m.name), group: m.closed === true ? "Closed" : "Open" } : opt(m.id, m.name),
            ),
            (i) => one(i.milestone),
        );
    }
    const labels = meta.labels ?? [];
    if (labels.length > 0)
        push(
            "labels",
            "Labels",
            labels.map((l) => opt(l.id, l.name, l.color)),
            (i) => i.labels ?? NONE,
        );
    const people = meta.people ?? [];
    if (people.length > 0) {
        const options = people.map((p) => opt(p.id, p.name));
        push("assignees", "Assignees", options, (i) => i.assignees ?? NONE);
        push("author", "Author", options, (i) => one(i.author));
    }
    return out;
}

function one(v: string | null | undefined): readonly string[] {
    return v === undefined || v === null ? NONE : [v];
}

/** A from-to range for every date and number field, in `meta.fields`' order. */
export function rangeFilters(input: Input): RangeFilter[] {
    const out: RangeFilter[] = [];
    for (const f of input.meta.fields ?? []) {
        const kind = f.kind;
        if (kind !== "date" && kind !== "number") continue;
        out.push({
            id: fieldFacet(f.id),
            name: f.name,
            kind,
            value: (i) => {
                const v = i.fields?.[f.id];
                if (kind === "number") return typeof v === "number" ? v : undefined;
                return typeof v === "string" && isDate(v) ? v.slice(0, 10) : undefined;
            },
        });
    }
    return out;
}

/** A date such as 2026-12-19 (a time after it is ignored). */
function isDate(v: string): boolean {
    return /^\d{4}-\d{2}-\d{2}/.test(v);
}

/** Whether a range's end reads as its kind: a date, or a finite number. */
export function validEnd(kind: RangeFilter["kind"], v: string): boolean {
    return kind === "date" ? /^\d{4}-\d{2}-\d{2}$/.test(v) : v.trim() !== "" && Number.isFinite(Number(v));
}

/** Whether a range sets either end. */
function setRange(r: Range | undefined): r is Range {
    return r !== undefined && (r.from !== null || r.to !== null);
}

/** Whether a value lies in a range, both ends included; an item with no value lies in no range. */
export function inRange(kind: RangeFilter["kind"], value: string | number | undefined, r: Range): boolean {
    if (value === undefined) return false;
    if (kind === "number") {
        const n = value as number;
        return (r.from === null || n >= Number(r.from)) && (r.to === null || n <= Number(r.to));
    }
    const d = value as string;
    return (r.from === null || d >= r.from) && (r.to === null || d <= r.to);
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
    return Object.values(filters.picks).some((p) => p.length > 0) || Object.values(filters.ranges).some(setRange);
}

/**
 * How many filters are set away from `from` (#115), the source's default, which Clear filters goes
 * back to: each facet whose picks differ from it (as sets: an empty one as none), each range whose
 * ends do. So the default Status counts as nothing, and Status set to Any where the default picks
 * open statuses counts as one. Against no filters (the default `from`), it's each facet with a pick
 * and each range with an end (#21). The clear button (Filters.tsx) shows it, and hides at 0.
 */
export function changedCount(filters: Filters, from: Filters = NO_FILTERS): number {
    let n = 0;
    for (const id of new Set([...Object.keys(filters.picks), ...Object.keys(from.picks)])) {
        const a = new Set(filters.picks[id] ?? NONE);
        const b = new Set(from.picks[id] ?? NONE);
        if (a.size !== b.size || [...a].some((x) => !b.has(x))) n++;
    }
    for (const id of new Set([...Object.keys(filters.ranges), ...Object.keys(from.ranges)])) {
        const a = filters.ranges[id];
        const b = from.ranges[id];
        if ((a?.from ?? null) !== (b?.from ?? null) || (a?.to ?? null) !== (b?.to ?? null)) n++;
    }
    return n;
}

/** A filter's picks in short, for its row in the menu (#21): "Any", "A", "A, B" or "3 selected". */
export function pickSummary(names: readonly string[], none = "Any"): string {
    if (names.length === 0) return none;
    if (names.length <= 2) return names.join(", ");
    return `${names.length} selected`;
}

/** A range in short, for its row in the menu (#21): "Any", "From 2", "To 5" or "2 – 5". */
export function rangeSummary(r: Range): string {
    if (r.from !== null && r.to !== null) return `${r.from} – ${r.to}`;
    if (r.from !== null) return `From ${r.from}`;
    if (r.to !== null) return `To ${r.to}`;
    return "Any";
}

/**
 * The items the filters keep, or null when nothing is picked. An item matches when it carries one of
 * the picks of every facet with picks ("No …" for none), and has a value inside every range set.
 */
export function matching(
    model: Model,
    list: readonly Facet[],
    filters: Filters,
    ranges: readonly RangeFilter[] = rangeFilters(model.input),
): Set<string> | null {
    if (!active(filters)) return null;
    const checks = list
        .map((f) => ({ f, picked: new Set(filters.picks[f.id] ?? NONE) }))
        .filter((c) => c.picked.size > 0);
    const spans = ranges.flatMap((rf) => {
        const r = filters.ranges[rf.id];
        return setRange(r) ? [{ rf, r }] : [];
    });
    const out = new Set<string>();
    for (const item of model.items.values()) {
        if (!checks.every(({ f, picked }) => f.values(item).some((v) => picked.has(v)))) continue;
        if (spans.every(({ rf, r }) => inRange(rf.kind, rf.value(item), r))) out.add(item.id);
    }
    return out;
}

/**
 * Whether closed items show (#77): Status sets nothing (every status, closed ones too), or a closed
 * status is picked. Its default, the open and active statuses, hides them.
 */
export function showsClosed(input: Input, filters: Filters): boolean {
    const picked = filters.picks[STATUS] ?? NONE;
    if (picked.length === 0) return true;
    const closed = new Set(input.meta.statuses.filter((s) => s.category === "closed").map((s) => s.id));
    return picked.some((id) => closed.has(id));
}

/**
 * Each option's count of items, among those shown under the closed rule (`showsClosed`; every item
 * for the status facet, whose closed options would otherwise count nothing).
 */
export function counts(model: Model, facet: Facet, showDone: boolean): Map<string, number> {
    const out = new Map<string, number>();
    for (const item of model.items.values()) {
        if (facet.id !== STATUS && !showDone && isClosed(model, item.id)) continue;
        for (const v of facet.values(item)) out.set(v, (out.get(v) ?? 0) + 1);
    }
    return out;
}

/**
 * A saved view checked against this input: picks of a facet or an option that no longer exists are
 * dropped, and so are ranges of a field that's gone or no longer a date or number field (an end that
 * doesn't read as one too), each counted, so the page can say so once. Status's picks are kept when
 * empty (`[]`, "Any"), but a Status whose picks were all dropped is left out, so the source's
 * default applies. A view saved before #77 may hold Under (`under`): it's dropped without a word.
 */
export function sanitize(
    saved: unknown,
    list: readonly Facet[],
    model: Model,
    rangeList: readonly RangeFilter[] = rangeFilters(model.input),
): { filters: Filters; dropped: number } {
    if (typeof saved !== "object" || saved === null) return { filters: NO_FILTERS, dropped: 0 };
    const raw = saved as { picks?: unknown; ranges?: unknown };
    let dropped = 0;
    const picks: Record<string, string[]> = {};
    if (typeof raw.picks === "object" && raw.picks !== null) {
        const byId = new Map(list.map((f) => [f.id, new Set(f.options.map((o) => o.id))] as const));
        for (const [id, value] of Object.entries(raw.picks as Record<string, unknown>)) {
            const ids = Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
            const known = byId.get(id);
            const kept = known === undefined ? [] : ids.filter((v) => known.has(v));
            dropped += ids.length - kept.length;
            if (kept.length > 0 || (id === STATUS && ids.length === 0 && Array.isArray(value))) picks[id] = kept;
        }
    }
    const ranges: Record<string, Range> = {};
    if (typeof raw.ranges === "object" && raw.ranges !== null) {
        const kinds = new Map(rangeList.map((r) => [r.id, r.kind] as const));
        for (const [id, value] of Object.entries(raw.ranges as Record<string, unknown>)) {
            const v = (typeof value === "object" && value !== null ? value : {}) as { from?: unknown; to?: unknown };
            const ends = [v.from, v.to].filter((e): e is string => typeof e === "string");
            if (ends.length === 0) continue;
            const kind = kinds.get(id);
            const ok = (e: unknown) => (kind !== undefined && typeof e === "string" && validEnd(kind, e) ? e : null);
            const r: Range = { from: ok(v.from), to: ok(v.to) };
            dropped += ends.length - [r.from, r.to].filter((e) => e !== null).length;
            if (setRange(r)) ranges[id] = r;
        }
    }
    return { filters: { picks, ranges }, dropped };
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
