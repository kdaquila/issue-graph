// The local server's plans (#1), read-only: `/data/plans/` lists the plan files in the plans
// folder, newest first, and `/data/plans/<name>.json` serves one, read on every request so the page
// sees each change. Nothing here writes or runs anything: the server only serves files
// (.claude/rules/stack.md). Used by vite.config.ts in `npm run dev` and `npm run serve`.
import { readdir, readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";

export const PLANS_URL = "/data/plans/";

/** A plan file's name: letters, digits, dots, dashes and underscores, ending `.json`; no folders. */
export const PLAN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/;

export interface PlanEntry {
    readonly file: string;
    /** When the file last changed, as RFC 3339. */
    readonly modified: string;
}

/** The plan files in a folder, newest first; none if the folder isn't there. */
export async function listPlans(dir: string): Promise<PlanEntry[]> {
    let names: string[];
    try {
        names = await readdir(dir);
    } catch {
        return [];
    }
    const entries = await Promise.all(
        names
            .filter((n) => PLAN_NAME.test(n))
            .map(async (file) => {
                try {
                    const s = await stat(join(dir, file));
                    return s.isFile() ? { file, ms: s.mtimeMs } : null;
                } catch {
                    return null;
                }
            }),
    );
    return entries
        .filter((e) => e !== null)
        .toSorted((a, b) => b.ms - a.ms || a.file.localeCompare(b.file))
        .map((e) => ({ file: e.file, modified: new Date(e.ms).toISOString() }));
}

function send(res: ServerResponse, status: number, body: string | Buffer = ""): void {
    res.statusCode = status;
    if (status === 200) res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.end(body);
}

/** The middleware: answers under `/data/plans/`, passes anything else on. */
export function servePlans(dir: string) {
    return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
        const path = req.url?.split("?")[0] ?? "";
        if (!path.startsWith(PLANS_URL)) {
            next();
            return;
        }
        if (req.method !== undefined && req.method !== "GET" && req.method !== "HEAD") {
            send(res, 405);
            return;
        }
        let name: string;
        try {
            name = decodeURIComponent(path.slice(PLANS_URL.length));
        } catch {
            send(res, 404);
            return;
        }
        if (name === "") {
            void listPlans(dir).then((plans) => send(res, 200, JSON.stringify({ plans })));
            return;
        }
        if (!PLAN_NAME.test(name)) {
            send(res, 404);
            return;
        }
        readFile(join(dir, name)).then(
            (bytes) => send(res, 200, bytes),
            () => send(res, 404),
        );
    };
}
