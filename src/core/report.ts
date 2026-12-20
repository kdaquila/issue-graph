// The analysis as text, for agents: `#n [Status] title` lines under a heading per section
// (.claude/rules/analysis.md).
import type { Analysis } from "./analyse.ts";
import type { Check } from "./checks.ts";
import { ancestors, label } from "./model.ts";

export const SECTIONS = {
    critical: "Critical path",
    cycles: "Cycles",
    checks: "Checks",
} as const;

export type Section = keyof typeof SECTIONS;

export const SECTION_NAMES = Object.keys(SECTIONS) as Section[];

/** `#n [Status] title`: the item's key (else its id), its stored status's name and its title. */
export function itemLine(a: Analysis, id: string): string {
    const m = a.model;
    return `${label(m, id)} [${m.status.get(id)?.name ?? "no status"}] ${m.items.get(id)?.title ?? ""}`;
}

/** `(under #W › #E)`, or nothing at the top. */
function under(a: Analysis, id: string): string {
    const up = ancestors(a.model, id).toReversed();
    return up.length === 0 ? "" : ` (under ${up.map((x) => label(a.model, x)).join(" › ")})`;
}

function count(n: number, one: string, many = `${one}s`): string {
    return `${n} ${n === 1 ? one : many}`;
}

/** A check in one line: `error: …`. */
export function checkLine(check: Check): string {
    return `${check.level}: ${check.message}`;
}

/** One section's lines under its heading ("None" if it's empty). */
export function sectionLines(a: Analysis, section: Section): string[] {
    const body: string[] = [];
    switch (section) {
        case "critical":
            if (a.critical.path.length > 0) {
                const note = a.cycles.length > 0 ? "; links inside a cycle left out" : "";
                body.push(`  ${count(a.critical.length, "item")}${note}:`);
                for (const id of a.critical.path) body.push(`    ${itemLine(a, id)}${under(a, id)}`);
            }
            break;
        case "cycles":
            for (const c of a.cycles) body.push(`  ${c.map((id) => itemLine(a, id)).join(" <-> ")}`);
            break;
        case "checks":
            for (const c of a.checks) body.push(`  ${checkLine(c)}`);
            break;
    }
    return [`${SECTIONS[section]}:`, ...(body.length > 0 ? body : ["  None"])];
}

/** The report: every section, or the ones asked for. */
export function report(a: Analysis, only: readonly Section[] = SECTION_NAMES): string {
    return only.map((s) => sectionLines(a, s).join("\n")).join("\n\n");
}
