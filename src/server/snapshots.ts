// The saved snapshots, one file per project (`<folder>/<source>/<owner>/<name>/input.json`), and
// refreshing them from the source: one fetch at a time per project, shared by whoever asks meanwhile,
// and none for a snapshot under 30 seconds old, unless it's asked for anew. The person's own projects are asked for alike, never saved (.claude/rules/stack.md).
import { mkdir, readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Input } from "../../schema/input.ts";
import { formatProblem } from "../core/problems.ts";
import { parseJson, validateInput } from "../core/validate.ts";
import { folderOf, parseProject, partOf, projectName, projectOf, type Project } from "./project.ts";
import { SourceError, type Listed, type Progress, type Source } from "./source.ts";
import { writeAtomic } from "./write.ts";

/** A snapshot younger than this is reused: a reload just after another fetches nothing. */
export const FRESH_MS = 30_000;

/** A project opened before, for the home page. */
export interface Opened {
    /** `owner/name`, its address. */
    readonly name: string;
    /** When its snapshot was taken. */
    readonly asOf: string;
}

export interface Snapshots {
    /** The project's saved snapshot, as JSON text, or null if there's none that can be read. */
    saved(project: Project): Promise<string | null>;
    /** An up-to-date snapshot, as JSON text: the saved one if it's fresh, else a new one, saved. Rejects with a `SourceError`. `progress` hears how far the fetch has got, at once if it's one already under way. `anew` takes no saved one, however fresh (#165). */
    refresh(project: Project, progress?: (at: Progress) => void, anew?: boolean): Promise<string>;
    /** The projects with a snapshot, the latest first. Reads the saved files only. */
    opened(): Promise<Opened[]>;
    /** The projects the person can reach, read from the source. Rejects with a `SourceError`. */
    mine(): Promise<Listed[]>;
}

/** A fetch under way: whoever shares it hears its counts, the last one first. */
interface Run {
    readonly done: Promise<string>;
    readonly heard: Set<(at: Progress) => void>;
    at: Progress | null;
}

export function createSnapshots(folder: string, source: Source, now: () => number = Date.now): Snapshots {
    const root = resolve(folder, source.kind);
    const running = new Map<string, Run>();
    let listing: Promise<Listed[]> | null = null;

    const fileOf = (project: Project): string => {
        const file = join(root, folderOf(project.owner), folderOf(project.name), "input.json");
        // The names are checked already (`projectOf`); this holds even if a caller forgets to.
        const parts = relative(root, file).split(sep);
        if (parts.length !== 3 || parts.includes("..")) throw new Error("A snapshot outside its folder.");
        return file;
    };
    /** A saved file's text and input, or null where it's missing, cut short or of another version. */
    const read = async (project: Project): Promise<{ text: string; input: Input } | null> => {
        let text: string;
        try {
            text = await readFile(fileOf(project), "utf8");
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
            throw e;
        }
        const parsed = parseJson(text);
        if (!parsed.ok) return null;
        const result = validateInput(parsed.value);
        return result.ok ? { text, input: result.doc } : null;
    };
    const fetchNew = async (project: Project, progress: (at: Progress) => void, anew: boolean): Promise<string> => {
        const last = anew ? null : await read(project);
        if (last !== null) {
            const age = now() - Date.parse(last.input.source.asOf);
            // On one line, however the file has it: it's a line of the refresh's answer (http.ts).
            if (age >= 0 && age < FRESH_MS) return JSON.stringify(last.input) + "\n";
        }
        const input = await source.snapshot(project, progress);
        const result = validateInput(input);
        if (!result.ok) {
            const first = result.problems[0];
            throw new SourceError(
                `What was read isn't a valid input${first === undefined ? "" : ` (${formatProblem(first)})`}.`,
            );
        }
        const text = JSON.stringify(input) + "\n";
        const file = fileOf(project);
        await mkdir(dirname(file), { recursive: true });
        await writeAtomic(file, text);
        return text;
    };

    /** Only what has an address here: a name `projectOf` refuses couldn't be opened. */
    const list = async (): Promise<Listed[]> => (await source.projects()).filter((p) => parseProject(p.name) !== null);

    return {
        async saved(project) {
            return (await read(project))?.text ?? null;
        },
        refresh(project, progress, anew = false) {
            const key = projectName(project).toLowerCase();
            const shared = running.get(key);
            if (shared !== undefined) {
                if (progress !== undefined) {
                    shared.heard.add(progress);
                    if (shared.at !== null) progress(shared.at);
                }
                return shared.done;
            }
            const heard = new Set(progress === undefined ? [] : [progress]);
            const tell = (at: Progress) => {
                run.at = at;
                for (const hear of heard) hear(at);
            };
            const run: Run = {
                done: fetchNew(project, tell, anew).finally(() => running.delete(key)),
                heard,
                at: null,
            };
            running.set(key, run);
            return run.done;
        },
        mine() {
            listing ??= list().finally(() => (listing = null));
            return listing;
        },
        async opened() {
            const found = await Promise.all(
                (await foldersIn(root)).map(async (owner) =>
                    Promise.all(
                        (await foldersIn(join(root, owner))).map(async (name): Promise<Opened | null> => {
                            const project = projectOf(partOf(owner), partOf(name));
                            if (project === null) return null;
                            const from = await sourceOf(join(root, owner, name, "input.json"));
                            if (from === null) return null;
                            // The folder's in lower case: the snapshot has the name as it's written,
                            // unless the project has moved, when its address stays the one asked for.
                            const address = projectName(project);
                            const same = from.name?.toLowerCase() === address;
                            return { name: same ? from.name! : address, asOf: from.asOf };
                        }),
                    ),
                ),
            );
            return found
                .flat()
                .filter((o) => o !== null)
                .toSorted((a, b) => Date.parse(b.asOf) - Date.parse(a.asOf) || (a.name < b.name ? -1 : 1));
        },
    };
}

async function foldersIn(folder: string): Promise<string[]> {
    try {
        return (await readdir(folder, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
        return [];
    }
}

/** A saved file's name and age, checked no further: the list needs nothing else. Null if it can't be read. */
async function sourceOf(file: string): Promise<{ name?: string; asOf: string } | null> {
    try {
        const doc = JSON.parse(await readFile(file, "utf8")) as { source?: { name?: unknown; asOf?: unknown } } | null;
        const { name, asOf } = doc?.source ?? {};
        if (typeof asOf !== "string" || Number.isNaN(Date.parse(asOf))) return null;
        return typeof name === "string" ? { name, asOf } : { asOf };
    } catch {
        return null;
    }
}
