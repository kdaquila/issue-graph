// Session plans (#1): the pure changes (src/plan/plan.ts), the `plan` command line on real files in a
// temporary folder (src/plan/cli.ts), and the server's read-only plans (src/plan/serve.ts).
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { run } from "../src/cli/main.ts";
import { analyse } from "../src/core/analyse.ts";
import { validateInput } from "../src/core/validate.ts";
import { PLANS_DIR, runPlan, type PlanEnv } from "../src/plan/cli.ts";
import {
    addStep,
    checkPlan,
    findStatus,
    newPlan,
    parseLink,
    planFileName,
    planInfo,
    sessionStamp,
    setStatus,
    slug,
    standing,
} from "../src/plan/plan.ts";
import { listPlans, servePlans } from "../src/plan/serve.ts";

const T0 = new Date("2026-12-19T14:32:00Z");

describe("the plan's pieces", () => {
    it("names a file from its issue's key, else a slug of its title", () => {
        const issue = parseLink("issue", "https://github.com/o/r/issues/397") ?? undefined;
        expect(planFileName("Anything", "20261219-1432", issue)).toBe("397-20261219-1432.json");
        expect(planFileName("Prototype login: the first cut!", "s1")).toBe("prototype-login-the-first-cut-s1.json");
        expect(planFileName("x", "s", { rel: "issue", label: "PROJ-12", url: "u" })).toBe("proj-12-s.json");
        expect(slug("A very long title that keeps going well past the limit of forty")).toBe(
            "a-very-long-title-that-keeps-going-well",
        );
        expect(sessionStamp(T0)).toBe("20261219-1432");
    });

    it("reads links as label=url or a bare URL", () => {
        expect(parseLink("issue", "#1=https://x/1")).toEqual({ rel: "issue", label: "#1", url: "https://x/1" });
        expect(parseLink("pr", "https://github.com/o/r/pull/12")).toEqual({
            rel: "pr",
            label: "PR #12",
            url: "https://github.com/o/r/pull/12",
        });
        // A URL's own `=` isn't a label's.
        expect(parseLink("issue", "https://jira.example/browse?id=PROJ-3")?.url).toBe(
            "https://jira.example/browse?id=PROJ-3",
        );
        expect(parseLink("pr", " ")).toBeNull();
    });

    it("knows the tracker's eight statuses by id or name, and no Blocked", () => {
        expect(findStatus("In progress")?.id).toBe("in-progress");
        expect(findStatus("in_review")?.id).toBe("in-review");
        expect(findStatus("NOT PLANNED")?.id).toBe("not-planned");
        expect(findStatus("Blocked")).toBeUndefined();
    });

    it("is a valid input@2.0, its statuses plain labels with only a category", () => {
        let plan = newPlan({ title: "P", name: "p", now: T0 });
        expect(validateInput(plan).ok).toBe(true);
        expect(planInfo(plan)).toEqual({ title: "P", createdAt: T0.toISOString(), links: [] });
        for (const [id, status] of [
            ["a", "Draft"],
            ["b", "Backlog"],
            ["c", "Todo"],
        ] as const) {
            const r = addStep(plan, { id, title: id, status });
            if (!r.ok) throw new Error("refused");
            plan = r.plan;
        }
        expect(plan.meta.statuses.map((s) => Object.keys(s).toSorted())).toEqual(
            Array.from({ length: 8 }, () => ["category", "id", "name"]),
        );
        expect(standing(plan)).toBe("3 steps: 1 Draft, 1 Backlog, 1 Todo.");
    });

    it("refuses an unknown status or step, and a plan with a cycle", () => {
        const plan = newPlan({ title: "P", name: "p", now: T0 });
        expect(addStep(plan, { id: "a", title: "A", status: "Blocked" }).ok).toBe(false);
        expect(setStatus(plan, ["nope"], "Done").ok).toBe(false);
        const looped: Input = {
            ...plan,
            items: [
                { id: "a", title: "A", status: "todo", parent: null, blockedBy: ["b"] },
                { id: "b", title: "B", status: "todo", parent: null, blockedBy: ["a"] },
            ],
        };
        expect(checkPlan(looped).map((p) => p.message)).toEqual([expect.stringMatching(/wait on each other/)]);
        expect(checkPlan({ ...plan, source: { ...plan.source, kind: "github" } })).toHaveLength(1);
    });
});

