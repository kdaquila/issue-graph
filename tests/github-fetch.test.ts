// The GitHub fetch script (recipes/github/fetch.ts) against a fake `gh` that answers from
// tests/github/recording.json: real responses, recorded read-only on 2026-12-19 and trimmed to five
// issues, then edited for cases the live issues lack (a label, an issue with no status, blockers in
// other repositories, kept as text since #24), and made up since (#7): the repository, the person,
// the titles, bodies, milestones and field options are invented, the shapes and ids GitHub's. Offline.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cantRun, Failed, fetchInput, main, parseArgs, type Gh, whyFailed } from "../recipes/github/fetch.ts";
import type { StatusNode } from "../recipes/github/queries.ts";
import type { Status } from "../schema/input.ts";
import { validateInput } from "../src/core/validate.ts";
import { fakeGh, ISSUES, type RecordedIssue } from "./fake-gh.ts";

const NOW = new Date("2026-12-19T10:00:00.500Z");

/** A reference to an issue in another repository. */
const elsewhere = (n: number) => ({
    id: `I_far${n}`,
    number: n,
    url: `https://github.com/example-org/far/issues/${n}`,
    repository: { nameWithOwner: "example-org/far" },
});

/** The names of GitHub's statuses that one of the input's stands for. */
const named = (s: Status) => (s.ext!["github"] as { statuses: { name: string }[] }).statuses.map((n) => n.name);

/** A gh whose every answer is GitHub refusing. */
const failingGh: Gh = () => JSON.stringify({ errors: [{ message: "Could not resolve to a Repository" }] });

