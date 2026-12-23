// The server's own requests, ahead of the app's files (vite.config.ts), in `npm run dev` and `npm run
// start` alike (.claude/rules/stack.md):
//
//   GET  /-/input.json                       the file ISSUE_GRAPH_INPUT names; 204 without one
//   GET  /-/projects                         the projects opened before
//   GET  /-/mine                             the projects the person can reach; 502 with why not
//   GET  /-/projects/<owner>/<name>          its saved snapshot; 204 if there's none
//   POST /-/projects/<owner>/<name>/refresh  an up-to-date snapshot, once it's there; 502 with why not
//   GET  /<owner>/<name>                     the app's page
//
// `-` can't be an owner's name, so these hide no repository's page. A refresh and the
// person's own list run a program, so everything under /-/ answers this machine's own page alone.
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { projectAt, projectOf } from "./project.ts";
import type { Snapshots } from "./snapshots.ts";
import { SourceError } from "./source.ts";

export type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

const HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Whether a request comes from the app's own page, or from no page at all (a command line): its Host
 * names this machine (another website can point its own name here), and a browser that says where it
 * comes from says here.
 */
export function fromHere(req: Pick<IncomingMessage, "headers">): boolean {
    const { host, origin } = req.headers;
    if (host === undefined || !HOSTS.has(host.replace(/:\d+$/, "").toLowerCase())) return false;
    if (origin !== undefined && origin.toLowerCase() !== `http://${host.toLowerCase()}`) return false;
    const site = req.headers["sec-fetch-site"];
    return site === undefined || site === "same-origin" || site === "none";
}

function send(res: ServerResponse, status: number, body?: string): void {
    res.statusCode = status;
    res.setHeader("Cache-Control", "no-store");
    if (body !== undefined) res.setHeader("Content-Type", "application/json");
    res.end(body);
}

const refuse = (res: ServerResponse, status: number, message: string) => send(res, status, JSON.stringify({ message }));

/** `inputFile`: the file ISSUE_GRAPH_INPUT names, or null. */
export function createHandler(snapshots: Snapshots, inputFile: string | null): Handler {
    const answer = async (req: IncomingMessage, res: ServerResponse, path: string): Promise<void> => {
        if (!fromHere(req)) return refuse(res, 403, "Only the app's own page may ask this.");
        const [, , what, owner, name, action, extra] = path.split("/");
        const refresh = action === "refresh";
        const wanted = refresh ? "POST" : "GET";
        if (["/-/input.json", "/-/projects", "/-/mine"].includes(path) || (what === "projects" && name !== undefined)) {
            if (req.method !== wanted) {
                res.setHeader("Allow", wanted);
                return refuse(res, 405, `This takes ${wanted}.`);
            }
        }
        if (path === "/-/input.json") {
            if (inputFile === null) return send(res, 204);
            let text: string;
            try {
                text = await readFile(inputFile, "utf8");
            } catch {
                return refuse(res, 404, "The file ISSUE_GRAPH_INPUT names can't be read.");
            }
            return send(res, 200, text);
        }
        if (path === "/-/projects") return send(res, 200, JSON.stringify(await snapshots.opened()));
        if (path === "/-/mine") return send(res, 200, JSON.stringify(await snapshots.mine()));
        if (what !== "projects" || name === undefined || (action !== undefined && !refresh) || extra !== undefined)
            return refuse(res, 404, "There's nothing here.");
        const project = projectOf(owner, name);
        if (project === null) return refuse(res, 400, "That isn't an owner/name.");
        if (refresh) return send(res, 200, await snapshots.refresh(project));
        const text = await snapshots.saved(project);
        return text === null ? send(res, 204) : send(res, 200, text);
    };
    return (req, res, next) => {
        const path = (req.url ?? "").split("?")[0]!;
        if (path === "/-" || path.startsWith("/-/")) {
            answer(req, res, path).catch((e: unknown) => {
                if (e instanceof SourceError) refuse(res, 502, e.message);
                else refuse(res, 500, `The app's server failed: ${e instanceof Error ? e.message : String(e)}`);
            });
            return;
        }
        // A project's page is the app's one page, whatever its name ends in (`.js`, `.css`).
        if (req.method === "GET" && req.headers.accept?.includes("text/html") === true && projectAt(path) !== null) {
            // Not inside another website's frame, where opening it would refresh the project unseen.
            res.setHeader("X-Frame-Options", "SAMEORIGIN");
            req.url = "/index.html";
        }
        next();
    };
}
