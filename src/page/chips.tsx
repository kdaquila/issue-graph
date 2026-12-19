// The small shared pieces: a state chip, a parent's bar of its leaves' states, and an item chip
// that jumps to the item. The state chip and the leaves' bar stay plain spans, as the graph's cards
// draw them hundreds of times; the item chip, a control in the panel, is MUI's Chip (#394).
import Chip from "@mui/material/Chip";
import { label } from "../core/model.ts";
import { STATES, STATE_NAMES, stateLabel, type State } from "../core/states.ts";
import { leafStates } from "./describe.ts";
import { useGraph } from "./store.ts";

/** The CSS class of a state's colours (style.css): s-ready, s-inProgress, … */
export function stateClass(state: State | undefined): string {
    return `s-${state ?? "ready"}`;
}

export function StateChip({ id }: { id: string }) {
    const analysis = useGraph((s) => s.analysis);
    if (analysis === null) return null;
    const state = analysis.states.get(id);
    return <span className={`chip ${stateClass(state)}`}>{stateLabel(analysis.model, analysis.states, id)}</span>;
}

/** A parent's leaves, as a bar of their states in STATES' order, with the counts in its name. */
export function LeafBar({ id }: { id: string }) {
    const analysis = useGraph((s) => s.analysis);
    if (analysis === null) return null;
    const counts = leafStates(analysis, id);
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    if (total === 0) return null;
    const words = STATES.filter((s) => counts.has(s))
        .map((s) => `${counts.get(s)} ${STATE_NAMES[s].toLowerCase()}`)
        .join(", ");
    return (
        <div className="leafbar" role="img" aria-label={`Leaves: ${words}`} title={`Leaves: ${words}`}>
            {STATES.filter((s) => counts.has(s)).map((s) => (
                <span key={s} className={stateClass(s)} style={{ flexGrow: counts.get(s) }} />
            ))}
        </div>
    );
}

/** An item as a chip coloured by its state; a click jumps to it. */
export function ItemChip({ id, withTitle = false }: { id: string; withTitle?: boolean }) {
    const analysis = useGraph((s) => s.analysis);
    const jump = useGraph((s) => s.jump);
    if (analysis === null) return null;
    const item = analysis.model.items.get(id);
    const key = label(analysis.model, id);
    const words = stateLabel(analysis.model, analysis.states, id);
    return (
        <Chip
            size="small"
            className={`ichip ${stateClass(analysis.states.get(id))}`}
            title={`${key} ${item?.title ?? ""} (${words})`}
            onClick={() => jump(id)}
            label={
                <>
                    {key}
                    {withTitle && item !== undefined ? <span className="ichip-title"> {item.title}</span> : null}
                </>
            }
        />
    );
}

/** "New" or "Edited", on an item a pending edit creates or changes (#361). */
export function ChangeChip({ id }: { id: string }) {
    const mark = useGraph((s) => s.marks.items.get(id));
    if (mark === undefined) return null;
    return <span className={`chip change ${mark}`}>{mark === "new" ? "New" : "Edited"}</span>;
}
