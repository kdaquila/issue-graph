// A fake `gh` that answers the recipe's queries from tests/github/recording.json
// (tests/github-fetch.test.ts says where that comes from), for the recipe's tests and the server's.
import { expect } from "vitest";
import type { Gh } from "../recipes/github/fetch.ts";
import { readJson } from "./helpers.ts";

interface Recorded {
    op: string;
    after: string | null;
    response: { data: Record<string, unknown> };
}

const RECORDING = readJson("tests/github/recording.json") as Recorded[];

/** An issue as the recording has it. */
export type RecordedIssue = { id: string; number: number } & Record<string, unknown>;

/** The recording's issues, whichever page they were recorded on. */
export const ISSUES = RECORDING.filter((r) => r.op === "Issues").flatMap(
    (r) => (r.response.data["repository"] as { issues: { nodes: RecordedIssue[] } }).issues.nodes,
);

/** One page of `issues` as GitHub gives it, for either query: `first` is the query's own, `after` a cursor. */
function pageOf(issues: readonly RecordedIssue[], query: string, after: unknown): Record<string, unknown> {
    const from = after === null ? 0 : issues.findIndex((i) => cursorOf(i) === after) + 1;
    const first = Number(/issues\(first: (\d+)/.exec(query)?.[1]);
    const nodes = issues.slice(from, from + first);
    const last = nodes.at(-1);
    return {
        pageInfo: { hasNextPage: from + first < issues.length, endCursor: last === undefined ? null : cursorOf(last) },
        ...(query.includes("edges {")
            ? { totalCount: issues.length, edges: nodes.map((i) => ({ cursor: cursorOf(i), node: { id: i.id } })) }
            : { nodes: structuredClone(nodes) }),
    };
}
const cursorOf = (i: RecordedIssue) => `after ${i.id}`;

const repository = (nameWithOwner: string, open: number, all: number, isArchived = false) => ({
    nameWithOwner,
    isArchived,
    open: { totalCount: open },
    all: { totalCount: all },
});

/**
 * A fake gh: answers each named query from the recording; `edit` may change a response first, and
 * `issues` are the repository's, if not the recording's.
 */
export function fakeGh(
    edit: (op: string, data: Record<string, unknown>) => void = () => {},
    issues: readonly RecordedIssue[] = ISSUES,
): Gh & { calls: string[] } {
    const calls: string[] = [];
    const gh = (args: readonly string[], input?: string): string => {
        if (args[0] === "repo") return "example-org/sample-app\n";
        expect(args).toEqual(["api", "graphql", "--input", "-"]);
        const { query, variables } = JSON.parse(input ?? "") as { query: string; variables: Record<string, unknown> };
        expect(query).not.toMatch(/\bmutation\b/);
        const op = /query (\w+)/.exec(query)?.[1] ?? "";
        calls.push(op);
        if (op === "Issues" || op === "IssueList") {
            const data = { repository: { issues: pageOf(issues, query, variables["after"] ?? null) } };
            edit(op, data);
            return JSON.stringify({ data });
        }
        if (op === "Repositories") {
            const second = variables["after"] === "page2";
            const data = {
                viewer: {
                    repositories: {
                        pageInfo: { hasNextPage: !second, endCursor: second ? null : "page2" },
                        nodes: second
                            ? [repository("example-org/old", 3, 9, true)]
                            : [repository("example-org/sample-app", 2, 5), repository("example-org/empty", 0, 0)],
                    },
                },
            };
            edit(op, data);
            return JSON.stringify({ data });
        }
        const hit = RECORDING.find((r) => r.op === op && r.after === (variables["after"] ?? null));
        if (hit === undefined) throw new Error(`The recording has no ${op} after ${String(variables["after"])}.`);
        const data = structuredClone(hit.response.data);
        edit(op, data);
        return JSON.stringify({ data });
    };
    return Object.assign(gh, { calls });
}
