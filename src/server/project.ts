// A project's address, `owner/name`, checked strictly: it comes from a URL or a text box and goes on
// to name a folder and a question to the source, so only what a repository can be called passes. Pure:
// the server and the page (snapshot.ts, Home.tsx) share it.

export interface Project {
    readonly owner: string;
    readonly name: string;
}

const OWNER = /^[a-z0-9][a-z0-9_-]{0,38}$/i;
const NAME = /^[a-z0-9._-]{1,100}$/i;
/** Names Windows keeps for devices, whatever follows the first dot: no folder can have one. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/;

/** The project an owner and a name make, or null if either can't be one. Nothing is decoded: a `%` is refused. */
export function projectOf(owner: string | undefined, name: string | undefined): Project | null {
    if (owner === undefined || name === undefined) return null;
    if (!OWNER.test(owner) || !NAME.test(name) || name === "." || name === "..") return null;
    return { owner, name };
}

/** The project a person typed as `owner/name`, spaces round it ignored, or null. */
export function parseProject(text: string): Project | null {
    const [owner, name, extra] = text.trim().split("/");
    return extra === undefined ? projectOf(owner, name) : null;
}

/** The project a page's path names, `/owner/name` (a last slash allowed), or null. */
export function projectAt(path: string): Project | null {
    const [first, owner, name, last, extra] = path.split("/");
    if (first !== "" || (last !== undefined && last !== "") || extra !== undefined) return null;
    return projectOf(owner, name);
}

/** `owner/name`. */
export function projectName(p: Project): string {
    return `${p.owner}/${p.name}`;
}

/**
 * One part of a project's name as a folder: lower case, since the names ignore case and so do
 * Windows' and macOS' file systems; one Windows can't have (a device's, or a last dot, which it
 * drops) goes between tildes, which no name holds.
 */
export function folderOf(part: string): string {
    const low = part.toLowerCase();
    return DEVICE.test(low) || low.endsWith(".") ? `~${low}~` : low;
}

/** The part a folder stands for (`folderOf` read back, in lower case). */
export function partOf(folder: string): string {
    return folder.startsWith("~") && folder.endsWith("~") ? folder.slice(1, -1) : folder;
}
