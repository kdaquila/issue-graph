// `issue-graph plan <command>` (#1): an agent keeps its session's plan with these, never by editing
// the JSON. Every change reads the file, applies one change (plan.ts), checks the result, and writes
// it atomically (a temporary file renamed over it), under a lock so two commands at once can't lose
// one's change. A refused change leaves the last good file as it was.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync } from "node:fs";
import { writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { Input } from "../../schema/input.ts";
import { formatProblem, type Problem } from "../core/problems.ts";
import { parseJson, validateInput } from "../core/validate.ts";
import {
    addNote,
    addStep,
    checkPlan,
    editStep,
    newPlan,
    parseLink,
    planFileName,
    planInfo,
    sessionStamp,
    setLinks,
    setStatus,
    standing,
    touched,
    type Changed,
    type PlanLink,
} from "./plan.ts";

export interface Outcome {
    readonly out: string;
    readonly code: number;
}

/** Where plans go, from the project's root, unless `--dir` says otherwise (.claude/rules/plugin.md). */
export const PLANS_DIR = ".issue-graph/plans";

export const PLAN_USAGE = [
    "Usage: issue-graph plan init [<file>] --title <t> [--issue [label=]url] [--pr [label=]url] [--session <s>] [--dir <d>]",
    "       issue-graph plan add <file> <id> --title <t> [--after a,b] [--under <id>] [--status <s>] [--note <text>]",
    "       issue-graph plan status <file> <id>[,<id>…] <status>",
    "       issue-graph plan note <file> <id> <text>",
    "       issue-graph plan edit <file> <id> [--title <t>] [--after a,b] [--under <id> | --top]",
    "       issue-graph plan link <file> [--issue [label=]url] [--pr [label=]url]",
    "       issue-graph plan show <file>",
    "Statuses: Draft, Backlog, Todo, In progress, In review, Done, Not planned, Duplicate.",
].join("\n");

const usage = (): Outcome => ({ out: PLAN_USAGE, code: 2 });

/** The clock and the lock's patience, for tests. */
export interface PlanEnv {
    now(): Date;
    /** The folder relative paths start from. */
    cwd: string;
    /** How long to wait for another command's lock, in ms. */
    lockWaitMs?: number;
}

const defaultEnv = (): PlanEnv => ({ now: () => new Date(), cwd: process.cwd() });

/** Options and positional arguments: `--name value` pairs, and `--flag` for those in `flags`. */
function parseArgs(
    args: readonly string[],
    flags: readonly string[] = [],
): { opts: Map<string, string>; pos: string[] } | null {
    const opts = new Map<string, string>();
    const pos: string[] = [];
    for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? "";
        if (arg.startsWith("--")) {
            const eq = arg.indexOf("=");
            const name = eq > 0 ? arg.slice(2, eq) : arg.slice(2);
            if (flags.includes(name)) {
                opts.set(name, "");
                continue;
            }
            const value = eq > 0 ? arg.slice(eq + 1) : args[++i];
            if (value === undefined || opts.has(name)) return null;
            opts.set(name, value);
        } else pos.push(arg);
    }
    return { opts, pos };
}

const ids = (text: string | undefined): string[] | undefined =>
    text === undefined
        ? undefined
        : text
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s !== "");

function refused(file: string, problems: readonly Problem[]): Outcome {
    const count = `${problems.length} problem${problems.length === 1 ? "" : "s"}`;
    return {
        out: [`${file}: refused, ${count}; the file is unchanged:`, ...problems.map(formatProblem)].join("\n"),
        code: 1,
    };
}

/** Reads a plan, or says why it can't. */
function readPlan(file: string): { plan: Input } | Outcome {
    let text: string;
    try {
        text = readFileSync(file, "utf8");
    } catch (e) {
        return { out: `${file}: can't be read (${e instanceof Error ? e.message : String(e)}).`, code: 1 };
    }
    const parsed = parseJson(text);
    const result = parsed.ok ? validateInput(parsed.value) : parsed;
    if (!result.ok)
        return { out: [`${file}: isn't a valid plan:`, ...result.problems.map(formatProblem)].join("\n"), code: 1 };
    if (planInfo(result.doc) === null)
        return { out: `${file}: is an input, but not a plan (no \`ext.plan\`).`, code: 1 };
    return { plan: result.doc };
}

