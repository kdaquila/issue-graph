// The counts the placeholder page shows.
import type { Input, StatusCategory } from "../../schema/input.ts";

export interface Counts {
    readonly items: number;
    readonly byCategory: Record<StatusCategory, number>;
    readonly withParent: number;
    readonly links: number;
    readonly meta: {
        statuses: number;
        types: number;
        fields: number;
        labels: number;
        people: number;
        milestones: number;
    };
}

/** How many items, by their status's category, and how much metadata, an input holds. */
export function counts(input: Input): Counts {
    const category = new Map(input.meta.statuses.map((s) => [s.id, s.category]));
    const byCategory: Record<StatusCategory, number> = { open: 0, active: 0, closed: 0 };
    let withParent = 0;
    let links = 0;
    for (const item of input.items) {
        const c = category.get(item.status);
        if (c !== undefined) byCategory[c] += 1;
        if (item.parent !== null) withParent += 1;
        links += item.blockedBy.length;
    }
    const m = input.meta;
    return {
        items: input.items.length,
        byCategory,
        withParent,
        links,
        meta: {
            statuses: m.statuses.length,
            types: m.types?.length ?? 0,
            fields: m.fields?.length ?? 0,
            labels: m.labels?.length ?? 0,
            people: m.people?.length ?? 0,
            milestones: m.milestones?.length ?? 0,
        },
    };
}
