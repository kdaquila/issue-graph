// What the home page lists and its box finds (#147). Pure: Home.tsx draws it.
import { parseProject, projectName } from "../server/project.ts";
import type { Opened } from "../server/snapshots.ts";
import type { Listed } from "../server/source.ts";

/** A repository in the list: what's known of it so far. */
export interface Row {
    readonly name: string;
    /** How many of its issues are open, once the source has said. */
    readonly open?: number;
    /** When its snapshot was taken, if it was opened before. */
    readonly asOf?: string;
}

/** A repository the box offers: one of the person's, one opened before, or the `owner/name` typed. */
export interface Choice {
    readonly name: string;
    readonly listed?: Listed;
    /** Offered only because it was typed. */
    readonly typed?: boolean;
}

const key = (r: { readonly name: string }) => r.name.toLowerCase();

/**
 * The list: those opened before, the latest first, then the person's others with issues, in the
 * source's order. The first are known at once, so the rest joining later move none of them. One
 * that's archived or has no issues is listed only once it has been opened.
 */
export function rowsOf(opened: readonly Opened[], mine: readonly Listed[]): Row[] {
    const known = new Map(mine.map((m) => [key(m), m]));
    const before = new Set(opened.map(key));
    return [
        ...opened.map((o) => {
            const open = known.get(key(o))?.open;
            return open === undefined ? o : { ...o, open };
        }),
        ...mine
            .filter((m) => m.total > 0 && !m.archived && !before.has(key(m)))
            .map(({ name, open }) => ({ name, open })),
    ];
}

/**
 * What the box offers for what's typed: the repository it names in full first, one of these or not
 * (`acme/app` is never taken for `acme/app-old`), then every one whose `owner/name` holds it. With nothing typed, all of them.
 */
export function choices(text: string, opened: readonly Opened[], mine: readonly Listed[]): Choice[] {
    const known = new Map(mine.map((m) => [key(m), m]));
    const before = new Set(opened.map(key));
    // In the list's order, so those that come later never take the first place from one already offered.
    const all: Choice[] = [
        ...opened.map((o) => {
            const m = known.get(key(o));
            return m === undefined ? { name: o.name } : { name: o.name, listed: m };
        }),
        ...mine.filter((m) => !before.has(key(m))).map((m) => ({ name: m.name, listed: m })),
    ];
    const wanted = text.trim().toLowerCase();
    if (wanted === "") return all;
    const project = parseProject(text);
    const typed: Choice[] = project === null ? [] : [{ name: projectName(project), typed: true }];
    const exact = all.filter((c) => key(c) === wanted);
    return [...(exact.length > 0 ? exact : typed), ...all.filter((c) => key(c) !== wanted && key(c).includes(wanted))];
}

/** What's said beside a choice. */
export function noteOf({ listed, typed }: Choice): string {
    if (typed === true) return "as typed";
    if (listed === undefined) return "opened before";
    const issues = listed.total === 0 ? "no issues" : `${listed.open} open`;
    return listed.archived ? `${issues}, archived` : issues;
}
