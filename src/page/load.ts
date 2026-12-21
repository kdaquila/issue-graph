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