/** Writes the text to a temporary file beside the target, then renames it over the target. */
export function writeAtomic(file: string, text: string): void {
    const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.${Date.now()}.tmp`);
    writeFileSync(tmp, text, "utf8");
    // Windows refuses a rename over a file another process has open for a moment (the server
    // reading it): try again, briefly, before giving up.
    for (let attempt = 0; ; attempt++) {
        try {
            renameSync(tmp, file);
            return;
        } catch (e) {
            const code = (e as NodeJS.ErrnoException).code;
            if (attempt >= 20 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) {
                try {
                    unlinkSync(tmp);
                } catch {
                    // Already gone.
                }
                throw e;
            }
            sleep(25);
        }
    }
}

function sleep(ms: number): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** A lock older than this is a crashed command's, and is taken over. */
const STALE_LOCK_MS = 10_000;

/** Runs `fn` holding `<file>.lock`, waiting for another command's to go. */
function withLock<T>(file: string, waitMs: number, fn: () => T): T | Outcome {
    const lock = `${file}.lock`;
    const start = Date.now();
    for (;;) {
        try {
            closeSync(openSync(lock, "wx"));
            break;
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
            try {
                if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) {
                    unlinkSync(lock);
                    continue;
                }
            } catch {
                continue; // It went between the two calls.
            }
            if (Date.now() - start > waitMs)
                return { out: `${file}: another plan command holds ${basename(lock)}; try again.`, code: 1 };
            sleep(20);
        }
    }
    try {
        return fn();
    } finally {
        try {
            unlinkSync(lock);
        } catch {
            // Taken over as stale: nothing to release.
        }
    }
}

/** Checks a changed plan and writes it, or refuses it and leaves the file alone. */
function commit(file: string, changed: Changed, env: PlanEnv): Outcome {
    const shown = relative(env.cwd, file) || file;
    if (!changed.ok) return refused(shown, changed.problems);
    const plan = touched(changed.plan, env.now());
    const problems = checkPlan(plan);
    if (problems.length > 0) return refused(shown, problems);
    writeAtomic(file, `${JSON.stringify(plan, null, 4)}\n`);
    return { out: `${shown}: ${changed.said}. ${standing(plan)}`, code: 0 };
}

/** Reads the plan, changes it, and writes it back, all under the lock. */
function change(file: string, env: PlanEnv, fn: (plan: Input) => Changed): Outcome {
    return withLock(file, env.lockWaitMs ?? 5000, () => {
        const got = readPlan(file);
        if (!("plan" in got)) return got;
        return commit(file, fn(got.plan), env);
    });
}

function links(opts: Map<string, string>): PlanLink[] | string {
    const out: PlanLink[] = [];
    for (const rel of ["issue", "pr"] as const) {
        const text = opts.get(rel);
        if (text === undefined) continue;
        const link = parseLink(rel, text);
        if (link === null) return `--${rel} needs a URL, or label=URL.`;
        out.push(link);
    }
    return out;
}

const only = (opts: Map<string, string>, allowed: readonly string[]): string | null =>
    [...opts.keys()].find((k) => !allowed.includes(k)) ?? null;

const COMMANDS: Record<string, (args: readonly string[], env: PlanEnv) => Outcome> = {
    init(args, env) {
        const p = parseArgs(args);
        if (p === null || p.pos.length > 1 || only(p.opts, ["title", "issue", "pr", "session", "dir"]) !== null)
            return usage();
        const title = p.opts.get("title")?.trim() ?? "";
        if (title === "") return { out: "plan init: give the plan a --title.", code: 2 };
        const got = links(p.opts);
        if (typeof got === "string") return { out: `plan init: ${got}`, code: 2 };
        const now = env.now();
        const session = p.opts.get("session") ?? sessionStamp(now);
        const given = p.pos[0];
        const dir = resolve(env.cwd, p.opts.get("dir") ?? PLANS_DIR);
        const file = resolve(
            env.cwd,
            given ??
                join(
                    dir,
                    planFileName(
                        title,
                        session,
                        got.find((l) => l.rel === "issue"),
                    ),
                ),
        );
        if (existsSync(file)) return { out: `${file}: already there; a plan is never overwritten.`, code: 1 };
        mkdirSync(dirname(file), { recursive: true });
        ignoreFolder(env.cwd, file);
        const name = basename(file).replace(/\.json$/i, "");
        const plan = newPlan({ title, name, now, session, links: got });
        const problems = checkPlan(plan);
        if (problems.length > 0) return refused(file, problems);
        writeAtomic(file, `${JSON.stringify(plan, null, 4)}\n`);
        return { out: file, code: 0 };
    },
    add(args, env) {
        const p = parseArgs(args);
        if (p === null || p.pos.length !== 2 || only(p.opts, ["title", "after", "under", "status", "note"]) !== null)
            return usage();
        const [file = "", id = ""] = p.pos;
        return change(resolve(env.cwd, file), env, (plan) =>
            addStep(plan, {
                id,
                title: p.opts.get("title") ?? "",
                after: ids(p.opts.get("after")),
                under: p.opts.get("under") ?? null,
                status: p.opts.get("status"),
                note: p.opts.get("note"),
            }),
        );
    },
    status(args, env) {
        const p = parseArgs(args);
        if (p === null || p.pos.length < 3 || p.opts.size > 0) return usage();
        const [file = "", list = "", ...rest] = p.pos;
        return change(resolve(env.cwd, file), env, (plan) => setStatus(plan, ids(list) ?? [], rest.join(" ")));
    },
    note(args, env) {
        const p = parseArgs(args);
        if (p === null || p.pos.length < 3 || p.opts.size > 0) return usage();
        const [file = "", id = "", ...text] = p.pos;
        return change(resolve(env.cwd, file), env, (plan) => addNote(plan, id, text.join(" ")));
    },
    edit(args, env) {
        const p = parseArgs(args, ["top"]);
        if (p === null || p.pos.length !== 2 || only(p.opts, ["title", "after", "under", "top"]) !== null)
            return usage();
        if (p.opts.has("top") && p.opts.has("under")) return usage();
        const [file = "", id = ""] = p.pos;
        const under = p.opts.has("top") ? null : p.opts.get("under");
        return change(resolve(env.cwd, file), env, (plan) =>
            editStep(plan, id, {
                title: p.opts.get("title"),
                after: ids(p.opts.get("after")),
                ...(under === undefined ? {} : { under }),
            }),
        );
    },
    link(args, env) {
        const p = parseArgs(args);
        if (p === null || p.pos.length !== 1 || only(p.opts, ["issue", "pr"]) !== null) return usage();
        const got = links(p.opts);
        if (typeof got === "string") return { out: `plan link: ${got}`, code: 2 };
        return change(resolve(env.cwd, p.pos[0] ?? ""), env, (plan) => setLinks(plan, got));
    },
    show(args, env) {
        if (args.length !== 1) return usage();
        const file = resolve(env.cwd, args[0] ?? "");
        const got = readPlan(file);
        if (!("plan" in got)) return got;
        return { out: describePlan(got.plan), code: 0 };
    },
};

/** A plan as text: its title and links, then each step indented under its parent. */
export function describePlan(plan: Input): string {
    const info = planInfo(plan);
    const statusName = new Map(plan.meta.statuses.map((s) => [s.id, s.name]));
    const lines = [`${info?.title ?? plan.source.name ?? "Plan"} (updated ${plan.source.asOf})`];
    for (const l of info?.links ?? []) lines.push(`  ${l.rel}: ${l.label} ${l.url}`);
    const kids = new Map<string | null, typeof plan.items>();
    for (const item of plan.items) kids.set(item.parent, [...(kids.get(item.parent) ?? []), item]);
    const walk = (parent: string | null, depth: number) => {
        for (const item of kids.get(parent) ?? []) {
            const after = item.blockedBy.length === 0 ? "" : ` (after ${item.blockedBy.join(", ")})`;
            lines.push(
                `${"  ".repeat(depth)}- ${item.id} [${statusName.get(item.status) ?? item.status}] ${item.title}${after}`,
            );
            walk(item.id, depth + 1);
        }
    };
    walk(null, 0);
    lines.push(standing(plan));
    return lines.join("\n");
}

/**
 * Makes sure git never sees the plans: when the file sits under a `.issue-graph` folder in the
 * project, that folder gets a `.gitignore` saying `*` if it has none (.claude/rules/plugin.md).
 */
function ignoreFolder(cwd: string, file: string): void {
    for (let dir = dirname(file); dir.startsWith(resolve(cwd)); dir = dirname(dir)) {
        if (basename(dir) === ".issue-graph") {
            const ignore = join(dir, ".gitignore");
            if (!existsSync(ignore)) writeFileSync(ignore, "*\n", "utf8");
            return;
        }
        if (dirname(dir) === dir) return;
    }
}

/** Runs `plan <command> …`. */
export function runPlan(args: readonly string[], env: PlanEnv = defaultEnv()): Outcome {
    const [name, ...rest] = args;
    const command = name === undefined ? undefined : COMMANDS[name];
    if (command === undefined) return usage();
    try {
        return command(rest, env);
    } catch (e) {
        return { out: `plan ${name}: ${e instanceof Error ? e.message : String(e)}`, code: 1 };
    }
}
