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

/** A fake gh: answers each named query from the recording; `edit` may change a response first. */
export function fakeGh(edit: (op: string, data: Record<string, unknown>) => void = () => {}): Gh & { calls: string[] } {
    const calls: string[] = [];
    const gh = (args: readonly string[], input?: string): string => {
        if (args[0] === "repo") return "example-org/sample-app\n";
        expect(args).toEqual(["api", "graphql", "--input", "-"]);
        const { query, variables } = JSON.parse(input ?? "") as { query: string; variables: Record<string, unknown> };
        expect(query).not.toMatch(/\bmutation\b/);
        const op = /query (\w+)/.exec(query)?.[1] ?? "";
        calls.push(op);
        const hit = RECORDING.find((r) => r.op === op && r.after === (variables["after"] ?? null));
        if (hit === undefined) throw new Error(`The recording has no ${op} after ${String(variables["after"])}.`);
        const data = structuredClone(hit.response.data);
        edit(op, data);
        return JSON.stringify({ data });
    };
    return Object.assign(gh, { calls });
}
