// Loading the input the local server offers, validated. The graph page (#359) builds on this.
import type { Input } from "../../schema/input.ts";
import type { Problem } from "../core/problems.ts";
import { parseJson, validateInput } from "../core/validate.ts";

/** Where the local server offers `.data/input.json` (vite.config.ts). */
export const INPUT_URL = "/data/input.json";

export type Loaded =
    | { state: "loading" }
    | { state: "missing" }
    | { state: "refused"; problems: Problem[] }
    | { state: "ready"; input: Input };

/** The input's text, validated. */
export function readInput(text: string): Loaded {
    const parsed = parseJson(text);
    if (!parsed.ok) return { state: "refused", problems: parsed.problems };
    const result = validateInput(parsed.value);
    return result.ok ? { state: "ready", input: result.doc } : { state: "refused", problems: result.problems };
}

/** Fetches and validates the local server's input. */
export async function loadInput(fetcher: typeof fetch = fetch): Promise<Loaded> {
    const response = await fetcher(INPUT_URL, { cache: "no-store" });
    if (response.status === 404) return { state: "missing" };
    if (!response.ok) {
        return { state: "refused", problems: [{ path: "$", message: `The server answered ${response.status}.` }] };
    }
    return readInput(await response.text());
}

/** Where the local server lists the session plans, and serves each (src/plan/serve.ts). */
export const PLANS_URL = "/data/plans/";

/** What the page shows: the server's input, or one of its plans (#1), named in the URL as `?plan=`. */
export type PageSource = { kind: "input" } | { kind: "plan"; file: string };

/** The source a page's address asks for: `?plan=<file>`, else the input. */
export function sourceFromSearch(search: string): PageSource {
    const file = new URLSearchParams(search).get("plan");
    return file === null || file === "" ? { kind: "input" } : { kind: "plan", file };
}

/** The address's query for a source. */
export function searchFor(source: PageSource): string {
    return source.kind === "plan" ? `?plan=${encodeURIComponent(source.file)}` : "";
}

/** The source's text as the server has it now, or what it answered instead. */
export async function fetchSource(
    fetcher: typeof fetch,
    source: PageSource,
): Promise<{ text: string } | { status: number }> {
    const url = source.kind === "plan" ? `${PLANS_URL}${encodeURIComponent(source.file)}` : INPUT_URL;
    const response = await fetcher(url, { cache: "no-store" });
    return response.ok ? { text: await response.text() } : { status: response.status };
}

/** The plan files the server offers, newest first; none if it can't say. */
export async function listPlans(fetcher: typeof fetch): Promise<{ file: string; modified: string }[]> {
    try {
        const response = await fetcher(PLANS_URL, { cache: "no-store" });
        if (!response.ok) return [];
        const body = (await response.json()) as { plans?: unknown };
        return Array.isArray(body.plans)
            ? body.plans.filter(
                  (p): p is { file: string; modified: string } =>
                      typeof p === "object" &&
                      p !== null &&
                      typeof (p as { file?: unknown }).file === "string" &&
                      typeof (p as { modified?: unknown }).modified === "string",
              )
            : [];
    } catch {
        return [];
    }
}
