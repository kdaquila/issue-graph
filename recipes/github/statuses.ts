// The app's own four statuses, each standing for some of GitHub's defaults: this is the one place to
// change which goes where. A status that isn't one of these keeps its own name.
// Pure (.claude/rules/github-recipe.md).
import type { StatusCategory } from "../../schema/input.ts";

interface Group {
    readonly name: string;
    readonly category: StatusCategory;
    /** GitHub's names for what it stands for, in lower case. */
    readonly from: readonly string[];
}

const GROUPS: readonly Group[] = [
    { name: "Todo", category: "open", from: ["draft", "backlog", "todo"] },
    { name: "In Progress", category: "active", from: ["in progress", "in review"] },
    { name: "Done", category: "closed", from: ["done"] },
    { name: "Cancelled", category: "closed", from: ["not planned", "duplicate"] },
];

/**
 * The name the app shows for a status of GitHub's: its group's, or its own where it's in none. One
 * with a default's name but another category isn't the default, so it's left alone.
 */
export function shownAs(name: string, category: StatusCategory): string {
    const key = name.trim().toLowerCase();
    return GROUPS.find((g) => g.category === category && g.from.includes(key))?.name ?? name;
}
