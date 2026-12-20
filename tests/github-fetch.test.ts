// The GitHub fetch script (recipes/github/fetch.ts) against a fake `gh` that answers from
// tests/github/recording.json: real responses, recorded read-only on 2026-12-19 and trimmed to five
// issues, then edited for cases the live issues lack (a label, an issue with no status, a blocker in
// another repository, one gh can't read), and made up since (#7): the repository, the person, the
// titles, bodies, milestones and field options are invented, the shapes and ids GitHub's. Offline.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Failed, fetchInput, main, parseArgs, type Gh, type Options } from "../recipes/github/fetch.ts";
import { validateInput } from "../src/core/validate.ts";
import { readJson } from "./helpers.ts";

interface Recorded {
    op: string;
    after: string | null;
    response: { data: Record<string, unknown> };
}

const RECORDING = readJson("tests/github/recording.json") as Recorded[];
const NOW = new Date("2026-12-19T10:00:00.500Z");

/** A fake gh: answers each named query from the recording; `edit` may change a response first. */
function fakeGh(edit: (op: string, data: Record<string, unknown>) => void = () => {}): Gh & { calls: string[] } {
    const calls: string[] = [];
    const gh = (args: readonly string[], input?: string): string => {
        if (args[0] === "repo") return "example-org/sample-app\n";
        expect(args).toEqual(["api", "graphql", "--input", "-"]);
        const { query, variables } = JSON.parse(input ?? "") as { query: string; variables: Record<string, unknown> };
        expect(query).not.toMatch(/\bmutation\b/);
        const op = /query (\w+)/.exec(query)?.[1] ?? "";
        calls.push(op);
        let data: Record<string, unknown>;
        if (op === "Nodes") {
            const known = (RECORDING.find((r) => r.op === "Nodes")?.response.data["nodes"] ?? []) as { id: string }[];
            data = { nodes: (variables["ids"] as string[]).map((id) => known.find((n) => n?.id === id) ?? null) };
        } else {
            const hit = RECORDING.find((r) => r.op === op && r.after === (variables["after"] ?? null));
            if (hit === undefined) throw new Error(`The recording has no ${op} after ${String(variables["after"])}.`);
            data = structuredClone(hit.response.data);
        }
        edit(op, data);
        return JSON.stringify({ data });
    };
    return Object.assign(gh, { calls });
}

/** A gh whose every answer is GitHub refusing. */
const failingGh: Gh = () => JSON.stringify({ errors: [{ message: "Could not resolve to a Repository" }] });

const OPTIONS: Options = { out: "unused", notStartable: ["Draft"], maxDepth: 3, sortField: "Priority" };

