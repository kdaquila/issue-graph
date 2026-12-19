// One-off: converts a snapshot of open-grand-piano's issues, as the repository's own Python tool
// saved it, into the `ogp` fixture, an issue-graph/input@1 document. Kept so the fixture can be
// remade; the generic GitHub producer is recipes/github (#358), not this.
//
//   uv run python .claude/skills/issue/issue_graph.py --save <snapshot.json>   (from the repo root)
//   node fixtures/ogp/convert.ts <snapshot.json>                              (from issue-graph/)
//
// What the snapshot lacks, the fixture lacks: bodies, labels, people, milestones and the dates.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Input, Item } from "../../schema/input.ts";

interface Named {
    name: string;
}
interface FieldValueNode {
    __typename: string;
    name?: string;
    value?: string;
    options?: Named[];
    field?: Named;
}
interface Node {
    id: string;
    number: number;
    title: string;
    state: string;
    url: string;
    status: Named | null;
    issueType: Named | null;
    blockedBy: { nodes: { number: number }[] };
    parent: { number: number } | null;
    subIssues: { nodes: { number: number }[] };
    issueFieldValues: { nodes: FieldValueNode[] };
}
interface Snapshot {
    taken: string;
    repo: string;
    workstreams: string[];
    issues: Node[];
}

/** The repository's statuses, in their order, with each one's category (.claude/rules/schema.md). */
const STATUSES = [
    { name: "Draft", category: "open", startable: false },
    { name: "Backlog", category: "open" },
    { name: "Todo", category: "open" },
    { name: "In progress", category: "active" },
    { name: "In review", category: "active" },
    { name: "Done", category: "closed" },
    { name: "Not planned", category: "closed" },
    { name: "Duplicate", category: "closed" },
] as const;

/** The step template's headings (.github/ISSUE_TEMPLATE/step.yml). */
const NEW_ITEM_BODY = ["Goal", "Approach", "Acceptance checks", "Open questions", "Out of scope"]
    .map((h) => `## ${h}\n\n`)
    .join("");

function slug(name: string): string {
    return name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
}

export function convert(snapshot: Snapshot): Input {
    const optionOrder: Record<string, string[]> = {
        Priority: ["High", "Medium", "Low"],
        Workstream: snapshot.workstreams,
        Component: ["Model", "FEM", "Engine", "Cabinet", "Hearing", "Repo"],
    };
    const kinds: Record<string, "single" | "multi" | "date"> = {};
    const seenOptions: Record<string, Set<string>> = {};
    for (const issue of snapshot.issues) {
        for (const v of issue.issueFieldValues.nodes) {
            const field = v.field?.name;
            if (field === undefined) continue;
            const kind = v.__typename.includes("Single") ? "single" : v.__typename.includes("Multi") ? "multi" : "date";
            kinds[field] = kind;
            const set = (seenOptions[field] ??= new Set());
            if (v.name !== undefined) set.add(v.name);
            for (const o of v.options ?? []) set.add(o.name);
        }
    }
    const fields = Object.entries(kinds).map(([name, kind]) => {
        if (kind === "date") return { id: slug(name), name, kind };
        const order = optionOrder[name] ?? [];
        const names = [...order, ...[...(seenOptions[name] ?? [])].filter((n) => !order.includes(n)).toSorted()];
        return { id: slug(name), name, kind, options: names.map((n) => ({ id: slug(n), name: n })) };
    });

    const rank = new Map<number, number>();
    for (const issue of snapshot.issues) issue.subIssues.nodes.forEach((s, k) => rank.set(s.number, k));

    const items: Item[] = snapshot.issues.map((issue) => {
        const values: Record<string, string | string[]> = {};
        for (const v of issue.issueFieldValues.nodes) {
            const field = v.field?.name;
            if (field === undefined) continue;
            if (v.value !== undefined) values[slug(field)] = v.value;
            else if (v.name !== undefined) values[slug(field)] = slug(v.name);
            else values[slug(field)] = (v.options ?? []).map((o) => slug(o.name));
        }
        const status = issue.status?.name ?? (issue.state === "OPEN" ? "Backlog" : "Done");
        const item: Item = {
            id: String(issue.number),
            key: `#${issue.number}`,
            title: issue.title,
            url: issue.url,
            status: slug(status),
            type: issue.issueType === null ? null : slug(issue.issueType.name),
            parent: issue.parent === null ? null : String(issue.parent.number),
            blockedBy: issue.blockedBy.nodes.map((b) => String(b.number)),
            fields: values,
            ext: { github: { nodeId: issue.id } },
        };
        const r = rank.get(issue.number);
        if (r !== undefined) item.rank = r;
        return item;
    });

    const types = [
        ...new Set(snapshot.issues.flatMap((i) => (i.issueType === null ? [] : [i.issueType.name]))),
    ].toSorted();
    return {
        schema: "issue-graph/input@1.0",
        source: {
            kind: "github",
            name: snapshot.repo,
            url: `https://github.com/${snapshot.repo}`,
            asOf: new Date(snapshot.taken).toISOString().replace(/\.000Z$/, "Z"),
            producer: "fixtures/ogp/convert.ts",
            limits: { maxDepth: 8, maxChildren: 100, maxLinks: 50 },
        },
        profile: { maxDepth: 3, sortField: "priority", newItemBody: NEW_ITEM_BODY },
        meta: {
            statuses: STATUSES.map((s) => ({ id: slug(s.name), ...s })),
            types: types.map((name) => ({ id: slug(name), name })),
            fields,
        },
        items,
    };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const from = process.argv[2];
    if (from === undefined) {
        console.error("Usage: node fixtures/ogp/convert.ts <snapshot.json>");
        process.exit(2);
    }
    const input = convert(JSON.parse(readFileSync(from, "utf8")) as Snapshot);
    const out = fileURLToPath(new URL("input.json", import.meta.url));
    writeFileSync(out, JSON.stringify(input, null, 2) + "\n");
    console.log(`wrote fixtures/ogp/input.json: ${input.items.length} items`);
}
