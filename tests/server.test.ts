// The local server's own requests (src/server/, #140) over real HTTP, its GitHub source on a fake
// `gh`: a first visit, stale and fresh snapshots, a shared fetch, each failure, and what's refused.
// Offline: nothing leaves 127.0.0.1.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createVite, resolveConfig } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cantRun, Failed, whyFailed, type Gh } from "../recipes/github/fetch.ts";
import { githubSource } from "../recipes/github/source.ts";
import type { Input } from "../schema/input.ts";
import { createHandler, fromHere } from "../src/server/http.ts";
import { folderOf, parseProject, partOf, projectAt, projectOf } from "../src/server/project.ts";
import { createSnapshots, FRESH_MS } from "../src/server/snapshots.ts";
import { writeAtomic } from "../src/server/write.ts";
import { fakeGh } from "./fake-gh.ts";
import { here } from "./helpers.ts";

const START = Date.parse("2026-12-19T10:00:00Z");
const REPO = "/-/projects/example-org/sample-app";
/** Its snapshot's place under `.data/`. */
const SAVED = ["github", "example-org", "sample-app", "input.json"];

let root: string;
let data: string;
let clock: number;
/** The `gh` the server runs, replaced by a test that wants another. */
let gh: Gh;
let server: Server;

/** Starts the handler, on `data`, `clock` and `gh`; anything it passes on answers with its URL. */
async function start(inputFile: string | null = null): Promise<void> {
    const source = githubSource(
        (args, input) => gh(args, input),
        () => clock,
    );
    const handler = createHandler(
        createSnapshots(data, source, () => clock),
        inputFile,
    );
    server = createServer((req, res) => handler(req, res, () => res.end(`passed on: ${req.url}`)));
    await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
}

const port = () => (server.address() as AddressInfo).port;

interface Answer {
    status: number;
    headers: IncomingHttpHeaders;
    text: string;
}

/** One raw request: the path as given, and any header, which `fetch` would tidy or refuse. */
function ask(method: string, path: string, headers: Record<string, string> = {}): Promise<Answer> {
    return new Promise((done, fail) => {
        const req = request({ host: "127.0.0.1", port: port(), method, path, headers }, (res) => {
            let text = "";
            res.setEncoding("utf8");
            res.on("data", (d: string) => (text += d));
            res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, text }));
        });
        req.on("error", fail);
        req.end();
    });
}
/** Asks, and gives the first line, which comes while the fetch still runs, and the whole answer. */
const watch = () => {
    const first = Promise.withResolvers<string>();
    const whole = new Promise<string>((done, fail) => {
        const req = request({ host: "127.0.0.1", port: port(), method: "POST", path: `${REPO}/refresh` }, (res) => {
            let text = "";
            res.setEncoding("utf8");
            res.on("data", (d: string) => {
                text += d;
                if (text.includes("\n")) first.resolve(text.slice(0, text.indexOf("\n")));
            });
            res.on("end", () => done(text));
        });
        req.on("error", fail);
        req.end();
    });
    return { first: first.promise, whole };
};
const refresh = () => ask("POST", `${REPO}/refresh`);
/** A refresh's answer is lines of JSON (#163): the counts, then the snapshot or why there's none. */
const lines = (a: Answer) => a.text.trimEnd().split("\n");
const last = (a: Answer) => lines(a).at(-1)! + "\n";
const asOf = (a: Answer) => (JSON.parse(last(a)) as Input).source.asOf;
const message = (a: Answer) => (JSON.parse(a.text) as { message: string }).message;

/** Saves a file as a repository's snapshot, by its folders. */
const save = (owner: string, name: string, text: string) => {
    mkdirSync(join(data, "github", owner, name), { recursive: true });
    writeFileSync(join(data, "github", owner, name, "input.json"), text);
};
const doc = (name: string, at: string) => JSON.stringify({ source: { name, asOf: at } });
/** A gh that fails the test if it's run. */
const never: Gh = () => Promise.reject(new Error("gh was run."));

beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "issue-graph-"));
    data = join(root, "data");
    mkdirSync(data);
    clock = START;
    gh = fakeGh();
    await start();
});
afterEach(async () => {
    await new Promise((down) => server.close(down));
    rmSync(root, { recursive: true, force: true });
});

