// Color by (#39): every card coloured by one multi-option field, picked from the facets the Filters
// menu lists (Type, Status, each select field, Milestone, Labels, Assignees, Author). An option's
// colour is its own from the input where it has one (a hex code or one of GitHub's names), else
// the built-in palette's, by the option's place among the facet's options; an item with no value
// takes the neutral "none" colour, and one with several values its first in the options' order.
// Pure: no DOM, no React (.claude/rules/page.md).
import type { Model } from "../core/model.ts";
import { cssColor, NO_VALUE, type Facet } from "./filters.ts";

/**
 * The built-in palette, for options the tracker gives no colour: mid-tone hues (Tableau 10's) that
 * read under the ink's text as the cards' tints in both schemes (checked in page.md's sources).
 */
export const PALETTE: readonly string[] = [
    "#4e79a7",
    "#f28e2b",
    "#59a14f",
    "#e15759",
    "#76b7b2",
    "#edc948",
    "#b07aa1",
    "#9c755f",
    "#ff9da7",
    "#bab0ac",
];

/** The colour of an item with no value: the theme's muted ink, so it follows the scheme. */
export const NONE_COLOR = "var(--mut)";

/** One row of the legend: an option of the facet and the colour it gives. */
export interface Swatch {
    readonly id: string;
    readonly name: string;
    readonly color: string;
}

export interface Coloring {
    readonly facet: Facet;
    /** Every option, "No …" first where the facet has it, with its colour. */
    readonly legend: readonly Swatch[];
    /** An item's colour: its first value's, in the options' order. */
    readonly color: (id: string) => string;
}

/** The legend for a facet: each option's own colour, else the palette's by its place. */
export function legend(facet: Facet): Swatch[] {
    let place = 0;
    return facet.options.map((o) => {
        if (o.id === NO_VALUE) return { id: o.id, name: o.name, color: NONE_COLOR };
        const color = cssColor(o.color) ?? PALETTE[place % PALETTE.length]!;
        place += 1;
        return { id: o.id, name: o.name, color };
    });
}

/** The colouring of a model by a facet; null when the facet is null or not one of the input's. */
export function coloring(model: Model, facets: readonly Facet[], id: string | null): Coloring | null {
    const facet = id === null ? undefined : facets.find((f) => f.id === id);
    if (facet === undefined) return null;
    const swatches = legend(facet);
    const byId = new Map(swatches.map((s, i) => [s.id, { color: s.color, order: i }]));
    const memo = new Map<string, string>();
    const color = (itemId: string): string => {
        const known = memo.get(itemId);
        if (known !== undefined) return known;
        const item = model.items.get(itemId);
        let best: { color: string; order: number } | undefined;
        for (const v of item === undefined ? [] : facet.values(item)) {
            const s = byId.get(v);
            if (s !== undefined && (best === undefined || s.order < best.order)) best = s;
        }
        const c = best?.color ?? NONE_COLOR;
        memo.set(itemId, c);
        return c;
    };
    return { facet, legend: swatches, color };
}
