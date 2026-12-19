// One-off: makes `python-report.txt`, today's Python report (the repository's issue_graph.py) on
// the same issues as the `ogp` fixture, for the parity test (tests/parity.test.ts). It turns
// input.json back into the snapshot the Python tool reads, runs `issue_graph.py --from` on it, and
// saves what it prints. Run it from issue-graph/, inside open-grand-piano (it needs uv and the
// repository's Python); the parity test itself only reads the saved report, so the gate stays
// offline and works without Python.
//
//   node fixtures/ogp/parity.ts
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Input, Item } from "../../schema/input.ts";

type Node = Record<string, unknown>;

/** GitHub's state and state reason for a status, as the fixture's statuses map them. */
const STATE: Record<string, [string, string | null]> = {
    done: ["CLOSED", "COMPLETED"],
    "not-planned": ["CLOSED", "NOT_PLANNED"],
    duplicate: ["CLOSED", "DUPLICATE"],
};

const state = (item: Item): [string, string | null] => STATE[item.status] ?? ["OPEN", null];
const number = (item: Item) => Number(item.id);
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** The input as the Python tool's snapshot: the raw issue nodes of issue.py's ISSUE_SELECTION. */
export function toSnapshot(input: Input): Node {
    const items = new Map(input.items.map((i) => [i.id, i] as const));
    const statusName = new Map(input.meta.statuses.map((s) => [s.id, s.name] as const));
    const typeName = new Map((input.meta.types ?? []).map((t) => [t.id, t.name] as const));
    const fields = new Map((input.meta.fields ?? []).map((f) => [f.id, f] as const));
    const fieldValues = (item: Item) => ({
        nodes: Object.entries(item.fields ?? {}).map(([id, value]) => {
            const field = fields.get(id);
            const option = (o: string) => field?.options?.find((x) => x.id === o)?.name ?? o;
            const named = { field: { name: field?.name } };
            if (field?.kind === "single") {
                return { __typename: "IssueFieldSingleSelectValue", name: option(String(value)), ...named };
            }
            if (field?.kind === "multi") {
                const options = (value as string[]).map((o) => ({ name: option(o) }));
                return { __typename: "IssueFieldMultiSelectValue", options, ...named };
            }
            return { __typename: "IssueFieldDateValue", value, ...named };
        }),
    });
    const links = (item: Item) =>
        item.blockedBy.map((b) => {
            const other = items.get(b);
            return { number: Number(b), state: other === undefined ? "OPEN" : state(other)[0] };
        });
    const ancestor = (id: string | null, level: number): Node | null => {
        const item = id === null ? undefined : items.get(id);
        if (item === undefined) return null;
        if (level === 3) return { number: number(item), state: state(item)[0] };
        return {
            number: number(item),
            state: state(item)[0],
            blockedBy: { nodes: links(item) },
            ...(level === 1 ? { issueFieldValues: fieldValues(item) } : {}),
            parent: ancestor(item.parent, level + 1),
        };
    };
    const children = new Map<string, Item[]>();
    for (const item of input.items) {
        if (item.parent !== null) children.set(item.parent, [...(children.get(item.parent) ?? []), item]);
    }
    const blocking = new Map<string, number>();
    for (const item of input.items) for (const b of item.blockedBy) blocking.set(b, (blocking.get(b) ?? 0) + 1);
    const issues = input.items.map((item) => {
        const [s, reason] = state(item);
        const subs = (children.get(item.id) ?? []).toSorted((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
        return {
            id: (item.ext?.["github"] as { nodeId?: string } | undefined)?.nodeId ?? item.id,
            number: number(item),
            title: item.title,
            state: s,
            stateReason: reason,
            url: item.url ?? "",
            status: { name: statusName.get(item.status) },
            issueType: item.type == null ? null : { name: typeName.get(item.type) },
            blockedBy: { totalCount: item.blockedBy.length, nodes: links(item) },
            blocking: { totalCount: blocking.get(item.id) ?? 0 },
            parent: ancestor(item.parent, 1),
            issueFieldValues: fieldValues(item),
            subIssues: {
                totalCount: subs.length,
                nodes: subs.map((c) => ({
                    number: number(c),
                    state: state(c)[0],
                    stateReason: state(c)[1],
                    status: { name: statusName.get(c.status) },
                })),
            },
        };
    });
    const workstreams = (fields.get("workstream")?.options ?? []).map((o) => o.name);
    return { taken: input.source.asOf, repo: input.source.name, workstreams, issues };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const input = JSON.parse(readFileSync(here("input.json"), "utf8")) as Input;
    const dir = mkdtempSync(join(tmpdir(), "issue-graph-parity-"));
    try {
        const snapshot = join(dir, "snapshot.json");
        writeFileSync(snapshot, JSON.stringify(toSnapshot(input)));
        const script = here("../../../.claude/skills/issue/issue_graph.py");
        const out = execFileSync("uv", ["run", "python", script, "--from", snapshot], {
            cwd: here("../../.."),
            encoding: "utf8",
        });
        writeFileSync(here("python-report.txt"), out.replace(/\r\n/g, "\n"));
        console.log("wrote fixtures/ogp/python-report.txt");
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