describe("issue-graph plan", () => {
    let dir: string;
    let clock: Date;
    let env: PlanEnv;
    const plan = (...args: string[]) => runPlan(args, env);
    const read = (file: string) => JSON.parse(readFileSync(join(dir, file), "utf8")) as Input;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "ig-plan-"));
        clock = T0;
        env = { now: () => clock, cwd: dir, lockWaitMs: 200 };
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it("starts a plan in the folder --dir names, named from its issue, and writes nothing else", () => {
        const init = [
            "init",
            "--title",
            "Session plans",
            "--issue",
            "https://github.com/o/r/issues/1",
            "--dir",
            "plans",
        ];
        const got = plan(...init);
        expect(got.code).toBe(0);
        expect(got.out).toBe(join(dir, "plans", "1-20261219-1432.json"));
        expect(readdirSync(dir)).toEqual(["plans"]);
        expect(readdirSync(join(dir, "plans"))).toEqual(["1-20261219-1432.json"]);
        const doc = read("plans/1-20261219-1432.json");
        expect(doc.source).toMatchObject({ kind: "plan", name: "1-20261219-1432", asOf: T0.toISOString() });
        expect(planInfo(doc)?.links).toEqual([{ rel: "issue", label: "#1", url: "https://github.com/o/r/issues/1" }]);
        // Never over a plan already there.
        const again = plan(...init);
        expect(again.code).toBe(1);
        expect(again.out).toMatch(/never overwritten/);
    });

    it("names a plan with no issue from its title and session, and runs through the main command", () => {
        const got = run(["plan", "init", join(dir, "p.json"), "--title", "Prototype login"]);
        expect(got.code).toBe(0);
        expect(plan("init", "--title", "Prototype login", "--session", "abc", "--dir", "plans").out).toBe(
            join(dir, "plans", "prototype-login-abc.json"),
        );
        // With no --dir, beside the app (its git-ignored .data/), never in the folder it's run from.
        expect(PLANS_DIR).toBe(join(fileURLToPath(new URL("..", import.meta.url)), ".data", "plans"));
        expect(plan("init").code).toBe(2);
    });

    it("builds six steps on two parallel branches, and marks them as the work goes", () => {
        expect(plan("init", "p.json", "--title", "Sample").code).toBe(0);
        const steps: string[][] = [
            ["design", "--title", "Design the thing"],
            ["api", "--title", "Build the API", "--after", "design"],
            ["api-tests", "--title", "Test the API", "--after", "api"],
            ["ui", "--title", "Build the UI", "--after", "design"],
            ["ui-tests", "--title", "Test the UI", "--after", "ui"],
            ["ship", "--title", "Ship it", "--after", "api-tests,ui-tests"],
        ];
        for (const s of steps) expect(plan("add", "p.json", ...s).code).toBe(0);
        expect(analyse(read("p.json")).critical.length).toBe(4);

        clock = new Date("2026-12-19T14:40:00Z");
        expect(plan("status", "p.json", "design", "Done").out).toMatch(/"design" Done\. 6 steps: 5 Todo, 1 Done\.$/);
        expect(plan("status", "p.json", "api,ui", "In", "progress").out).toMatch(
            /6 steps: 3 Todo, 2 In progress, 1 Done\.$/,
        );
        expect(read("p.json").source.asOf).toBe("2026-12-19T14:40:00.000Z");

        expect(plan("note", "p.json", "api", "First", "note").code).toBe(0);
        expect(plan("note", "p.json", "api", "Second note").code).toBe(0);
        expect(read("p.json").items.find((i) => i.id === "api")?.body).toBe("First note\n\nSecond note");

        // Sub-steps, and moving one back to the top.
        expect(plan("add", "p.json", "api-db", "--title", "The schema", "--under", "api").code).toBe(0);
        expect(read("p.json").items.find((i) => i.id === "api-db")?.parent).toBe("api");
        expect(plan("edit", "p.json", "api-db", "--top", "--title", "Schema").code).toBe(0);
        expect(read("p.json").items.find((i) => i.id === "api-db")).toMatchObject({ parent: null, title: "Schema" });

        expect(plan("show", "p.json").out).toMatch(/^Sample \(updated .*\n- design \[Done\] Design the thing\n/);
        expect(run(["validate", join(dir, "p.json")]).out).toMatch(/valid input@2\.0 from p, .*: 7 items, 8 statuses/);
    });

    it("links an issue and a PR, the latest of each kind kept", () => {
        plan("init", "p.json", "--title", "Sample");
        expect(plan("link", "p.json", "--pr", "https://x/pull/3").code).toBe(0);
        expect(plan("link", "p.json", "--issue", "#9=https://x/issues/9", "--pr", "https://x/pull/4").code).toBe(0);
        expect(planInfo(read("p.json"))?.links).toEqual([
            { rel: "issue", label: "#9", url: "https://x/issues/9" },
            { rel: "pr", label: "PR #4", url: "https://x/pull/4" },
        ]);
    });

    it("refuses a broken write and leaves the last good file as it was", () => {
        plan("init", "p.json", "--title", "Sample");
        plan("add", "p.json", "a", "--title", "A");
        plan("add", "p.json", "b", "--title", "B", "--after", "a");
        const before = readFileSync(join(dir, "p.json"), "utf8");
        for (const [args, said] of [
            [["edit", "p.json", "a", "--after", "b"], /wait on each other/],
            [["add", "p.json", "c", "--title", "C", "--after", "zz"], /no such step/],
            [["add", "p.json", "a", "--title", "Again"], /already a step "a"/],
            [["status", "p.json", "a", "Blocked"], /isn't a status/],
            [["add", "p.json", "d", "--title", " "], /needs a title/],
        ] as const) {
            const got = plan(...args);
            expect(got.code).toBe(1);
            expect(got.out).toMatch(/refused, 1 problem; the file is unchanged/);
            expect(got.out).toMatch(said);
        }
        expect(readFileSync(join(dir, "p.json"), "utf8")).toBe(before);
        // A file that isn't a plan is never changed either.
        writeFileSync(join(dir, "other.json"), readFileSync(join(process.cwd(), "fixtures/other/input.json")));
        expect(plan("add", "other.json", "x", "--title", "X").out).toMatch(/not a plan/);
    });

    it("waits for another command's lock, and takes over a stale one", () => {
        plan("init", "p.json", "--title", "Sample");
        const lock = join(dir, "p.json.lock");
        writeFileSync(lock, "");
        const held = plan("add", "p.json", "a", "--title", "A");
        expect(held.code).toBe(1);
        expect(held.out).toMatch(/another plan command holds p\.json\.lock/);
        const old = new Date(Date.now() - 60_000);
        utimesSync(lock, old, old);
        expect(plan("add", "p.json", "a", "--title", "A").code).toBe(0);
        expect(existsSync(lock)).toBe(false);
    });

    it("prints its usage for anything else", () => {
        expect(plan().code).toBe(2);
        expect(plan("frobnicate").out).toMatch(/^Usage: issue-graph plan init/);
        expect(plan("add", "p.json", "a", "--colour", "red").code).toBe(2);
    });
});

