// What the server asks a tracker for: one whole snapshot of a project, and which projects the person
// at the page can reach. The one implementation is GitHub's (recipes/github/source.ts), handed to the server by vite.config.ts; nothing here, in the
// core or on the page names it.
import type { Input } from "../../schema/input.ts";
import type { Project } from "./project.ts";

/** A project the person can reach, for the home page. */
export interface Listed {
    /** `owner/name`, its address. */
    readonly name: string;
    /** How many of its issues are open. */
    readonly open: number;
    /** How many issues it has, open or closed. */
    readonly total: number;
    /** Put away at the source: found by the home page's search, not listed. */
    readonly archived: boolean;
}

/** How far a reading has got: `read` of the project's `total` issues, more than none. */
export interface Progress {
    readonly read: number;
    readonly total: number;
}

export interface Source {
    /** The folder its snapshots go in, under `.data/`: a plain lower-case word. */
    readonly kind: string;
    /**
     * Reads the project, never writing to the tracker. Rejects with a `SourceError` that says why it
     * couldn't. `progress` hears how far it has got (#163), once the total is known: never fewer than
     * before, nor more than the total.
     */
    snapshot(project: Project, progress?: (at: Progress) => void): Promise<Input>;
    /** The projects the person can reach, the latest worked on first. Rejects as `snapshot` does. */
    projects(): Promise<Listed[]>;
}

/** Why a source couldn't be read, its message in plain words for the person at the page. */
export class SourceError extends Error {}