describe("fetchInput", () => {
    const { input, counts } = fetchInput(fakeGh(), OPTIONS, NOW);
    const item = (id: string) => input.items.find((i) => i.id === id)!;

    it("builds a valid input@1", () => {
        const result = validateInput(input);
        expect(result.ok ? [] : result.problems).toEqual([]);
        expect(input.source).toEqual({
            kind: "github",
            name: "example-org/sample-app",
            url: "https://github.com/example-org/sample-app",
            asOf: "2026-12-19T10:00:00Z",
            producer: "issue-graph/recipes/github/fetch.ts",
            limits: { maxDepth: 8, maxChildren: 100, maxLinks: 50 },
        });
    });

    it("maps the native statuses to categories, and marks the not-startable ones", () => {
        expect(input.meta.statuses.map((s) => [s.id, s.category, s.startable ?? true])).toEqual([
            ["draft", "open", false],
            ["backlog", "open", true],
            ["todo", "open", true],
            ["in-progress", "active", true],
            ["in-review", "active", true],
            ["done", "closed", true],
            ["not-planned", "closed", true],
            ["duplicate", "closed", true],
        ]);
        expect(input.meta.statuses[0]?.ext).toEqual({ github: { id: "IS_kgAA" } });
    });

    it("keeps the fields' kinds and their options in order, and sets the profile", () => {
        expect(input.meta.fields?.map((f) => [f.id, f.kind])).toEqual([
            ["priority", "single"],
            ["start-date", "date"],
            ["target-date", "date"],
            ["component", "multi"],
            ["workstream", "single"],
        ]);
        expect(input.meta.fields?.[0]?.options?.map((o) => [o.id, o.color])).toEqual([
            ["high", "red"],
            ["medium", "yellow"],
            ["low", "green"],
        ]);
        expect(input.profile).toEqual({ maxDepth: 3, sortField: "priority" });
    });

    it("reads the issues across pages, with parents, ranks, blockers and field values", () => {
        expect(input.items.map((i) => i.id)).toEqual(["35", "61", "355", "356", "358", "example-org/other-repo#7"]);
        expect(item("358")).toMatchObject({
            key: "#358",
            status: "in-progress",
            type: "task",
            parent: "355",
            blockedBy: ["356", "example-org/other-repo#7"],
            fields: { component: ["repo"], "start-date": "2026-12-19" },
        });
        expect([item("356").rank, item("358").rank]).toEqual([0, 1]);
        expect(item("35")).toMatchObject({ labels: ["documentation"], assignees: ["avery-q"], milestone: "1" });
        expect(item("356").ext).toEqual({ github: { nodeId: expect.stringMatching(/^I_/) } });
    });

    it("infers a missing status from the issue's state and reason, and says so", () => {
        expect(item("61")).toMatchObject({ status: "not-planned", ext: { github: { statusInferred: true } } });
        expect(counts.inferredStatus).toBe(1);
    });

    it("adds issues in other repositories, without their labels or milestone, and drops unreadable ones", () => {
        expect(item("example-org/other-repo#7")).toMatchObject({
            key: "example-org/other-repo#7",
            labels: [],
            milestone: null,
            ext: { github: { repo: "example-org/other-repo" } },
        });
        expect(counts).toMatchObject({ open: 2, closed: 3, elsewhere: 1, unreadable: 1 });
    });

    it("names a user with an empty name by their login", () => {
        const gh = fakeGh((op, data) => {
            if (op !== "Users") return;
            const users = (data["repository"] as { assignableUsers: { nodes: { name: string | null }[] } })
                .assignableUsers;
            users.nodes[0]!.name = "";
        });
        const out = fetchInput(gh, { out: "x", notStartable: [] }, NOW);
        expect(out.input.meta.people).toEqual([{ id: "avery-q", name: "avery-q", url: "https://github.com/avery-q" }]);
        expect(validateInput(out.input).ok).toBe(true);
    });

    it("falls back to open and closed without native statuses", () => {
        const gh = fakeGh((op, data) => {
            if (op === "Repo") (data["repository"] as Record<string, unknown>)["planningStatuses"] = { nodes: [] };
        });
        const out = fetchInput(gh, { out: "x", notStartable: [] }, NOW);
        expect(out.input.meta.statuses.map((s) => s.id)).toEqual(["open", "closed"]);
        expect(out.input.items.map((i) => i.status)).toEqual(["closed", "closed", "open", "closed", "open", "closed"]);
        expect(validateInput(out.input).ok).toBe(true);
    });

    it("refuses an unknown status, a sort field that isn't a single select, and a truncated list", () => {
        expect(() => fetchInput(fakeGh(), { out: "x", notStartable: ["Someday"] }, NOW)).toThrow(
            /no status called "Someday". There are: Draft, Backlog/,
        );
        expect(() => fetchInput(fakeGh(), { out: "x", notStartable: [], sortField: "Component" }, NOW)).toThrow(
            /no single-select field called "Component". There are: Priority, Workstream/,
        );
        const truncated = fakeGh((op, data) => {
            if (op !== "Issues") return;
            const issues = (data["repository"] as { issues: { nodes: { labels: { totalCount: number } }[] } }).issues;
            issues.nodes[0]!.labels.totalCount = 101;
        });
        expect(() => fetchInput(truncated, { out: "x", notStartable: [] }, NOW)).toThrow(/has 101 labels/);
    });

    it("passes GitHub's errors on", () => {
        expect(() => fetchInput(failingGh, { repo: "a/b", out: "x", notStartable: [] }, NOW)).toThrow(Failed);
    });
});

describe("the command line", () => {
    const dirs: string[] = [];
    afterEach(() => {
        for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    it("parses its options", () => {
        const options = parseArgs(
            ["--repo", "o/n", "--not-startable", "Draft", "--not-startable", "Idea", "--max-depth", "3"],
            () => "",
        );
        expect(options).toMatchObject({ repo: "o/n", notStartable: ["Draft", "Idea"], maxDepth: 3 });
        expect(parseArgs(["--new-item-body", "f"], () => "## Goal\n")).toMatchObject({ newItemBody: "## Goal\n" });
        expect(parseArgs(["--help"], () => "")).toBe("help");
        expect(() => parseArgs(["--max-depth", "0"], () => "")).toThrow(/whole number/);
        expect(() => parseArgs(["--repo"], () => "")).toThrow(/needs a value/);
        expect(() => parseArgs(["--colour", "red"], () => "")).toThrow(/Unknown option/);
    });

    it("writes a valid file and prints counts only, never titles or bodies", () => {
        const dir = mkdtempSync(join(tmpdir(), "issue-graph-"));
        dirs.push(dir);
        const out = join(dir, "input.json");
        const printed: string[] = [];
        vi.spyOn(console, "log").mockImplementation((line: string) => printed.push(line));
        vi.spyOn(console, "error").mockImplementation((line: string) => printed.push(line));
        const code = main(["--out", out, "--not-startable", "Draft"], fakeGh(), NOW);
        expect(code).toBe(0);
        const written = JSON.parse(readFileSync(out, "utf8")) as unknown;
        expect(validateInput(written).ok).toBe(true);
        const text = printed.join("\n");
        expect(text).toMatch(/5 issues \(2 open, 3 closed\), plus 1 from other repositories/);
        expect(text).toMatch(/1 person, /);
        expect(text).toMatch(/1 issue had no status/);
        expect(text).toMatch(/1 linked issue gh can't read/);
        for (const i of (written as { items: { title: string }[] }).items) expect(text).not.toContain(i.title);
    });

    it("says what's wrong in one line, with no stack", () => {
        const printed: string[] = [];
        vi.spyOn(console, "error").mockImplementation((line: string) => printed.push(line));
        expect(main(["--sort-field", "Nope"], fakeGh(), NOW)).toBe(1);
        expect(printed).toEqual([expect.stringMatching(/^--sort-field: no single-select field called "Nope"/)]);
        expect(main(["--bogus", "x"], fakeGh(), NOW)).toBe(2);
    });
});
