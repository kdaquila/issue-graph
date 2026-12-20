// The command line: `npm run issue-graph -- <command> <file>`, offline, reading files.
// Commands: validate, report, check, plan (src/plan/cli.ts) and where (where.ts, which alone asks
// `gh` and `git`, for the project's name). Later steps add theirs to COMMANDS.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Input } from "../../schema/input.ts";
import { analyse } from "../core/analyse.ts";
import { formatProblem } from "../core/problems.ts";
import { checkLine, report, SECTION_NAMES, type Section } from "../core/report.ts";
import { parseJson, validateDocument, validateInput } from "../core/validate.ts";
import { runPlan } from "../plan/cli.ts";
import { runWhere, WHERE_USAGE } from "./where.ts";

/** A command's output and exit code. */
export interface Outcome {
    readonly out: string;
    readonly code: number;
}

type Command = (args: readonly string[]) => Outcome;

const USAGE = [
    "Usage: issue-graph validate <file>",
    `       issue-graph report [--only ${SECTION_NAMES.join("|")}]... <input>`,
    "       issue-graph check <input>",
    "       issue-graph plan <init|add|status|note|edit|link|show> … (issue-graph plan, for its usage)",
    WHERE_USAGE,
].join("\n");

/** A file's text, or the outcome saying it can't be read. */
function read(file: string): { text: string } | Outcome {
    try {
        return { text: readFileSync(file, "utf8") };
    } catch (e) {
        return { out: `${file}: can't be read (${e instanceof Error ? e.message : String(e)}).`, code: 1 };
    }
}

/** A valid input from a file, or the outcome refusing it. */
function readInput(file: string): { input: Input } | Outcome {
    const got = read(file);
    if (!("text" in got)) return got;
    const parsed = parseJson(got.text);
    const result = parsed.ok ? validateInput(parsed.value) : parsed;
    if (result.ok) return { input: result.doc };
    const count = `${result.problems.length} problem${result.problems.length === 1 ? "" : "s"}`;
    return { out: [`${file}: refused, ${count}:`, ...result.problems.map(formatProblem)].join("\n"), code: 1 };
}

/** What a document holds, in one line: `input@2.0, 297 items, 8 statuses, as of …`. */
function summary(file: string, text: string): Outcome {
    const parsed = parseJson(text);
    const result = parsed.ok ? validateDocument(parsed.value) : { kind: null, ...parsed };
    if (!result.ok) {
        const lines = result.problems.map(formatProblem);
        const count = `${result.problems.length} problem${result.problems.length === 1 ? "" : "s"}`;
        return { out: [`${file}: refused, ${count}:`, ...lines].join("\n"), code: 1 };
    }
    const v = `${result.version.kind}@${result.version.major}.${result.version.minor}`;
    if (result.kind === "input") {
        const doc = result.doc;
        const where = doc.source.name === undefined ? "" : ` from ${doc.source.name}`;
        return {
            out: `${file}: valid ${v}${where}, as of ${doc.source.asOf}: ${doc.items.length} items, ${doc.meta.statuses.length} statuses.`,
            code: 0,
        };
    }
    const doc = result.doc;
    return { out: `${file}: valid ${v}, against ${doc.base.asOf}: ${doc.ops.length} ops.`, code: 0 };
}

const COMMANDS: Record<string, Command> = {
    validate(args) {
        const file = args[0];
        if (file === undefined || args.length > 1) return { out: USAGE, code: 2 };
        const got = read(file);
        return "text" in got ? summary(file, got.text) : got;
    },
    // The analysis as text: every section, or those named with --only (repeatable).
    report(args) {
        const only: Section[] = [];
        const files: string[] = [];
        for (let i = 0; i < args.length; i++) {
            const arg = args[i] ?? "";
            if (arg === "--only") {
                const name = args[++i];
                if (name === undefined || !(SECTION_NAMES as string[]).includes(name)) return { out: USAGE, code: 2 };
                only.push(name as Section);
            } else if (arg.startsWith("--only=")) {
                const name = arg.slice("--only=".length);
                if (!(SECTION_NAMES as string[]).includes(name)) return { out: USAGE, code: 2 };
                only.push(name as Section);
            } else {
                files.push(arg);
            }
        }
        const file = files[0];
        if (file === undefined || files.length > 1) return { out: USAGE, code: 2 };
        const got = readInput(file);
        if (!("input" in got)) return got;
        return { out: report(analyse(got.input), only.length > 0 ? only : SECTION_NAMES), code: 0 };
    },
    // The checks, one per line; exit 1 if any is an error.
    check(args) {
        const file = args[0];
        if (file === undefined || args.length > 1) return { out: USAGE, code: 2 };
        const got = readInput(file);
        if (!("input" in got)) return got;
        const checks = analyse(got.input).checks;
        const errors = checks.filter((c) => c.level === "error").length;
        const warnings = checks.filter((c) => c.level === "warning").length;
        const notes = checks.length - errors - warnings;
        const head = `${file}: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}, ${notes} note${notes === 1 ? "" : "s"}.`;
        return { out: [head, ...checks.map(checkLine)].join("\n"), code: errors > 0 ? 1 : 0 };
    },
    // A session's plan (#1): init, add, status, note, edit, link and show.
    plan(args) {
        return runPlan(args);
    },
    // The project's folder in the plugin's data folder (#10): its snapshot and its plans.
    where(args) {
        return runWhere(args);
    },
};

/** Runs a command line (without `node` and the script). */
export function run(argv: readonly string[]): Outcome {
    const [name, ...args] = argv;
    const command = name === undefined ? undefined : COMMANDS[name];
    return command === undefined ? { out: USAGE, code: 2 } : command(args);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { out, code } = run(process.argv.slice(2));
    (code === 0 ? console.log : console.error)(out);
    process.exitCode = code;
}
