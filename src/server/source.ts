// What the server asks a tracker for: one whole snapshot of a project. The one implementation is
// GitHub's (recipes/github/source.ts), handed to the server by vite.config.ts; nothing here, in the
// core or on the page names it.
import type { Input } from "../../schema/input.ts";
import type { Project } from "./project.ts";

export interface Source {
    /** The folder its snapshots go in, under `.data/`: a plain lower-case word. */
    readonly kind: string;
    /** Reads the project, never writing to the tracker. Rejects with a `SourceError` that says why it couldn't. */
    snapshot(project: Project): Promise<Input>;
}

/** Why a source couldn't be read, its message in plain words for the person at the page. */
export class SourceError extends Error {}
