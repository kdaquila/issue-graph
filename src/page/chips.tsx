// The small shared pieces: a status chip, a parent's bar of its leaves' statuses, and an item chip
// that jumps to the item. A status is a plain label (#8): its chip shows its name, coloured only by
// its category (open, active or closed). The status chip and the leaves' bar stay plain spans, as
// the graph's cards draw them hundreds of times; the item chip, a control in the panel, is MUI's
// Chip (#394).
import Chip from "@mui/material/Chip";
import type { StatusCategory } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import { label } from "../core/model.ts";
import { leafStatuses } from "./describe.ts";
import { useGraph } from "./store.ts";

/** The CSS class of a status category's colours (style.css): c-open, c-active, c-closed. */
export function categoryClass(category: StatusCategory | undefined): string {
    return `c-${category ?? "open"}`;
}

/** The class of an item's status's category. */
export function itemClass(analysis: Analysis, id: string): string {
    return categoryClass(analysis.model.status.get(id)?.category);
}

/** An item's status's name. */
export function statusName(analysis: Analysis, id: string): string {
    return analysis.model.status.get(id)?.name ?? "No status";
}

export function StatusChip({ id }: { id: string }) {
    const analysis = useGraph((s) => s.analysis);
    if (analysis === null) return null;
    return <span className={`chip ${itemClass(analysis, id)}`}>{statusName(analysis, id)}</span>;
}

/**
 * A parent's leaves, as a bar of their statuses in the statuses' order, with the counts in its name.
 * A span, since it sits inside a card's main button (#64), which describes itself by it (`elementId`).
 */
export function LeafBar({ id, elementId }: { id: string; elementId?: string }) {
    const analysis = useGraph((s) => s.analysis);
    if (analysis === null) return null;
    const counts = leafStatuses(analysis, id);
    if (counts.length === 0) return null;
    const words = counts.map(({ status, n }) => `${n} ${status.name}`).join(", ");
    return (
        <span id={elementId} className="leafbar" role="img" aria-label={`Leaves: ${words}`} title={`Leaves: ${words}`}>
            {counts.map(({ status, n }) => (
                <span key={status.id} className={categoryClass(status.category)} style={{ flexGrow: n }} />
            ))}
        </span>
    );
}

/**
 * An item as a chip coloured by its status's category; a click jumps to it, or does `onClick` (an
 * arrow's end only brings its card into view, #31), `title` then saying what.
 */
export function ItemChip({
    id,
    withTitle = false,
    onClick,
    title,
}: {
    id: string;
    withTitle?: boolean;
    onClick?: () => void;
    title?: string;
}) {
    const analysis = useGraph((s) => s.analysis);
    const jump = useGraph((s) => s.jump);
    if (analysis === null) return null;
    const item = analysis.model.items.get(id);
    const key = label(analysis.model, id);
    return (
        <Chip
            size="small"
            className={`ichip ${itemClass(analysis, id)}`}
            title={`${key} ${item?.title ?? ""} (${statusName(analysis, id)})${title === undefined ? "" : `: ${title}`}`}
            onClick={onClick ?? (() => jump(id))}
            label={
                <>
                    {key}
                    {withTitle && item !== undefined ? <span className="ichip-title"> {item.title}</span> : null}
                </>
            }
        />
    );
}

/** "Edited", on an item a pending edit changes (#361). */
export function ChangeChip({ id }: { id: string }) {
    const edited = useGraph((s) => s.marks.items.has(id));
    if (!edited) return null;
    return <span className="chip change edited">Edited</span>;
}
