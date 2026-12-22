// The small shared pieces: a status chip, an option's swatch, the cards' chips of the card chip's
// field (#110), and an item chip that jumps to the item. A status is a plain label (#8); since #120
// its chip, wherever it's drawn, is the card chip's own: the status's colour from `card-chip.ts`
// (its own, else the app's default, status-colors.ts), the same as on the cards and in the Filters menu.
// The status chip and the cards' chips stay plain spans, as the graph's cards and the pickers draw
// them hundreds of times; the item chip, a control in the panel, is MUI's Chip (#394), plain since
// #120: the status's colour is the status chip's to show.
import ButtonBase from "@mui/material/ButtonBase";
import Chip from "@mui/material/Chip";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { Analysis } from "../core/analyse.ts";
import { label } from "../core/model.ts";
import type { Swatch } from "./card-chip.ts";
import { STATUS } from "./filters.ts";
import { swatchesOf, useGraph } from "./store.ts";

/** The CSS class of an item's status's category (style.css): c-open, c-active, c-closed. A card's. */
export function itemClass(analysis: Analysis, id: string): string {
    return `c-${analysis.model.status.get(id)?.category ?? "open"}`;
}

/** An item's status's name. */
export function statusName(analysis: Analysis, id: string): string {
    return analysis.model.status.get(id)?.name ?? "No status";
}

/** An item's status's swatch (#120): the colour its card chip has; undefined for a status the input lacks. */
export function statusSwatch(analysis: Analysis, id: string): Swatch | undefined {
    const status = analysis.model.items.get(id)?.status;
    return status === undefined ? undefined : swatchesOf(analysis.model.input, STATUS)?.get(status);
}

/** The panel's swatches for a facet's options (#120, `swatchesOf`): null for one without colours. */
export function useOptionSwatches(facetId: string): ReadonlyMap<string, Swatch> | null {
    return useGraph((s) => (s.analysis === null ? null : swatchesOf(s.analysis.model.input, facetId)));
}

/** A chip's colours as the inline variables `.cchip` reads. */
export function chipStyle(s: Swatch): CSSProperties {
    return { "--cc": s.color, "--ct": s.text } as CSSProperties;
}

/**
 * An item's status as a small chip in the status's colour (#120), the card chip's look: in the
 * panel's rows and the item pickers' options. A plain span, the pickers drawing many.
 */
export function StatusChip({ analysis, id }: { analysis: Analysis; id: string }) {
    const swatch = statusSwatch(analysis, id);
    const name = statusName(analysis, id);
    return swatch === undefined ? (
        <span className="chip schip" title={name}>
            {name}
        </span>
    ) : (
        <span className="chip cchip schip" title={name} style={chipStyle(swatch)}>
            {name}
        </span>
    );
}

/**
 * An option's name after its colour's swatch (#120), as the Filters menu shows it: the panel's
 * Status, Type and select fields, closed and open. With no swatch, the name alone.
 */
export function OptionName({ swatch, name }: { swatch: Swatch | undefined; name: string }) {
    return (
        <span className="opt-name">
            {swatch === undefined ? null : (
                <i className="swatch" style={{ background: swatch.color }} aria-hidden="true" />
            )}
            <span className="nm">{name}</span>
        </span>
    );
}

/**
 * The card chip's chips for an item (#110): one per value of the picked field, in its options'
 * order, each in its option's colour, as many as fit on the line, then "+n" naming the rest. A span
 * inside the card's main button, as the old leaves' bar was. It measures before paint: every chip is
 * drawn, and where they overflow the set, as many as fit beside "+n" stay (at least the first, which
 * gives way with an ellipsis). `room` says what else decides the room (the node's width): a change
 * to it measures again.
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
                <span key={c.id} className="chip cchip" title={c.name} style={chipStyle(c)}>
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
 * An item as a plain chip, its key; a click jumps to it, or does `onClick` (an arrow's end only
 * brings its card into view, #31), `title` then saying what. The Changes view's and a selected
 * arrow's; no colour of its own since #120 (the panel's rows are `ItemLine`s).
 */
export function ItemChip({ id, onClick, title }: { id: string; onClick?: () => void; title?: string }) {
    const analysis = useGraph((s) => s.analysis);
    const jump = useGraph((s) => s.jump);
    if (analysis === null) return null;
    const key = label(analysis.model, id);
    return (
        <Chip
            size="small"
            className="ichip"
            title={`${key} ${analysis.model.items.get(id)?.title ?? ""} (${statusName(analysis, id)})${title === undefined ? "" : `: ${title}`}`}
            onClick={onClick ?? (() => jump(id))}
            label={key}
        />
    );
}

/**
 * An item as a line of text (#120): its key in bold, then its title, cut with an ellipsis where the
 * line runs out, a button that jumps to the item; then its status as a small chip in the status's
 * colour. The panel's Parent, Blocked by, Blocks and Children rows, the row's × after it.
 */
export function ItemLine({ analysis, id }: { analysis: Analysis; id: string }) {
    const jump = useGraph((s) => s.jump);
    const key = label(analysis.model, id);
    const title = analysis.model.items.get(id)?.title ?? "";
    return (
        <>
            <ButtonBase
                className="iline"
                title={`${key} ${title} (${statusName(analysis, id)})`}
                onClick={() => jump(id)}
            >
                <b className="key">{key}</b>
                <span className="ti">{title}</span>
            </ButtonBase>
            <StatusChip analysis={analysis} id={id} />
        </>
    );
}