describe("fetchInput", async () => {
    const { input, counts } = await fetchInput(fakeGh(), {}, NOW);
    const item = (id: string) => input.items.find((i) => i.id === id)!;

    it("builds a valid input@2", () => {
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
        expect(input.schema).toBe("issue-graph/input@2.1");
    });

    it("groups GitHub's default statuses into the app's four, and keeps what each stands for", () => {
        expect(input.meta.statuses.map((s) => [s.id, s.name, s.category, named(s)])).toEqual([
            ["todo", "Todo", "open", ["Draft", "Backlog", "Todo"]],
            ["in-progress", "In Progress", "active", ["In progress", "In review"]],
            ["done", "Done", "closed", ["Done"]],
            ["cancelled", "Cancelled", "closed", ["Not planned", "Duplicate"]],
        ]);
    });

    it("leaves any other status as it is, one with a default's name in another category too", async () => {
        const gh = fakeGh((op, data) => {
            if (op === "Repo") {
                const statuses = (data["repository"] as { planningStatuses: { nodes: StatusNode[] } }).planningStatuses;
                const add = (id: string, name: string, key: string, state: string) =>
                    statuses.nodes.push({ id, name, category: { key, state, stateReason: null } } as StatusNode);
                add("IS_blocked", "Blocked", "started", "OPEN");
                add("IS_done", "Done", "started", "OPEN");
            }
            if (op === "Issues") {
                const issues = (data["repository"] as { issues: { nodes: RecordedIssue[] } }).issues.nodes;
                for (const i of issues) if (i.number === 358) i.status = { id: "IS_blocked", name: "Blocked" };
            }
        });
        const out = await fetchInput(gh, {}, NOW);
        expect(out.input.meta.statuses.slice(4).map((s) => [s.id, s.name, s.category])).toEqual([
            ["blocked", "Blocked", "active"],
            ["done-2", "Done", "active"],
        ]);
        expect(out.input.items.find((i) => i.id === "358")?.status).toBe("blocked");
        expect(validateInput(out.input).ok).toBe(true);
    });

    it("keeps the fields' kinds and their options in order, and writes no profile", () => {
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
        expect("profile" in input).toBe(false);
    });

    it("reads the issues across pages, with parents, ranks, blockers and field values", () => {
        expect(input.items.map((i) => i.id)).toEqual(["35", "61", "355", "356", "358"]);
        expect(item("358")).toMatchObject({
            key: "#358",
            status: "in-progress",
            type: "task",
            parent: "355",
            blockedBy: ["356"],
            fields: { component: ["repo"], "start-date": "2026-12-19" },
        });
        expect([item("356").rank, item("358").rank]).toEqual([0, 1]);
        expect(item("35")).toMatchObject({ labels: ["documentation"], assignees: ["avery-q"], milestone: "1" });
        expect(item("356").ext).toEqual({ github: { nodeId: expect.stringMatching(/^I_/), status: "Done" } });
    });

    it("infers a missing status from the issue's state and reason, and says so", () => {
        expect(item("61")).toMatchObject({ status: "cancelled", ext: { github: { statusInferred: true } } });
        expect(counts.inferredStatus).toBe(1);
    });

    it("fetches no issue from another repository, and keeps the links to them as text (#24)", () => {
        expect(input.items.every((i) => i.key === `#${i.id}`)).toBe(true);
        expect(input.items.flatMap((i) => [i.parent, ...i.blockedBy]).filter((x) => x !== null)).toEqual(
            expect.arrayContaining(["355", "356"]),
        );
        expect(item("358").external).toEqual([
            {
                rel: "blockedBy",
                key: "example-org/other-repo#7",
                url: "https://github.com/example-org/other-repo/issues/7",
            },
            { rel: "blockedBy", key: "example-org/private-repo#9" },
        ]);
        expect(input.items.filter((i) => i.external !== undefined).map((i) => i.id)).toEqual(["358"]);
        expect(counts).toMatchObject({ open: 2, closed: 3, external: 2 });
    });

    it("keeps a parent and sub-issues in another repository as text, the item at the top level", async () => {
        const gh = fakeGh((op, data) => {
            if (op !== "Issues") return;
            const issues = (data["repository"] as { issues: { nodes: Record<string, unknown>[] } }).issues;
            for (const issue of issues.nodes) {
                if (issue["number"] === 355) issue["parent"] = elsewhere(1);
                if (issue["number"] === 355) {
                    const subs = issue["subIssues"] as { totalCount: number; nodes: unknown[] };
                    subs.nodes.unshift(elsewhere(2));
                    subs.totalCount++;
                }
            }
        });
        const out = await fetchInput(gh, {}, NOW);
        expect(validateInput(out.input).ok).toBe(true);
        const parent = out.input.items.find((i) => i.id === "355")!;
        expect(parent.parent).toBeNull();
        expect(parent.external?.map((x) => [x.rel, x.key])).toEqual([
            ["parent", "example-org/far#1"],
            ["child", "example-org/far#2"],
        ]);
        // The sub-issues' ranks count only the repository's own.
        const rank = (id: string) => out.input.items.find((i) => i.id === id)!.rank;
        expect([rank("356"), rank("358")]).toEqual([0, 1]);
        expect(out.input.items.map((i) => i.id)).toEqual(["35", "61", "355", "356", "358"]);
    });

    it("names a user with an empty name by their login", async () => {
        const gh = fakeGh((op, data) => {
            if (op !== "Users") return;
            const users = (data["repository"] as { assignableUsers: { nodes: { name: string | null }[] } })
                .assignableUsers;
            users.nodes[0]!.name = "";
        });
        const out = await fetchInput(gh, {}, NOW);
        expect(out.input.meta.people).toEqual([{ id: "avery-q", name: "avery-q", url: "https://github.com/avery-q" }]);
        expect(validateInput(out.input).ok).toBe(true);
    });

    it("falls back to open and closed without native statuses", async () => {
        const gh = fakeGh((op, data) => {
            if (op === "Repo") (data["repository"] as Record<string, unknown>)["planningStatuses"] = { nodes: [] };
        });
        const out = await fetchInput(gh, {}, NOW);
        expect(out.input.meta.statuses.map((s) => s.id)).toEqual(["open", "closed"]);
        expect(out.input.items.map((i) => i.status)).toEqual(["closed", "closed", "open", "closed", "open"]);
        expect(validateInput(out.input).ok).toBe(true);
    });

    it("refuses a truncated list", async () => {
        const truncated = fakeGh((op, data) => {
            if (op !== "Issues") return;
            const issues = (data["repository"] as { issues: { nodes: { labels: { totalCount: number } }[] } }).issues;
            issues.nodes[0]!.labels.totalCount = 101;
        });
        await expect(fetchInput(truncated, {}, NOW)).rejects.toThrow(/has 101 labels/);
    });

    it("passes GitHub's errors on", async () => {
        await expect(fetchInput(failingGh, { repo: "a/b" }, NOW)).rejects.toThrow(Failed);
    });
});

/** A repository of `n` issues, copies of one of the recording's. */
const many = (n: number): RecordedIssue[] =>
    Array.from({ length: n }, (_, k) => ({
        ...structuredClone(ISSUES.find((i) => i.number === 355)!),
        id: `I_${k + 1}`,
        number: k + 1,
        parent: null,
        subIssues: { totalCount: 0, nodes: [] },
        blockedBy: { totalCount: 0, nodes: [] },
    }));
const numbers = (n: number) => Array.from({ length: n }, (_, k) => String(k + 1));
const pages = (gh: { calls: string[] }) => gh.calls.filter((op) => op === "Issues").length;
const read = async (gh: Gh) => (await fetchInput(gh, {}, NOW)).input.items.map((i) => i.id);

