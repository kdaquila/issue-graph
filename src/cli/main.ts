// The command line: `npm run issue-graph -- <command> <file>`, offline, reading files.
// Commands: validate. Later steps add theirs to COMMANDS (report and check, #357).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { formatProblem } from "../core/problems.ts";
import { parseJson, validateDocument } from "../core/validate.ts";

/** A command's output and exit code. */
export interface Outcome {
    readonly out: string;
    readonly code: number;
}

type Command = (args: readonly string[]) => Outcome;

const USAGE = "Usage: issue-graph validate <file>";

/** What a document holds, in one line: `input@1.0, 297 items, 8 statuses, as of …`. */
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
        let text: string;
        try {
            text = readFileSync(file, "utf8");
        } catch (e) {
            return { out: `${file}: can't be read (${e instanceof Error ? e.message : String(e)}).`, code: 1 };
        }
        return summary(file, text);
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
