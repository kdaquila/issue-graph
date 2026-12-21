// The small shared pieces: a status chip, the cards' chips of the card chip's field (#110), and an
// item chip that jumps to the item. A status is a plain label (#8): outside the cards its chip shows
// its name, coloured only by its category (open, active or closed). The status chip and the cards'
// chips stay plain spans, as the graph's cards draw them hundreds of times; the item chip, a control
// in the panel, is MUI's Chip (#394).
import Chip from "@mui/material/Chip";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { StatusCategory } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import { label } from "../core/model.ts";
import type { Swatch } from "./card-chip.ts";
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
 * The card chip's chips for an item (#110): one per value of the picked field, in its options'
 * order, each in its option's colour, as many as fit on the line, then "+n" naming the rest. A span
 * inside the card's main button, as the old leaves' bar was. It measures before paint: every chip is
 * drawn, and where they overflow the set, as many as fit beside "+n" stay (at least the first, which
 * gives way with an ellipsis). `room` says what else decides the room (the node's width, the edit
 * chips beside it): a change to it measures again.
 */
export function CardChipSet({ chips, room }: { chips: readonly Swatch[]; room: string }) {
    const key = `${chips.map((c) => c.id).join("\u0000")}|${room}`;
    return chips.length === 0 ? null : <ChipFit key={key} chips={chips} />;
}

function ChipFit({ chips }: { chips: readonly Swatch[] }) {
    const ref = useRef<HTMLSpanElement | null>(null);
    const [fit, setFit] = useState<number | null>(null);
    useLayoutEffect(() => {
        const el = ref.current;
        if (el === null || fit !== null || chips.length < 2) return;
        if (el.scrollWidth <= el.clientWidth) return;
        // Room for the chips that fit beside "+n" (its width allowing two digits).
        const gap = 4;
        const room = el.clientWidth - MORE_WIDTH - gap;
        const kids = [...el.children] as HTMLElement[];
        let used = 0;
        let n = 0;
        for (const kid of kids) {
            const w = kid.offsetWidth + (n === 0 ? 0 : gap);
            if (used + w > room) break;
            used += w;
            n += 1;
        }
        setFit(Math.max(1, Math.min(n, chips.length - 1)));
    }, [chips, fit]);
    const shown = fit === null ? chips : chips.slice(0, fit);
    const rest = chips.slice(shown.length);
    return (
        <span ref={ref} className="cchips">
            {shown.map((c) => (
                <span
                    key={c.id}
                    className="chip cchip"
                    title={c.name}
                    style={{ "--cc": c.color, "--ct": c.text } as CSSProperties}
                >
                    {c.name}
                </span>
            ))}
            {rest.length === 0 ? null : (
                <span className="chip cchip more" title={rest.map((c) => c.name).join(", ")}>
                    +{rest.length}
                </span>
            )}
        </span>
    );
}

/** The room kept for "+n" when the chips overflow, in pixels. */
const MORE_WIDTH = 30;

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
