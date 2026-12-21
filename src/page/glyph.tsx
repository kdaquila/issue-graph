// The page's own glyphs, drawn rather than typed (#45): a font's ↑ and ↻ sit at different heights and
// sizes (↻ often from a fallback font), where a path is centred in its 16 px box in every font. Used by
// the address row (#45, #51), the panel's dock, float and collapse buttons and its placeholder (#55),
// the bar's menus, their items and the View and Filters buttons (#62), and the cards' and boxes'
// toggles (#116). Stroked in the current colour with the `glyph` class (style.css). No icon package
// (mui.md).

/** One glyph: `d` stroked in the current colour, 1.6 wide, round ends, in a 16 px box drawn `size` px. */
export function Glyph({
    d,
    size = 16,
    className,
}: {
    readonly d: string;
    readonly size?: number;
    readonly className?: string;
}) {
    return (
        <svg
            className={className === undefined ? "glyph" : `glyph ${className}`}
            viewBox="0 0 16 16"
            width={size}
            height={size}
            aria-hidden="true"
            focusable="false"
        >
            <path d={d} />
        </svg>
    );
}

/** The bar's ⌄ (#72), after the label of a button that opens a menu: drawn 12 px, centred in its box. */
export const DROPDOWN = "M4 6 8 10 12 6";
/** Up one level (#36). */
export const UP = "M8 13.5V2.5M3.5 7 8 2.5 12.5 7";
/** A ›: turned a quarter down while its menu is open. */
export const CHEVRON = "M6 3.5 10.5 8 6 12.5";
/** A card's expand button (#116): a chevron pointing down, centred in the box. */
export const CHEVRON_DOWN = "M4 6 8 10 12 6";
/** An open box's collapse button (#116): a chevron pointing up. */
export const CHEVRON_UP = "M4 10 8 6 12 10";
/** Refresh: an arc turning clockwise, its head at the top right. */
export const REFRESH = "M13.5 8A5.5 5.5 0 1 1 11.9 4.1M12.2 1.2V4.4H9";
/** Search's magnifying glass (#51): a lens and its handle, their ink box centred in the 16 px box. */
export const LENS = "M11 6.75A4.25 4.25 0 1 1 2.5 6.75A4.25 4.25 0 1 1 11 6.75ZM10 10 13.5 13.5";

/** The View menu (#62): an eye. */
export const EYE =
    "M1.5 8C3 5.2 5.3 3.5 8 3.5S13 5.2 14.5 8C13 10.8 10.7 12.5 8 12.5S3 10.8 1.5 8ZM10 8A2 2 0 1 1 6 8A2 2 0 1 1 10 8Z";
/** Filters (#62): a funnel. */
export const FUNNEL = "M2 3H14L9.5 8.5V13L6.5 11.5V8.5Z";
/** Expand all: two chevrons pointing apart. */
export const EXPAND = "M4.5 5.5 8 2 11.5 5.5M4.5 10.5 8 14 11.5 10.5";
/** Collapse all: two chevrons pointing together. */
export const COLLAPSE = "M4.5 2 8 5.5 11.5 2M4.5 14 8 10.5 11.5 14";
/** Reset view: Refresh's arc turned back, its head at the top left. */
export const RESET = "M2.5 8A5.5 5.5 0 1 0 4.1 4.1M3.8 1.2V4.4H7";
/** Card chip (Color by until #110): a drop. */
export const DROP = "M8 1.8C6.5 4 3.5 7.2 3.5 10A4.5 4.5 0 0 0 12.5 10C12.5 7.2 9.5 4 8 1.8Z";
/** Manage fields (#92): a switch, its knob on. */
export const SWITCH =
    "M5.5 4.5H10.5A3.5 3.5 0 0 1 10.5 11.5H5.5A3.5 3.5 0 0 1 5.5 4.5ZM12 8A1.5 1.5 0 1 1 9 8A1.5 1.5 0 1 1 12 8Z";
/** The ⋯ menu: three dots, zero-length strokes the round caps make round (`.glyph-dots` thickens them). */
export const DOTS = "M3 8H3M8 8H8M13 8H13";
/** Import from file: a page with its corner folded, an arrow coming down into it. */
export const FILE_IN =
    "M9.5 1.5H4.5A1 1 0 0 0 3.5 2.5V13.5A1 1 0 0 0 4.5 14.5H11.5A1 1 0 0 0 12.5 13.5V4.5ZM9.5 1.5V4.5H12.5M8 6.5V11.5M6 9.5 8 11.5 10 9.5";
/** Import from clipboard: a clipboard, an arrow coming down onto it. */
export const CLIP_IN =
    "M5.5 2.5H4.5A1 1 0 0 0 3.5 3.5V13.5A1 1 0 0 0 4.5 14.5H11.5A1 1 0 0 0 12.5 13.5V3.5A1 1 0 0 0 11.5 2.5H10.5M6 1.5H10V3.5H6ZM8 6V11.5M6 9.5 8 11.5 10 9.5";
/** Copy changes to clipboard: two sheets, one over the other. */
export const COPY = "M6 6H13.5V13.5H6ZM10 6V3A0.5 0.5 0 0 0 9.5 2.5H3A0.5 0.5 0 0 0 2.5 3V9.5A0.5 0.5 0 0 0 3 10H6";