describe("reading the issues' pages side by side", () => {
    it.each([
        [0, 1],
        [1, 1],
        [25, 1],
        [26, 2],
        [100, 4],
        [101, 5],
        [230, 10],
    ])("%i issues in %i pages, each once", async (n, expected) => {
        const gh = fakeGh(undefined, many(n));
        expect(await read(gh)).toEqual(numbers(n));
        expect(pages(gh)).toBe(expected);
    });

    it("several at once but never more than eight, whatever order they answer in", async () => {
        const answers = fakeGh(undefined, many(900));
        let running = 0;
        let most = 0;
        let turn = 0;
        const gh: Gh = async (args, input) => {
            most = Math.max(most, ++running);
            // The pages are slow, as the real ones are beside the list.
            const slow = input?.includes("query Issues(") === true ? 40 : 0;
            await new Promise((done) => setTimeout(done, slow + ((turn++ * 7) % 5)));
            running--;
            return answers(args, input);
        };
        expect(await read(gh)).toEqual(numbers(900));
        expect(most).toBe(8);
    });

    it("gives what's left, each once, when an issue is deleted while they're read", async () => {
        const issues = many(120);
        const gh = fakeGh((op) => {
            // Listed, then gone before its page is read, so the first page ends with the second's first.
            if (op === "IssueList" && issues[2]?.id === "I_3") issues.splice(2, 1);
        }, issues);
        const slow: Gh = async (args, input) => {
            if (input?.includes("query Issues(") === true) await new Promise((done) => setTimeout(done, 5));
            return gh(args, input);
        };
        expect(await read(slow)).toEqual(numbers(120).filter((n) => n !== "3"));
    });

    it("reads them again in turn when a page misses one listed", async () => {
        let missed = false;
        const gh = fakeGh((op, data) => {
            if (op !== "Issues" || missed) return;
            missed = true;
            (data["repository"] as { issues: { nodes: unknown[] } }).issues.nodes.pop();
        }, many(120));
        expect(await read(gh)).toEqual(numbers(120));
        expect(pages(gh)).toBe(10);
    });

    it("stops at the first failure, with its reason, and asks for nothing more", async () => {
        const answers = fakeGh(undefined, many(900));
        let asked = 0;
        const gh: Gh = async (args, input) => {
            asked++;
            await new Promise((done) => setTimeout(done, 1));
            if (input?.includes('"after":"after I_100"') === true && input.includes("query Issues("))
                throw new Failed("GitHub can't be reached.");
            return answers(args, input);
        };
        await expect(read(gh)).rejects.toThrow(/^GitHub can't be reached\.$/);
        const then = asked;
        await new Promise((done) => setTimeout(done, 30));
        expect(asked).toBe(then);
        expect(then).toBeLessThan(20);
    });
});

/** Reads the issues, and gives each count said, as `[read, total]`. */
const counts = async (gh: Gh) => {
    const said: [number, number][] = [];
    await fetchInput(gh, {}, NOW, (at) => said.push([at.read, at.total]));
    return said;
};

describe("how far the reading has got (#163)", () => {
    it("says each page's count against the total, up to it", async () => {
        const said = await counts(fakeGh(undefined, many(60)));
        expect(said.every(([, total]) => total === 60)).toBe(true);
        const reads = said.map(([n]) => n);
        expect(reads).toEqual([...new Set(reads)].toSorted((a, b) => a - b));
        expect(reads.at(-1)).toBe(60);
    });

    it("waits for the total before it says anything", async () => {
        const answers = fakeGh(undefined, many(20));
        const gh: Gh = async (args, input) => {
            if (input?.includes("query IssueList(") === true) await new Promise((done) => setTimeout(done, 20));
            return answers(args, input);
        };
        expect(await counts(gh)).toEqual([[20, 20]]);
    });

    it("never goes back while issues are read again, nor past the total", async () => {
        let missed = false;
        const gh = fakeGh((op, data) => {
            const { issues } = data["repository"] as { issues?: { nodes: unknown[]; totalCount: number } };
            // Added since the count was taken.
            if (op === "IssueList") issues!.totalCount = 110;
            if (op !== "Issues" || missed) return;
            missed = true;
            issues!.nodes.pop();
        }, many(120));
        const reads = (await counts(gh)).map(([n]) => n);
        expect(reads).toEqual([...new Set(reads)].toSorted((a, b) => a - b));
        expect(reads.at(-1)).toBe(110);
    });

    it("says nothing of a repository with no issues", async () => {
        expect(await counts(fakeGh(undefined, []))).toEqual([]);
    });
});

describe("two failures at once", () => {
    it("gives the first one's reason, without waiting for the calls still running", async () => {
        const answers = fakeGh();
        const gh: Gh = async (args, input) => {
            if (input?.includes("query Issues(") === true) {
                await new Promise((done) => setTimeout(done, 5));
                throw new Failed("The first.");
            }
            if (input?.includes("query Labels(") === true) {
                await new Promise((done) => setTimeout(done, 20));
                throw new Failed("The second.");
            }
            // The list of issues never answers.
            if (input?.includes("query IssueList(") === true) await new Promise(() => {});
            return answers(args, input);
        };
        await expect(fetchInput(gh, {}, NOW)).rejects.toThrow(/^The first\.$/);
    });
});

describe("why gh failed, in plain words (#140)", () => {
    // What gh 2.107.0 wrote and its exit codes, seen on 2026-12-23.
    it.each([
        [4, "To get started with GitHub CLI, please run:  gh auth login", /isn't signed in.*gh auth login/],
        [1, "gh: Bad credentials (HTTP 401)", /isn't signed in/],
        [1, 'Post "https://api.github.com/graphql": dial tcp: lookup api.github.com: no such host', /can't be reached/],
        [1, "error connecting to api.github.com\ncheck your internet connection", /can't be reached/],
        [1, "gh: Could not resolve to a Repository with the name 'a/b'.", /no such repository/],
        [1, "gh: API rate limit exceeded", /^gh failed: API rate limit exceeded$/],
        [2, "", /^gh failed: it stopped with 2$/],
    ])("exit %i, %s", (code, stderr, said) => {
        expect(whyFailed(code, stderr)).toMatch(said);
    });

    it("says when gh isn't installed", () => {
        expect(cantRun({ code: "ENOENT", message: "spawn gh ENOENT" })).toMatch(/isn't installed/);
        expect(cantRun({ code: "EACCES", message: "spawn gh EACCES" })).toMatch(/can't be run \(spawn gh EACCES\)/);
    });

    it("never quotes an answer that isn't JSON", async () => {
        await expect(fetchInput(() => "<html>secret", { repo: "a/b" }, NOW)).rejects.toThrow(
            /^GitHub's answer wasn't JSON\.$/,
        );
    });
});

describe("the command line", () => {
    const dirs: string[] = [];
    afterEach(() => {
        for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    it("parses its options", () => {
        expect(parseArgs(["--repo", "o/n", "--out", "x.json"])).toMatchObject({ repo: "o/n" });
        expect(() => parseArgs(["--new-item-body", "f"])).toThrow(/Unknown option/);
        expect(parseArgs(["--help"])).toBe("help");
        expect(() => parseArgs(["--repo"])).toThrow(/needs a value/);
        expect(() => parseArgs(["--colour", "red"])).toThrow(/Unknown option/);
    });

    it.each(["--not-startable", "--sort-field", "--max-depth"])("refuses the retired %s", (flag) => {
        expect(() => parseArgs([flag, "x"])).toThrow(/Unknown option/);
    });

    it("writes a valid file and prints counts only, never titles or bodies", async () => {
        const dir = mkdtempSync(join(tmpdir(), "issue-graph-"));
        dirs.push(dir);
        const out = join(dir, "input.json");
        const printed: string[] = [];
        vi.spyOn(console, "log").mockImplementation((line: string) => printed.push(line));
        vi.spyOn(console, "error").mockImplementation((line: string) => printed.push(line));
        const code = await main(["--out", out], fakeGh(), NOW);
        expect(code).toBe(0);
        const written = JSON.parse(readFileSync(out, "utf8")) as unknown;
        expect(validateInput(written).ok).toBe(true);
        const text = printed.join("\n");
        expect(text).toMatch(/5 issues \(2 open, 3 closed\);/);
        expect(text).not.toMatch(/from other repositories/);
        expect(text).toMatch(/1 person, /);
        expect(text).toMatch(/1 issue had no status/);
        expect(text).toMatch(/2 links to issues in other repositories kept as text/);
        for (const i of (written as { items: { title: string }[] }).items) expect(text).not.toContain(i.title);
    });

    it("says what's wrong in one line, with no stack", async () => {
        const printed: string[] = [];
        vi.spyOn(console, "error").mockImplementation((line: string) => printed.push(line));
        expect(await main(["--repo", "a/b"], failingGh, NOW)).toBe(1);
        expect(printed).toEqual(["GitHub has no such repository, or this gh login can't see it."]);
        expect(await main(["--bogus", "x"], fakeGh(), NOW)).toBe(2);
    });
});
