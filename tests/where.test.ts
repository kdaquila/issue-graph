// `issue-graph where` (#10): the project's folder in the plugin's data folder, keyed by the GitHub
// repository `gh` sees, else by the git repository's own folder (src/cli/where.ts).
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli/main.ts";
import { projectKey, runWhere, safeSegment, type Runner } from "../src/cli/where.ts";

/** A runner answering `gh`, `git rev-parse` and `git remote` from these, failing for any given null. */
const fake =
    (gh: string | null, git: string | null = null, remotes: string | null = null): Runner =>
    (program, args) =>
        program === "gh" ? gh : args[0] === "remote" ? remotes : git;

const here = resolve("some", "project");

describe("issue-graph where", () => {
    it("keys a GitHub repository by its owner and name, in lower case", () => {
        expect(projectKey(here, fake("Kdaquila/Issue-Graph"))).toEqual(["github", "kdaquila", "issue-graph"]);
        expect(runWhere(["data"], here, fake("o/r.js"))).toEqual({
            out: join(here, "data", "github", "o", "r.js"),
            code: 0,
        });
    });

    it("keys a repository gh can't see by its git folder, the same from each of its worktrees", () => {
        const common = resolve("repos", "My Repo", ".git");
        const main = projectKey(resolve("repos", "My Repo"), fake(null, common));
        const tree = projectKey(resolve("elsewhere", "tree"), fake(null, common));
        expect(main).toEqual(tree);
        expect(main).toHaveLength(2);
        expect(main[0]).toBe("local");
        expect(main[1]).toMatch(/^my-repo-[0-9a-f]{8}$/);
        // Another folder of the same name is another project.
        expect(projectKey(here, fake(null, resolve("other", "My Repo", ".git")))[1]).not.toBe(main[1]);
    });

    it("keys a folder outside git by its own path, and takes nothing odd from gh", () => {
        const got = projectKey(here, fake(null, null));
        expect(got[1]).toMatch(/^project-[0-9a-f]{8}$/);
        expect(projectKey(here, fake("not a repo"))).toEqual(got);
        expect(projectKey(here, fake("a/b/c"))).toEqual(got);
    });

    it("refuses a repository with a GitHub remote that gh can't name, rather than keying it as local", () => {
        const remotes = "origin\tgit@github.com:o/r.git (fetch)\norigin\tgit@github.com:o/r.git (push)";
        expect(typeof projectKey(here, fake(null, resolve("r", ".git"), remotes))).toBe("string");
        expect(runWhere(["data"], here, fake(null, null, "origin\thttps://github.com/o/r (fetch)"))).toMatchObject({
            code: 1,
            out: expect.stringMatching(/^where: .*gh repo view/),
        });
        // Another host's remote is a local project.
        expect(projectKey(here, fake(null, null, "origin\thttps://gitlab.com/o/r (fetch)"))[0]).toBe("local");
    });

    it("makes every segment safe on any file system", () => {
        expect(safeSegment("A b:c\\d")).toBe("a-b-c-d");
        expect(safeSegment("..")).toBe("_..");
        expect(safeSegment("")).toBe("_");
        expect(safeSegment("ok_name-1.0")).toBe("ok_name-1.0");
    });

    it("needs exactly one data folder", () => {
        expect(runWhere([], here, fake("o/r")).code).toBe(2);
        expect(runWhere(["a", "b"], here, fake("o/r")).code).toBe(2);
        expect(run(["where"]).code).toBe(2);
    });
});
