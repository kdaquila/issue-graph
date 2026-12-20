// Words for what the page shows: an item's field values, the data's age, search matches and leaf
// statuses. Pure: no DOM, no React.
import type { Input, Item, Status } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";

/** An item's field values as names and words, in the fields' defined order. */
export function fieldValues(input: Input, item: Item): { name: string; value: string }[] {
    const out: { name: string; value: string }[] = [];
    for (const field of input.meta.fields ?? []) {
        const raw = item.fields?.[field.id];
        if (raw === undefined) continue;
        const option = (id: string) => field.options?.find((o) => o.id === id)?.name ?? id;
        const value = Array.isArray(raw)
            ? raw.map(option).join(", ")
            : field.kind === "single" && typeof raw === "string"
              ? option(raw)
              : String(raw);
        out.push({ name: field.name, value });
    }
    return out;
}

/** Names from a metadata list, for an item's labels or assignees. */
export function names(list: readonly { id: string; name: string }[] | undefined, ids: readonly string[] | undefined) {
    return (ids ?? []).map((id) => list?.find((x) => x.id === id)?.name ?? id);
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/** A session plan (#1) is stale once nothing has changed in it for this long. */
export const PLAN_STALE_MS = 15 * 60 * 1000;

/** How old the data is, in words, and whether it's past `staleMs` (a day, unless said). */
export function age(asOf: string, now: number, staleMs = DAY_MS): { text: string; stale: boolean } {
    const ms = now - Date.parse(asOf);
    if (!Number.isFinite(ms)) return { text: "of unknown age", stale: true };
    const minutes = Math.max(0, Math.round(ms / 60000));
    const text =
        minutes < 1
            ? "just now"
            : minutes < 60
              ? `${minutes} min ago`
              : minutes < 48 * 60
                ? `${Math.round(minutes / 60)} h ago`
                : `${Math.round(minutes / (24 * 60))} days ago`;
    return { text, stale: ms > staleMs };
}

/**
 * Items matching a search: a key or id first (with or without its #), then titles, in the file's
 * order. `among`, when given, limits it to those items (a › menu's children, #45), and an empty
 * query then gives them all, in their own order.
 */
export function search(analysis: Analysis, query: string, limit = 12, among?: readonly string[]): string[] {
    const q = query.trim().toLowerCase();
    if (q === "") return among === undefined ? [] : among.slice(0, limit);
    const bare = q.replace(/^#/, "");
    const exact: string[] = [];
    const keyed: string[] = [];
    const titled: string[] = [];
    const { items } = analysis.model;
    const pool = among === undefined ? items.values() : among.flatMap((id) => items.get(id) ?? []);
    for (const item of pool) {
        const key = (item.key ?? item.id).toLowerCase();
        if (key === q || key.replace(/^#/, "") === bare || item.id.toLowerCase() === bare) exact.push(item.id);
        else if (key.startsWith(q) || key.replace(/^#/, "").startsWith(bare)) keyed.push(item.id);
        else if (item.title.toLowerCase().includes(q)) titled.push(item.id);
    }
    return [...exact, ...keyed, ...titled].slice(0, limit);
}

/**
 * The statuses of an item's leaves (descendants with no children; none if it has none), counted, in
 * the statuses' defined order: the leaves' bar (#8).
 */
export function leafStatuses(analysis: Analysis, id: string): { status: Status; n: number }[] {
    const counts = new Map<string, number>();
    const stack = [...(analysis.model.children.get(id) ?? [])];
    for (let v = stack.pop(); v !== undefined; v = stack.pop()) {
        const kids = analysis.model.children.get(v) ?? [];
        if (kids.length > 0) stack.push(...kids);
        else {
            const s = analysis.model.items.get(v)?.status ?? "";
            counts.set(s, (counts.get(s) ?? 0) + 1);
        }
    }
    return analysis.model.input.meta.statuses.flatMap((status) => {
        const n = counts.get(status.id);
        return n === undefined ? [] : [{ status, n }];
    });
}
