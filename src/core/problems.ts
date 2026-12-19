// What's wrong with a document: a JSON path and a plain sentence, so it can be copied back to
// the agent that made the file.

/** One thing wrong with a document. */
export interface Problem {
    /** Where, as a JSON path such as `$.items[3].parent`. */
    readonly path: string;
    /** What's wrong, as a plain sentence. */
    readonly message: string;
}

/** A segment of a path: a key or an index. */
export type Segment = string | number;

const BARE_KEY = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** A path as `$.items[3].parent`; a key that isn't a plain name is quoted: `$.ext["my-ns"]`. */
export function jsonPath(segments: readonly Segment[]): string {
    let out = "$";
    for (const s of segments) {
        if (typeof s === "number") out += `[${s}]`;
        else if (BARE_KEY.test(s)) out += `.${s}`;
        else out += `[${JSON.stringify(s)}]`;
    }
    return out;
}

/** A JSON Pointer's segments (`/items/3/parent` → `["items", 3, "parent"]`); digits are indexes. */
export function pointerSegments(pointer: string): Segment[] {
    if (pointer === "") return [];
    return pointer
        .slice(1)
        .split("/")
        .map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"))
        .map((s) => (/^(0|[1-9][0-9]*)$/.test(s) ? Number(s) : s));
}

/** A problem's one-line form: `$.items[3].parent: Item "7"'s parent "9" isn't an item in the file.` */
export function formatProblem(problem: Problem): string {
    return `${problem.path}: ${problem.message}`;
}
