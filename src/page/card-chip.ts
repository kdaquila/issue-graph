// The card's chip (#110; Color by, #39, until then): the field a card's coloured chip shows, picked
// from the facets the Filters menu lists (Type, Status, each select field, Milestone, Labels,
// Assignees, Author), Status by default. An option's colour is its own from the input where it has
// one (a hex code or one of GitHub's names), else the built-in palette's, by the option's place
// among the facet's options (a status always has one: `facets` gives it the app's default,
// status-colors.ts); its text is dark or white, whichever reads better on that colour. An
// item shows one chip per value, in the options' order; an item with no value shows none.
// Pure: no DOM, no React (.claude/rules/page.md).
import type { Model } from "../core/model.ts";
import { cssColor, NO_VALUE, type Facet } from "./filters.ts";

/**
 * The built-in palette, for options the tracker gives no colour: mid-tone hues (Tableau 10's), each
 * a chip's background under dark or white text (`textOn`).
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

/**
 * A chip's two text colours: black for a light background, white for a dark one. Black, not the
 * ink: whichever of the two wins then reads at 4.58:1 or better on any colour (WCAG AA for small text).
 */
export const DARK_TEXT = "#000000";
export const LIGHT_TEXT = "#ffffff";

/** One option of the facet, as a chip: its name, its colour, and the text colour that reads on it. */
export interface Swatch {
    readonly id: string;
    readonly name: string;
    readonly color: string;
    readonly text: string;
}

export interface CardChips {
    readonly facet: Facet;
    /** An item's chips: one per value, in the options' order; none for an item with no value. */
    readonly chips: (id: string) => readonly Swatch[];
}

/** Each option's chip (the facet's "No …" left out): its own colour, else the palette's by its place. */
export function swatches(facet: Facet): Swatch[] {
    let place = 0;
    return facet.options.flatMap((o) => {
        if (o.id === NO_VALUE) return [];
        const color = cssColor(o.color) ?? PALETTE[place % PALETTE.length]!;
        place += 1;
        return [{ id: o.id, name: o.name, color, text: textOn(color) }];
    });
}

/**
 * The swatches the side panel shows beside a facet's options (#120), by option id, in the card
 * chip's colours (`swatches`), so a status or an option looks the same on a card, in the Filters
 * menu and in the panel: a facet's only where some option has a colour, as Status's always do
 * (status-colors.ts), and none (null) where none has.
 */
export function optionSwatches(facet: Facet): ReadonlyMap<string, Swatch> | null {
    if (!facet.options.some((o) => cssColor(o.color) !== undefined)) return null;
    return new Map(swatches(facet).map((s) => [s.id, s]));
}

const NO_CHIPS: readonly Swatch[] = [];

/**
 * The chips of a model by a facet; null when the facet is null or not one of the input's. `only`
 * keeps the chips of those options (the labels picked, #161), each in the colour it has among them all.
 */
export function cardChips(
    model: Model,
    facets: readonly Facet[],
    id: string | null,
    only: ReadonlySet<string> | null = null,
): CardChips | null {
    const facet = id === null ? undefined : facets.find((f) => f.id === id);
    if (facet === undefined) return null;
    const list = swatches(facet);
    const order = new Map(list.flatMap((s, i) => (only === null || only.has(s.id) ? [[s.id, i] as const] : [])));
    const memo = new Map<string, readonly Swatch[]>();
    const chips = (itemId: string): readonly Swatch[] => {
        const known = memo.get(itemId);
        if (known !== undefined) return known;
        const item = model.items.get(itemId);
        const at = new Set<number>();
        for (const v of item === undefined ? [] : facet.values(item)) {
            const i = order.get(v);
            if (i !== undefined) at.add(i);
        }
        const out = at.size === 0 ? NO_CHIPS : [...at].toSorted((a, b) => a - b).map((i) => list[i]!);
        memo.set(itemId, out);
        return out;
    };
    return { facet, chips };
}

/**
 * The text colour for a chip of this background: dark or white, whichever has the higher contrast
 * (WCAG's relative luminance). The chip's colours are its own, the same in light and dark, so the
 * pair reads in both schemes. A colour that isn't a hex code gets the dark text.
 */
export function textOn(background: string): string {
    const l = luminance(background);
    if (l === null) return DARK_TEXT;
    const dark = luminance(DARK_TEXT)!;
    return contrast(l, dark) >= contrast(l, 1) ? DARK_TEXT : LIGHT_TEXT;
}

/** WCAG's contrast ratio between two relative luminances. */
export function contrast(a: number, b: number): number {
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** WCAG's relative luminance of a `#rrggbb` colour; null for anything else. */
export function luminance(color: string): number | null {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
    if (m === null) return null;
    const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((h) => {
        const c = parseInt(h, 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