describe("the server's plans", () => {
    let dir: string;
    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "ig-serve-"));
        writeFileSync(join(dir, "old.json"), '{"a":1}');
        writeFileSync(join(dir, "new.json"), '{"b":2}');
        writeFileSync(join(dir, "notes.txt"), "not a plan");
        const old = new Date("2026-12-19T10:00:00Z");
        utimesSync(join(dir, "old.json"), old, old);
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    /** Runs the middleware on one request; what it answered, or "next" if it passed it on. */
    async function ask(url: string, method = "GET"): Promise<{ status: number; body: string } | "next"> {
        return new Promise((done) => {
            const res = {
                statusCode: 200,
                setHeader() {},
                end(body?: string | Buffer) {
                    done({ status: this.statusCode, body: body === undefined ? "" : String(body) });
                },
            };
            servePlans(dir)({ url, method } as IncomingMessage, res as unknown as ServerResponse, () => done("next"));
        });
    }

    it("lists the plan files, newest first", async () => {
        expect((await listPlans(dir)).map((p) => p.file)).toEqual(["new.json", "old.json"]);
        const got = await ask("/data/plans/?t=1");
        expect(got).not.toBe("next");
        if (got === "next") return;
        expect(JSON.parse(got.body).plans.map((p: { file: string }) => p.file)).toEqual(["new.json", "old.json"]);
        expect(await listPlans(join(dir, "nowhere"))).toEqual([]);
    });

    it("serves a plan as it is now, and nothing outside the folder", async () => {
        expect(await ask("/data/plans/old.json")).toEqual({ status: 200, body: '{"a":1}' });
        writeFileSync(join(dir, "old.json"), '{"a":2}');
        expect(await ask("/data/plans/old.json")).toEqual({ status: 200, body: '{"a":2}' });
        for (const url of ["/data/plans/..%2Fsecret.json", "/data/plans/notes.txt", "/data/plans/%E0%A4%A"])
            expect(await ask(url)).toMatchObject({ status: 404 });
        expect(await ask("/data/plans/old.json", "POST")).toMatchObject({ status: 405 });
        expect(await ask("/data/input.json")).toBe("next");
    });
});
