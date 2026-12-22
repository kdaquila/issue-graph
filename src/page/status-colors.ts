// The app's own status colours: GitHub's, for a status whose input gives it none (GitHub's API gives
// its statuses no colour). A status's own colour from the input always wins. This is the one place
// to change them, and where a customised set would later come in.
// Pure: no DOM, no React, no MUI (.claude/rules/page.md).
import type { Status, StatusCategory } from "../../schema/input.ts";

/** The colours, as `cssColor` reads them: hex codes. */
const GREEN = "#238636";
const PURPLE = "#8957e5";
const GRAY = "#656c76";

/** What each category's statuses take. */
const BY_CATEGORY: Readonly<Record<StatusCategory, string>> = {
    open: GREEN,
    active: GREEN,
    closed: PURPLE,
};

/**
 * The statuses that differ from their category's colour, by name (lower case, single spaces): the
 * category can't tell Draft from Backlog, nor Not planned from Done.
 */
const BY_NAME: ReadonlyMap<string, string> = new Map([
    ["draft", GRAY],
    ["not planned", GRAY],
    ["duplicate", GRAY],
]);

/** A status's default colour: its name's where it has one, else its category's. */
export function statusColor({ name, category }: Pick<Status, "name" | "category">): string {
    const key = name
        .trim()
        .toLowerCase()
        .replace(/[\s_-]+/g, " ");
    return BY_NAME.get(key) ?? BY_CATEGORY[category];
}
