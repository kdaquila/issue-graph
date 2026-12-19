// Small inputs for the analysis' tests, written as one line per item.
import type { Input, Item } from "../schema/input.ts";

/** The statuses the tests use: two open (one not startable), one active, one closed. */
export const STATUSES = [
    { id: "draft", name: "Draft", category: "open", startable: false },
    { id: "todo", name: "Todo", category: "open" },
    { id: "doing", name: "Doing", category: "active" },
    { id: "done", name: "Done", category: "closed" },
] as const;

export type Short = [id: string, status: string, parent: string | null, blockedBy?: string[], extra?: Partial<Item>];

/** An input from `[id, status, parent, blockedBy]` rows, keyed `#id`, with the given extras. */
export function makeInput(rows: Short[], extra: Partial<Input> = {}): Input {
    const items: Item[] = rows.map(([id, status, parent, blockedBy = [], more = {}]) => ({
        id,
        key: `#${id}`,
        title: `Item ${id}`,
        status,
        parent,
        blockedBy,
        ...more,
    }));
    return {
        schema: "issue-graph/input@1.0",
        source: { asOf: "2026-12-19T00:00:00Z" },
        meta: { statuses: STATUSES.map((s) => ({ ...s })) },
        items,
        ...extra,
    };
}
