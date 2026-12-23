// What the page asks its local server for (src/server/http.ts), read and validated: a repository's
// saved snapshot and a refreshed one, the repositories opened before and the person's own, or a
// developer's one file.
import type { Input } from "../../schema/input.ts";
import type { Problem } from "../core/problems.ts";
import { formatProblem } from "../core/problems.ts";
import { parseJson, validateInput } from "../core/validate.ts";
import { projectName, type Project } from "../server/project.ts";
import type { Opened } from "../server/snapshots.ts";
import type { Listed } from "../server/source.ts";

/** Where the server offers the file ISSUE_GRAPH_INPUT names, and the repositories. */
export const INPUT_URL = "/-/input.json";
export const PROJECTS_URL = "/-/projects";
export const MINE_URL = "/-/mine";

/** What the page shows in the graph's place, or the graph (`ready`). */
export type Loaded =
    | { state: "loading" }
    /** The home page: the server serves no file, or the address is `lost`, neither `/` nor a repository's. */
    | { state: "home"; lost?: boolean }
    /** A developer's file that isn't there. */
    | { state: "missing" }
    | { state: "refused"; problems: Problem[] }
    /** A repository's first visit: nothing saved, so its first snapshot is being read. */
    | { state: "reading" }
    /** A first visit that couldn't be read, and why. */
    | { state: "failed"; reason: string }
    | { state: "ready"; input: Input };

/** The input's text, validated. */
export function readInput(text: string): Loaded {
    const parsed = parseJson(text);
    if (!parsed.ok) return { state: "refused", problems: parsed.problems };
    const result = validateInput(parsed.value);
    return result.ok ? { state: "ready", input: result.doc } : { state: "refused", problems: result.problems };
}

/** Fetches and validates the developer's file, or finds there's none: the home page. */
export async function loadInput(fetcher: typeof fetch = fetch): Promise<Loaded> {
    const response = await fetcher(INPUT_URL, { cache: "no-store" });
    if (response.status === 204) return { state: "home" };
    if (response.status === 404) return { state: "missing" };
    if (!response.ok) {
        return { state: "refused", problems: [{ path: "$", message: `The server answered ${response.status}.` }] };
    }
    return readInput(await response.text());
}

const urlOf = (project: Project) => `${PROJECTS_URL}/${projectName(project)}`;

/** Asks the server; a server that doesn't answer is said as such, not in the browser's words. */
async function ask(fetcher: typeof fetch, url: string, init?: RequestInit): Promise<Response> {
    let response: Response;
    try {
        response = await fetcher(url, { cache: "no-store", ...init });
    } catch {
        throw new Error("The app's own server doesn't answer. Is `npm run serve` still running?");
    }
    if (response.ok) return response;
    const said = (await response.json().catch(() => null)) as { message?: unknown } | null;
    throw new Error(typeof said?.message === "string" ? said.message : `The server answered ${response.status}.`);
}

/** The repository's saved snapshot, or null if there's none to show. */
export async function loadSaved(fetcher: typeof fetch, project: Project): Promise<Input | null> {
    const response = await ask(fetcher, urlOf(project));
    if (response.status === 204) return null;
    const got = readInput(await response.text());
    return got.state === "ready" ? got.input : null;
}

/** An up-to-date snapshot, once the server has it: one request, answered when it's done. */
export async function refresh(fetcher: typeof fetch, project: Project): Promise<Input> {
    const response = await ask(fetcher, `${urlOf(project)}/refresh`, { method: "POST" });
    const got = readInput(await response.text());
    if (got.state === "ready") return got.input;
    const first = got.state === "refused" ? got.problems[0] : undefined;
    throw new Error(`The snapshot was refused${first === undefined ? "" : ` (${formatProblem(first)})`}.`);
}

/** The repositories opened before, the latest first. */
export async function loadOpened(fetcher: typeof fetch): Promise<Opened[]> {
    return (await (await ask(fetcher, PROJECTS_URL)).json()) as Opened[];
}

/** The repositories the person can reach, the latest worked on first: a second or two, as the source is asked. */
export async function loadMine(fetcher: typeof fetch): Promise<Listed[]> {
    return (await (await ask(fetcher, MINE_URL)).json()) as Listed[];
}

/** An error's message, for the page. */
export function reasonOf(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}