describe("a repository's snapshot", () => {
    it("has none on a first visit, then reads and saves one, whole", async () => {
        expect(await ask("GET", REPO)).toMatchObject({ status: 204, text: "" });
        const fresh = await refresh();
        expect(fresh.status).toBe(200);
        expect(fresh.headers["cache-control"]).toBe("no-store");
        expect(asOf(fresh)).toBe("2026-12-19T10:00:00Z");
        expect(readFileSync(join(data, ...SAVED), "utf8")).toBe(last(fresh));
        // No temporary file is left beside it.
        expect(readdirSync(join(data, ...SAVED.slice(0, 3)))).toEqual(["input.json"]);
        expect(await ask("GET", REPO)).toMatchObject({ status: 200, text: last(fresh) });
    });

    it("reads again once it's 30 seconds old, and reuses a younger one, whatever the name's case", async () => {
        const calls = fakeGh();
        gh = calls;
        await refresh();
        const first = calls.calls.length;
        clock += FRESH_MS - 1000;
        expect(asOf(await ask("POST", "/-/projects/Example-Org/Sample-App/refresh"))).toBe("2026-12-19T10:00:00Z");
        expect(calls.calls).toHaveLength(first);
        clock += 1000;
        // The saved one is served as it is meanwhile: reading it fetches nothing.
        expect(asOf(await ask("GET", REPO))).toBe("2026-12-19T10:00:00Z");
        expect(calls.calls).toHaveLength(first);
        expect(asOf(await refresh())).toBe("2026-12-19T10:00:30Z");
        expect(calls.calls).toHaveLength(2 * first);
    });

    it("reads again when asked for anew, however young the saved one (#165)", async () => {
        await refresh();
        clock += 1000;
        expect(asOf(await ask("POST", `${REPO}/refresh?anew`))).toBe("2026-12-19T10:00:01Z");
        expect(asOf(await ask("GET", REPO))).toBe("2026-12-19T10:00:01Z");
    });

    it("reads again a snapshot from the future, a clock put back since", async () => {
        await refresh();
        clock -= 3600_000;
        expect(asOf(await refresh())).toBe("2026-12-19T09:00:00Z");
    });

    it("shares one fetch between requests that overlap, and still serves others meanwhile", async () => {
        const answers = fakeGh();
        const open = Promise.withResolvers<void>();
        gh = async (args, input) => {
            await open.promise;
            return answers(args, input);
        };
        const both = [refresh(), ask("POST", "/-/projects/EXAMPLE-ORG/sample-app/refresh")];
        // Answered while the fetch hangs: it doesn't block the server.
        expect((await ask("GET", REPO)).status).toBe(204);
        open.resolve();
        const [a, b] = await Promise.all(both);
        expect(a!.status).toBe(200);
        expect(last(b!)).toBe(last(a!));
        expect(answers.calls.filter((op) => op === "Repo")).toHaveLength(1);
    });

    it.each([
        ["gh missing", cantRun({ code: "ENOENT", message: "spawn gh ENOENT" }), /gh, isn't installed/],
        ["signed out", whyFailed(4, "please run: gh auth login"), /isn't signed in/],
        ["offline", whyFailed(1, "dial tcp: lookup api.github.com: no such host"), /can't be reached/],
        ["no such repository", whyFailed(1, "gh: Could not resolve to a Repository with the name"), /no such repos/],
    ])("says why it couldn't be read (%s), keeps the saved one, and can be asked again", async (_, said, words) => {
        const works = gh;
        const saved = await refresh();
        clock += FRESH_MS;
        gh = () => Promise.reject(new Failed(said));
        const failed = await refresh();
        expect(failed.status).toBe(502);
        expect(message(failed)).toMatch(words);
        expect((await ask("GET", REPO)).text).toBe(last(saved));
        gh = works;
        expect((await refresh()).status).toBe(200);
    });

    it("sends its counts as they come, a later request the latest at once, then the snapshot (#163)", async () => {
        const answers = fakeGh();
        const open = Promise.withResolvers<void>();
        gh = async (args, input) => {
            // The issues' pages wait; the list, with the total, doesn't.
            if (input?.includes("query Issues(") === true) await open.promise;
            return answers(args, input);
        };
        const one = watch();
        const { read, total } = JSON.parse(await one.first) as { read: number; total: number };
        expect(read).toBe(0);
        const two = watch();
        expect(JSON.parse(await two.first)).toEqual({ read: 0, total });
        open.resolve();
        for (const text of await Promise.all([one.whole, two.whole])) {
            const said = text.trimEnd().split("\n");
            expect(JSON.parse(said.at(-2)!)).toEqual({ read: total, total });
            expect((JSON.parse(said.at(-1)!) as Input).items).toHaveLength(total);
        }
        expect(answers.calls.filter((op) => op === "Repo")).toHaveLength(1);
    });

    it("says why on the last line when it fails after a count, and can be asked again", async () => {
        const works = gh;
        gh = async (args, input) => {
            if (input?.includes("query Issues(") !== true) return works(args, input);
            await new Promise((done) => setTimeout(done, 20));
            throw new Failed("GitHub can't be reached.");
        };
        const failed = await refresh();
        expect(failed.status).toBe(200);
        expect(lines(failed).length).toBeGreaterThan(1);
        expect(JSON.parse(last(failed))).toEqual({ message: "GitHub can't be reached." });
        expect((await ask("GET", REPO)).status).toBe(204);
        gh = works;
        expect(asOf(await refresh())).toBe("2026-12-19T10:00:00Z");
    });

    it("saves a snapshot whose page has gone", async () => {
        const answers = fakeGh();
        const open = Promise.withResolvers<void>();
        gh = async (args, input) => {
            if (input?.includes("query Issues(") === true) await open.promise;
            return answers(args, input);
        };
        await new Promise<void>((gone) => {
            const req = request({ host: "127.0.0.1", port: port(), method: "POST", path: `${REPO}/refresh` }, (res) => {
                res.on("error", () => {});
                res.once("data", () => {
                    req.destroy();
                    gone();
                });
            });
            req.on("error", () => {});
            req.end();
        });
        open.resolve();
        await expect.poll(async () => (await ask("GET", REPO)).status).toBe(200);
    });

    it("writes nothing on a first visit that fails", async () => {
        gh = () => Promise.reject(new Failed("no"));
        expect((await refresh()).status).toBe(502);
        expect(readdirSync(data)).toEqual([]);
        expect((await ask("GET", REPO)).status).toBe(204);
    });

    it("takes a saved file it can't read as none", async () => {
        mkdirSync(join(data, ...SAVED.slice(0, 3)), { recursive: true });
        writeFileSync(join(data, ...SAVED), '{"schema": "issue-graph/in');
        expect((await ask("GET", REPO)).status).toBe(204);
        expect((await refresh()).status).toBe(200);
        expect((await ask("GET", REPO)).status).toBe(200);
    });

    it("leaves no temporary file when it can't be written", async () => {
        mkdirSync(join(data, "taken", "x"), { recursive: true });
        await expect(writeAtomic(join(data, "taken"), "text")).rejects.toThrow(/EPERM|EISDIR|EACCES|ENOTEMPTY|EEXIST/);
        expect(readdirSync(data)).toEqual(["taken"]);
    });
});

describe("the home page's list", () => {
    it("lists the snapshots saved, the latest first, and asks GitHub nothing", async () => {
        expect(await ask("GET", "/-/projects")).toMatchObject({ status: 200, text: "[]" });
        save("a", "old", doc("A/Old", "2026-12-01T00:00:00Z"));
        save("b", "new", doc("B/New", "2026-12-18T00:00:00Z"));
        // Moved since: it stays at the address it was opened at.
        save("c", "was", doc("C/Now", "2026-12-10T00:00:00Z"));
        save("d", "broken", "{");
        save("not an owner", "x", doc("x/x", "2026-12-18T00:00:00Z"));
        gh = () => Promise.reject(new Error("The list ran gh."));
        expect(JSON.parse((await ask("GET", "/-/projects")).text)).toEqual([
            { name: "B/New", asOf: "2026-12-18T00:00:00Z" },
            { name: "c/was", asOf: "2026-12-10T00:00:00Z" },
            { name: "A/Old", asOf: "2026-12-01T00:00:00Z" },
        ]);
    });
});

const names = async () => (JSON.parse((await ask("GET", "/-/mine")).text) as { name: string }[]).map((r) => r.name);

describe("the person's own repositories (#147)", () => {
    it("lists every page of them as the source has them, and saves nothing", async () => {
        expect(JSON.parse((await ask("GET", "/-/mine")).text)).toEqual([
            { name: "example-org/sample-app", open: 2, total: 5, archived: false },
            { name: "example-org/empty", open: 0, total: 0, archived: false },
            { name: "example-org/old", open: 3, total: 9, archived: true },
        ]);
        expect(readdirSync(data)).toEqual([]);
    });

    it("leaves out a name with no address here", async () => {
        gh = fakeGh((_, answer) => {
            const { nodes } = (answer["viewer"] as { repositories: { nodes: { nameWithOwner: string }[] } })
                .repositories;
            nodes[0]!.nameWithOwner = "a/b/c";
        });
        expect(await names()).toEqual(["example-org/empty"]);
    });

    it("shares one reading between requests that overlap, and reads anew after", async () => {
        const calls = fakeGh();
        gh = async (args, input) => {
            await new Promise((done) => setTimeout(done, 20));
            return calls(args, input);
        };
        const [a, b] = await Promise.all([names(), names()]);
        expect(b).toEqual(a);
        expect(calls.calls).toHaveLength(2);
        await names();
        expect(calls.calls).toHaveLength(4);
    });

    it("says why they can't be read, and can be asked again", async () => {
        const works = gh;
        gh = () => Promise.reject(new Failed(whyFailed(4, "please run: gh auth login")));
        const failed = await ask("GET", "/-/mine");
        expect(failed.status).toBe(502);
        expect(message(failed)).toMatch(/isn't signed in/);
        gh = works;
        expect(await names()).toHaveLength(3);
    });
});

describe("what's refused", () => {
    it.each([
        "/-/projects/../../etc/refresh",
        "/-/projects/../x/refresh",
        "/-/projects/a/../refresh",
        "/-/projects/a/%2e%2e/refresh",
        "/-/projects/a/..%2f..%2fx/refresh",
        "/-/projects/a/..%5c..%5cx/refresh",
        "/-/projects/a/b;calc/refresh",
        "/-/projects/a/$(id)/refresh",
        "/-/projects/-a/b/refresh",
        "/-/projects/a//refresh",
        "/-/projects/a/b/c/refresh",
        "/-/projects//b/refresh",
        `/-/projects/a/${"b".repeat(101)}/refresh`,
    ])("a bad owner/name or a path escape: %s", async (path) => {
        gh = never;
        const got = await ask("POST", path);
        expect([400, 404, 405]).toContain(got.status);
        expect(readdirSync(data)).toEqual([]);
        expect(readdirSync(root)).toEqual(["data"]);
    });

    it.each<[string, Record<string, string>]>([
        ["another website's origin", { Origin: "https://example.com" }],
        ["another port's page", { Origin: "http://127.0.0.1:1" }],
        ["a page with no origin of its own", { Origin: "null" }],
        ["a name pointed at this machine", { Host: "example.com" }],
        ["another website's image or script", { "Sec-Fetch-Site": "cross-site" }],
        ["another local port's", { "Sec-Fetch-Site": "same-site" }],
    ])("a request from %s", async (_, headers) => {
        gh = never;
        for (const [method, path] of [
            ["POST", `${REPO}/refresh`],
            ["GET", REPO],
            ["GET", "/-/projects"],
            ["GET", "/-/mine"],
            ["GET", "/-/input.json"],
        ] as const) {
            // oxlint-disable-next-line no-await-in-loop
            expect((await ask(method, path, headers)).status).toBe(403);
        }
        expect(readdirSync(data)).toEqual([]);
    });

    it("lets the app's own page in, by either of this machine's names", async () => {
        for (const host of [`127.0.0.1:${port()}`, `localhost:${port()}`, "[::1]:5181"])
            expect(fromHere({ headers: { host, origin: `http://${host}`, "sec-fetch-site": "same-origin" } })).toBe(
                true,
            );
        expect(fromHere({ headers: {} })).toBe(false);
    });

    it("a refresh by GET, which a link or an image could ask for", async () => {
        gh = never;
        expect(await ask("GET", `${REPO}/refresh`)).toMatchObject({ status: 405, headers: { allow: "POST" } });
        expect((await ask("POST", REPO)).status).toBe(405);
        expect((await ask("POST", "/-/mine")).status).toBe(405);
    });
});

describe("the addresses", () => {
    it("gives a repository's page the app's, whatever its name ends in, and leaves the app's files alone", async () => {
        const page = { Accept: "text/html,*/*" };
        for (const path of ["/a/b", "/data/projects", "/data/b", "/a/b/", "/vercel/next.js", "/a/b.css?x=1"]) {
            // oxlint-disable-next-line no-await-in-loop
            const got = await ask("GET", path, page);
            expect(got.text).toBe("passed on: /index.html");
            // Another website can't open it in a frame.
            expect(got.headers["x-frame-options"]).toBe("SAMEORIGIN");
        }
        expect((await ask("GET", "/", page)).text).toBe("passed on: /");
        expect((await ask("GET", "/assets/index.js", { Accept: "*/*" })).text).toBe("passed on: /assets/index.js");
    });

    it("reads owner/name strictly", () => {
        expect(parseProject(" kdaquila/issue-graph ")).toEqual({ owner: "kdaquila", name: "issue-graph" });
        expect(parseProject("a_b/.github")).toEqual({ owner: "a_b", name: ".github" });
        for (const bad of ["", "a", "a/", "/b", "a/b/c", "a/..", "a/.", "a b/c", "a/b c", "https://x/y", "a\\b/c"])
            expect(parseProject(bad)).toBeNull();
        expect(projectAt("/a/b/")).toEqual({ owner: "a", name: "b" });
        for (const bad of ["/", "/a", "/a/b/c", "/a/b//", "a/b"]) expect(projectAt(bad)).toBeNull();
        expect(projectOf(undefined, "x")).toBeNull();
    });

    it("gives every name a folder Windows can hold, and reads it back", () => {
        expect(folderOf("Issue-Graph")).toBe("issue-graph");
        for (const name of ["con", "nul.txt", "com1", "ends."]) {
            expect(folderOf(name)).toBe(`~${name}~`);
            expect(partOf(folderOf(name))).toBe(name);
        }
        expect(folderOf("console")).toBe("console");
    });
});

describe("in dev", () => {
    it("Vite gives the snapshots to no one past the guard, and nothing to another port's page", async () => {
        // The real configuration, on a folder of its own in `.data/`: Vite denies by the file's path.
        const kept = here(".data");
        mkdirSync(kept, { recursive: true });
        const mine = mkdtempSync(join(kept, "test-"));
        const vite = await createVite({
            configFile: here("vite.config.ts"),
            cacheDir: join(root, "vite"),
            logLevel: "silent",
            optimizeDeps: { noDiscovery: true, include: [] },
            server: { port: 0, ws: false, watch: null },
        });
        try {
            writeFileSync(join(mine, "input.json"), "{}");
            await vite.listen();
            const at = (vite.httpServer!.address() as AddressInfo).port;
            const get = (file: string, query = "") =>
                fetch(`http://127.0.0.1:${at}/@fs/${file.replaceAll("\\", "/").replace(/^\//, "")}${query}`, {
                    headers: { Origin: "http://localhost:3000" },
                });
            for (const query of ["", "?raw", "?import&raw", "?url", "?import&url", "?inline", "?import"]) {
                // oxlint-disable-next-line no-await-in-loop
                expect([query, (await get(join(mine, "input.json"), query)).status]).toEqual([query, 403]);
            }
            // What Vite does serve, the page's own code, says no other page may read it.
            const served = await get(here("package.json"));
            expect(served.status).toBe(200);
            expect(served.headers.get("access-control-allow-origin")).toBeNull();
            // Vite's own list is still denied.
            const own = await resolveConfig({ configFile: false }, "serve");
            expect(vite.config.server.fs.deny).toEqual([...own.server.fs.deny, "**/.data/**"]);
        } finally {
            await vite.close();
            rmSync(mine, { recursive: true, force: true });
        }
    });
});

describe("the developer's one file", () => {
    it("is served on each request, or 404 when it isn't there; with none named, 204", async () => {
        expect((await ask("GET", "/-/input.json")).status).toBe(204);
        await new Promise((down) => server.close(down));
        const file = join(data, "one.json");
        await start(file);
        expect((await ask("GET", "/-/input.json")).status).toBe(404);
        writeFileSync(file, "{}");
        expect(await ask("GET", "/-/input.json")).toMatchObject({ status: 200, text: "{}" });
    });
});
