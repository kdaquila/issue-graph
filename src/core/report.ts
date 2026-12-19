// The analysis as text, for agents: `#n [Status] title` lines under a heading per section
// (.claude/rules/analysis.md).
import type { Analysis } from "./analyse.ts";
import type { Check } from "./checks.ts";
import { ancestors, label } from "./model.ts";
import { STATES, stateLabel, type State } from "./states.ts";

export const SECTIONS = {
    states: "States",
    ready: "Ready",
    critical: "Critical path",
    stalled: "Not ready, holding work up",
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
        case "states": {
            // The states in their order; not ready under each status's own name, as first met in the file.
            const counts = new Map<State, Map<string, number>>();
            for (const id of a.model.items.keys()) {
                const state = a.states.get(id) ?? "ready";
                const names = counts.get(state) ?? new Map<string, number>();
                const name = stateLabel(a.model, a.states, id);
                names.set(name, (names.get(name) ?? 0) + 1);
                counts.set(state, names);
            }
            for (const s of STATES) {
                for (const [name, n] of counts.get(s) ?? []) body.push(`  ${name}: ${count(n, "item")}`);
            }
            break;
        }
        case "ready":
            for (const id of a.ready) body.push(`  ${itemLine(a, id)}${under(a, id)}`);
            if (a.inFlight.length > 0) {
                body.push("  In flight:");
                for (const id of a.inFlight) body.push(`    ${itemLine(a, id)}${under(a, id)}`);
            }
            break;
        case "critical":
            if (a.critical.path.length > 0) {
                const note = a.cycles.length > 0 ? "; links inside a cycle left out" : "";
                body.push(`  ${count(a.critical.length, "item")}${note}:`);
                for (const id of a.critical.path) body.push(`    ${itemLine(a, id)}${under(a, id)}`);
            }
            break;
        case "stalled":
            for (const s of a.stalled) {
                const also =
                    s.folded.length > 0
                        ? `; so ${s.folded.length === 1 ? "does 1" : `do ${s.folded.length}`} of the not-ready items under it`
                        : "";
                body.push(
                    `  ${itemLine(a, s.item)}${under(a, s.item)}: holds up ${count(s.held.length, "item")}${also}`,
                );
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
