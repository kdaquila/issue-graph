// `issue-graph where <data folder>` (#10): the folder, inside the plugin's own data folder, that
// holds the project's snapshot (`input.json`) and its session plans (`plans/`), so the plugin writes
// nothing into a project (.claude/rules/plugin.md). The project is the GitHub repository `gh` sees
// from here, `github/<owner>/<name>`; with none, the git repository (or the folder) it's run in,
// `local/<name>-<hash of its path>`. Worktrees of one repository get the same folder either way.
// A repository with a GitHub remote that `gh` can't name (offline, signed out) is refused, rather
// than keyed as local, so its plans never split between two folders.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { basename, dirname, join, resolve } from "node:path";

/** Runs a program with these arguments in a folder; its standard output, or null if it failed. */
export type Runner = (program: string, args: readonly string[], cwd: string) => string | null;

const realRunner: Runner = (program, args, cwd) => {
    const done = spawnSync(program, args, { cwd, encoding: "utf8", windowsHide: true });
    return done.error === undefined && done.status === 0 ? done.stdout.trim() : null;
};

/**
 * One path segment, safe on every file system: lower case (GitHub's names ignore case, and so do
 * Windows' and macOS' file systems), anything but letters, digits, `.`, `_` and `-` made a `-`, and
 * never `.`, `..` or empty.
 */
export function safeSegment(text: string): string {
    const safe = text.toLowerCase().replace(/[^a-z0-9._-]/g, "-");
    return /^\.*$/.test(safe) ? `_${safe}` : safe;
}

/**
 * The project's key, as path segments: `["github", owner, name]` or `["local", "<name>-<hash>"]`;
 * a sentence saying why not, when the repository has a GitHub remote `gh` can't name.
 */
export function projectKey(cwd: string, runner: Runner = realRunner): string[] | string {
    const repo = runner("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], cwd);
    const parts = repo?.split("/") ?? [];
    if (parts.length === 2 && parts.every((p) => p !== "")) return ["github", ...parts.map(safeSegment)];
    if (/github\.com[:/]/i.test(runner("git", ["remote", "-v"], cwd) ?? ""))
        return "this repository has a GitHub remote, but `gh repo view` can't name it (is gh installed, signed in and online?).";
    // No GitHub repository: the git repository's own folder (shared by its worktrees), else this one.
    const common = runner("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd);
    const root = common === null || common === "" ? resolve(cwd) : resolve(cwd, common);
    const folder = basename(root) === ".git" ? dirname(root) : root;
    const id = process.platform === "win32" ? folder.toLowerCase() : folder;
    const hash = createHash("sha256").update(id).digest("hex").slice(0, 8);
    return ["local", `${safeSegment(basename(folder) || "root")}-${hash}`];
}

/** Runs `where <data folder>`: prints the project's folder in it. */
export function runWhere(
    args: readonly string[],
    cwd: string = process.cwd(),
    runner: Runner = realRunner,
): { out: string; code: number } {
    const data = args[0];
    if (data === undefined || data === "" || args.length > 1) return { out: `Usage: ${WHERE_USAGE.trim()}`, code: 2 };
    const key = projectKey(cwd, runner);
    if (typeof key === "string") return { out: `where: ${key}`, code: 1 };
    return { out: join(resolve(cwd, data), ...key), code: 0 };
}

export const WHERE_USAGE = "       issue-graph where <data folder>   (the project's folder in it: snapshot and plans)";
