// The filters, discovered from the input's metadata (#354, section 7): type, status (open
// ones first), every single- and multi-select field, milestone, labels, assignees and author, each a
// facet of options in their defined order with a "No …" option for items lacking a value (#375);
// a from-to range on every date and number field (#375); Under (#130), one item's subtree; and Not
// under (#171), items set aside with all that depends on them. Picks are or-ed within a facet and
// and-ed across them, and with the ranges, Under and Not under. Closed items are
// hidden by the Status filter's default (#77): every open and active status picked, the closed ones not.
// Pure: no DOM, no React. What's saved per source, and how a saved view is checked against a new
// input, is here too (.claude/rules/filters.md).
import type { Input, Item } from "../../schema/input.ts";
import type { Model } from "../core/model.ts";
import { isClosed, label } from "../core/model.ts";
import { statusColor } from "./status-colors.ts";

/** One option of a facet: an id from the metadata, its name, and where it has them, a colour and a group. */
export interface FacetOption {
    readonly id: string;
    readonly name: string;
    readonly color?: string;
    /** The heading it sits under: a milestone's, Open or Closed. */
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
 * What's picked: Under's item, Not under's, each facet's option ids, and each range's ends. Status's picks are
 * kept even when empty (`[]`: "Any", every status, closed ones included); with no `status` key at
 * all, the source's default applies (`defaultFilters`). Under (#130) is absent (or null) when unset.
 */
export interface Filters {
    /** The item whose subtree alone shows (#130): it and its descendants, its ancestors hidden. */
    readonly under?: string | null;
    /** The items set aside (#171): each hidden with its descendants and all that depends on them. Absent when none. */
    readonly notUnder?: readonly string[];
    readonly picks: Readonly<Record<string, readonly string[]>>;
    readonly ranges: Readonly<Record<string, Range>>;
}

/** Under's id, as a chip and the menu's row name it (#130, #132); never a facet's (`field:…` or a fixed name). */
export const UNDER = "under";

/** Not under's id (#171), as `UNDER` is Under's. */
export const NOT_UNDER = "not-under";

/** Under's item, or null when it's unset. */
export function underOf(filters: Filters): string | null {
    return filters.under ?? null;
}

/** Not under's items (#171), none when it's unset. */
export function notUnderOf(filters: Filters): readonly string[] {
    return filters.notUnder ?? NONE;
}

/** The filters with Not under's items set to these; with none, it's left out. */
export function withNotUnder(filters: Filters, ids: readonly string[]): Filters {
    const { notUnder: _, ...rest } = filters;
    return ids.length === 0 ? rest : { ...rest, notUnder: [...ids] };
}

export const NO_FILTERS: Filters = { picks: {}, ranges: {} };

/** The Status facet's id: the one filter that's always there, and holds the closed items' default (#77). */
export const STATUS = "status";

/**
 * The filters a source opens with, and Clear filters and Reset view go back to (#77): Status set to
 * every open and active status, so closed items are hidden by a filter that shows as set. An input
 * whose statuses are all closed (or none open) gets no default: nothing to pick.
 */
export function defaultFilters(input: Input): Filters {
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

/**
 * Whether two filters pick the same: Under, Not under's items as a set, each facet's picks as sets (an empty one as none), and
 * the same ranges.
 */
export function sameFilters(a: Filters, b: Filters): boolean {
    if (underOf(a) !== underOf(b) || !samePicks(a.notUnder, b.notUnder)) return false;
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

/** The Labels facet's id: the one Card chip lets the cards show part of (#161). */
export const LABELS = "labels";

const NONE: readonly string[] = [];
const ONLY_NO_VALUE: readonly string[] = [NO_VALUE];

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
    // By category, open first, each in the metadata's own order, with no headings. A status with no colour
    // of its own takes the app's default here, so the menu, the cards and the panel all show the same.
    const statuses = (["open", "active", "closed"] as const).flatMap((c) =>
        meta.statuses.filter((s) => s.category === c),
    );
    out.push({
        id: STATUS,
        name: "Status",
        options: statuses.map((s) => opt(s.id, s.name, cssColor(s.color) ?? cssColor(statusColor(s)))),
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
            LABELS,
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
    return (
        underOf(filters) !== null ||
        notUnderOf(filters).length > 0 ||
        Object.values(filters.picks).some((p) => p.length > 0) ||
        Object.values(filters.ranges).some(setRange)
    );
}

/**
 * How many filters are set away from `from` (#115), the source's default, which Clear filters goes
 * back to: each facet whose picks differ from it (as sets: an empty one as none), each range whose
 * ends do, and Under (#130) and Not under (#171) where they differ. So the default Status counts as nothing, and Status
 * set to Any where the default picks open statuses counts as one. Against no filters (the default
 * `from`), it's Under, each facet with a pick and each range with an end (#21). The bar's chips
 * (#132, `changedFilters`) are one per filter it counts.
 */
export function changedCount(filters: Filters, from: Filters = NO_FILTERS): number {
    let n = underOf(filters) === underOf(from) ? 0 : 1;
    if (!samePicks(filters.notUnder, from.notUnder)) n++;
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

function samePicks(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
    const x = new Set(a ?? NONE);
    const y = new Set(b ?? NONE);
    return x.size === y.size && [...x].every((v) => y.has(v));
}

function sameRange(a: Range | undefined, b: Range | undefined): boolean {
    return (a?.from ?? null) === (b?.from ?? null) && (a?.to ?? null) === (b?.to ?? null);
}

/** One filter set away from the default, as the bar's chip says it (#132): "Status: 3 selected". */
export interface FilterChip {
    /** `UNDER`, `NOT_UNDER`, a facet's id or a range's. */
    readonly id: string;
    readonly name: string;
    /** What it's set to: the menu row's summary (`pickSummary`, `rangeSummary`; "#n" for Under and Not under). */
    readonly summary: string;
}

/**
 * The filters set away from `from`, the source's default, one chip each (#132), in the menu's order:
 * Under, Not under, then the facets, then the ranges. Exactly what `changedCount` counts, for the facets and
 * ranges the input has, so the default Status has none.
 */
export function changedFilters(
    model: Model,
    list: readonly Facet[],
    rangeList: readonly RangeFilter[],
    filters: Filters,
    from: Filters,
): FilterChip[] {
    const out: FilterChip[] = [];
    const under = underOf(filters);
    if (under !== underOf(from))
        out.push({ id: UNDER, name: "Under", summary: under === null ? "Any" : label(model, under) });
    const aside = notUnderOf(filters);
    if (!samePicks(aside, from.notUnder))
        out.push({ id: NOT_UNDER, name: "Not under", summary: pickSummary(aside.map((i) => label(model, i))) });
    for (const f of list) {
        if (samePicks(filters.picks[f.id], from.picks[f.id])) continue;
        const byId = new Map(f.options.map((o) => [o.id, o.name] as const));
        const names = (filters.picks[f.id] ?? NONE).map((p) => byId.get(p) ?? p);
        out.push({ id: f.id, name: f.name, summary: pickSummary(names) });
    }
    for (const r of rangeList) {
        if (sameRange(filters.ranges[r.id], from.ranges[r.id])) continue;
        out.push({ id: r.id, name: r.name, summary: rangeSummary(filters.ranges[r.id] ?? { from: null, to: null }) });
    }
    return out;
}

/**
 * The filters with one put back as `from`, the source's default, has it (#132, a chip's ×): Under
 * (`UNDER`) and Not under (`NOT_UNDER`) unset, a facet's picks the default's (Status's open and active ones) or none, a range
 * the default's or open. The others are left as they are.
 */
export function clearOne(filters: Filters, id: string, from: Filters): Filters {
    if (id === UNDER) {
        const { under: _, ...rest } = filters;
        return from.under == null ? rest : { ...rest, under: from.under };
    }
    if (id === NOT_UNDER) return withNotUnder(filters, notUnderOf(from));
    const picks = { ...filters.picks };
    const ranges = { ...filters.ranges };
    const pick = from.picks[id];
    if (pick === undefined) delete picks[id];
    else picks[id] = pick;
    const range = from.ranges[id];
    if (range === undefined) delete ranges[id];
    else ranges[id] = range;
    return { ...filters, picks, ranges };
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

/** The item and everything under it, from the tree's parent links (a loop is walked once). */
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
 * What Not under hides for these items (#171): each with its descendants, whatever any of those
 * block, those items' descendants, and so on down the chain. It follows the links the graph
 * draws (#173): every one while closed items show (`showDone`), else those between open items. A loop
 * is walked once.
 */
export function setAside(model: Model, ids: readonly string[], showDone: boolean): Set<string> {
    const out = new Set<string>();
    const stack = ids.filter((id) => model.items.has(id));
    for (let v = stack.pop(); v !== undefined; v = stack.pop()) {
        if (out.has(v)) continue;
        out.add(v);
        stack.push(...(model.children.get(v) ?? NONE));
        const drawn = (id: string) => showDone || !isClosed(model, id);
        if (drawn(v)) stack.push(...(model.blocks.get(v) ?? NONE).filter(drawn));
    }
    return out;
}

/**
 * The items Not under offers (#171): every one in `among`, and those picked, depth first in the
 * tree's order, each "#n title" with its depth for indenting.
 */
export function asideOptions(
    model: Model,
    among: ReadonlySet<string>,
    picked: readonly string[],
): { id: string; name: string; depth: number }[] {
    const out: { id: string; name: string; depth: number }[] = [];
    const visit = (id: string, depth: number) => {
        if (among.has(id) || picked.includes(id)) out.push({ id, name: underName(model, id), depth });
        for (const k of model.children.get(id) ?? NONE) visit(k, depth + 1);
    };
    for (const r of model.roots) visit(r, 0);
    return out;
}

/**
 * The items Under offers (#130): those with children, depth first in the tree's order, each "#n
 * title" with its depth for indenting.
 */
export function parents(model: Model): { id: string; name: string; depth: number }[] {
    const out: { id: string; name: string; depth: number }[] = [];
    const seen = new Set<string>();
    const visit = (id: string, depth: number) => {
        const kids = model.children.get(id) ?? NONE;
        if (kids.length === 0 || seen.has(id)) return;
        seen.add(id);
        out.push({ id, name: underName(model, id), depth });
        for (const k of kids) visit(k, depth + 1);
    };
    for (const r of model.roots) visit(r, 0);
    return out;
}

/** An item as Under's and Not under's rows and lists say it: "#n title". */
export function underName(model: Model, id: string): string {
    return `${label(model, id)} ${model.items.get(id)?.title ?? ""}`.trim();
}

/**
 * The items the filters keep, or null when nothing is picked. An item matches when it's Under's item
 * or one of its descendants (#130), isn't set aside by Not under (#171), carries one of the picks of every facet with picks ("No …" for
 * none), and has a value inside every range set.
 */
export function matching(
    model: Model,
    list: readonly Facet[],
    filters: Filters,
    ranges: readonly RangeFilter[] = rangeFilters(model.input),
): Set<string> | null {
    if (!active(filters)) return null;
    const id = underOf(filters);
    const under = id === null ? null : subtree(model, id);
    const aside = setAside(model, notUnderOf(filters), showsClosed(model.input, filters));
    const checks = list
        .map((f) => ({ f, picked: new Set(filters.picks[f.id] ?? NONE) }))
        .filter((c) => c.picked.size > 0);
    const spans = ranges.flatMap((rf) => {
        const r = filters.ranges[rf.id];
        return setRange(r) ? [{ rf, r }] : [];
    });
    const out = new Set<string>();
    for (const item of model.items.values()) {
        if (under !== null && !under.has(item.id)) continue;
        if (aside.has(item.id)) continue;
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
 * default applies. Under (#130) is kept while its item is there and still has children, else
 * dropped and counted; a view saved before #77 that held Under loads it the same way. Not under's
 * items (#171) that are gone are dropped and counted, each one.
 */
export function sanitize(
    saved: unknown,
    list: readonly Facet[],
    model: Model,
    rangeList: readonly RangeFilter[] = rangeFilters(model.input),
): { filters: Filters; dropped: number } {
    if (typeof saved !== "object" || saved === null) return { filters: NO_FILTERS, dropped: 0 };
    const raw = saved as { under?: unknown; notUnder?: unknown; picks?: unknown; ranges?: unknown };
    let dropped = 0;
    let under: string | null = null;
    if (typeof raw.under === "string") {
        if ((model.children.get(raw.under)?.length ?? 0) > 0) under = raw.under;
        else dropped++;
    }
    const aside = Array.isArray(raw.notUnder)
        ? [...new Set(raw.notUnder.filter((v): v is string => typeof v === "string"))]
        : [];
    const notUnder = aside.filter((id) => model.items.has(id));
    dropped += aside.length - notUnder.length;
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
    const filters: Filters = under === null ? { picks, ranges } : { under, picks, ranges };
    return { filters: withNotUnder(filters, notUnder), dropped };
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
