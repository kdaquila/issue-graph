// The fields Manage fields lists (#92): the optional ones an input defines, each with one switch that
// governs the Filters menu, the Details panel and Card chip (#107, #110). Ids are the filters' own (filters.ts), so a
// field's switch and its filter are keyed alike and what Manage filters saved (#77) still reads.
// The core (Title, Body, Status, Type, Parent, Blocked by, Blocks, Children) is never listed.
import type { Input } from "../../schema/input.ts";
import { fieldFacet, STATUS } from "./filters.ts";

/** One field Manage fields lists: its id (a filter's, where it has one) and its name. */
export interface ManagedField {
    readonly id: string;
    readonly name: string;
}

/** Always shown, so never listed or hidden: Status and Type stay in the Filters menu. */
export const CORE_FIELDS: ReadonlySet<string> = new Set([STATUS, "type"]);

/**
 * The fields an input lets Manage fields hide, in the Details panel's order: the input's own fields
 * as listed (any kind: a text field shows in Details though it filters nothing), then Milestone,
 * Labels, Assignees and Author, each where the metadata offers it.
 */
export function managedFields(input: Input): ManagedField[] {
    const { meta } = input;
    const out: ManagedField[] = (meta.fields ?? []).map((f) => ({ id: fieldFacet(f.id), name: f.name }));
    if ((meta.milestones ?? []).length > 0) out.push({ id: "milestone", name: "Milestone" });
    if ((meta.labels ?? []).length > 0) out.push({ id: "labels", name: "Labels" });
    if ((meta.people ?? []).length > 0) {
        out.push({ id: "assignees", name: "Assignees" });
        out.push({ id: "author", name: "Author" });
    }
    return out;
}
