// The app's own status colours, for a status whose input gives it none (GitHub's API gives its
// statuses no colour). A status's own colour from the input always wins. This is the one place to
// change them, and where a customised set would later come in.
// Pure: no DOM, no React, no MUI (.claude/rules/page.md).
import type { Status, StatusCategory } from "../../schema/input.ts";

/** The colours, as `cssColor` reads them: hex codes. */
const BLUE = "#1f6feb";
const GREEN = "#238636";
const PURPLE = "#8957e5";
const RED = "#da3633";

/** What each category's statuses take. */
const BY_CATEGORY: Readonly<Record<StatusCategory, string>> = {
    open: BLUE,
    active: GREEN,
    closed: PURPLE,
};

/** The closed statuses that say the work won't be done, by name (lower case, single spaces): the category can't. */
const DROPPED: ReadonlySet<string> = new Set(["cancelled", "canceled", "not planned", "duplicate"]);

/** A status's default colour: its category's, but red for work that was dropped. */
export function statusColor({ name, category }: Pick<Status, "name" | "category">): string {
    const key = name
        .trim()
        .toLowerCase()
        .replace(/[\s_-]+/g, " ");
    return category === "closed" && DROPPED.has(key) ? RED : BY_CATEGORY[category];
}
