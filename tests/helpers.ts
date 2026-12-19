import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** A path under issue-graph/, from a path relative to it. */
export function here(path: string): string {
    return fileURLToPath(new URL(`../${path}`, import.meta.url));
}

/** A JSON file under issue-graph/, parsed. */
export function readJson(path: string): unknown {
    return JSON.parse(readFileSync(here(path), "utf8"));
}
