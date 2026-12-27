// The bar's menus' shared pieces (#30, #62): where a row's submenu opens (beside the menu on the
// right, else on the left, else in the menu's place on a narrow window), the submenu itself (a
// `Popper` inside the menu's paper), and an open submenu's heading with ‹ back. The Filters menu
// (Filters.tsx) and the View menu's Card chip (ViewMenu.tsx) both use them. MUI's.
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Popper from "@mui/material/Popper";
import Typography from "@mui/material/Typography";
import type { KeyboardEvent, ReactNode } from "react";

/** Where an open row shows: in a submenu to the right or left of the menu, or in its place. */
export type Side = "right" | "left" | "place";

/** The submenu's width (`.fm-sub` in style.css), and the room kept between it and the window's edge. */
const SUB_WIDTH = 320;
const EDGE = 16;
/** The gap between a menu and its submenu. */
const GAP = 6;
/** Under this window width an open row always takes the menu's place. */
const NARROW = 600;

/** The menu's left and right edges, in the window's coordinates. */
export interface MenuBox {
    readonly left: number;
    readonly right: number;
}

/**
 * Where a row opened from a menu shows: beside the menu on the right if there's room for the
 * submenu there, else on the left, else (a narrow window) in the menu's place.
 */
export function sideFor(menu: MenuBox | undefined, windowWidth: number): Side {
    if (windowWidth < NARROW) return "place";
    // Not laid out (no width, as in jsdom, which has no offsets): beside it on the right.
    if (menu === undefined || !(menu.right > menu.left)) return "right";
    if (windowWidth - menu.right >= SUB_WIDTH + EDGE) return "right";
    if (menu.left >= SUB_WIDTH + EDGE) return "left";
    return "place";
}

/**
 * Where a row inside `inside` (an element in the menu's paper, `.fm`) opens. Measured by its layout
 * box, not getBoundingClientRect's: while the menu grows open it's scaled down.
 */
export function sideOf(inside: HTMLElement | null): Side {
    const paper = inside?.closest<HTMLElement>(".fm");
    const menu = paper == null ? undefined : { left: paper.offsetLeft, right: paper.offsetLeft + paper.offsetWidth };
    return sideFor(menu, window.innerWidth);
}

/**
 * The submenu's edges beside its menu, for a row inside it, by layout sizes as `sideOf` has it: the menu
 * scales what's in it while it grows open.
 */
export function submenuBox(row: HTMLElement, side: Side): MenuBox | undefined {
    const menu = row.closest<HTMLElement>(".fm");
    const sub = row.closest<HTMLElement>(".fm-sub");
    if (menu === null || sub === null) return undefined;
    const left = side === "left" ? menu.offsetLeft - GAP - sub.offsetWidth : menu.offsetLeft + menu.offsetWidth + GAP;
    return { left, right: left + sub.offsetWidth };
}

/**
 * Where a row inside a submenu opens its own list (#161): on past the submenu, on the side it's on, or
 * in its place. Never back over the menu, whose rows it would hide.
 */
export function sideBeyond(sub: MenuBox | undefined, side: Side, windowWidth: number): Side {
    if (side === "place") return "place";
    // Not laid out (no width, as in jsdom): on past it.
    if (sub === undefined || !(sub.right > sub.left)) return side;
    const room = side === "right" ? windowWidth - sub.right : sub.left;
    return room >= SUB_WIDTH + EDGE ? side : "place";
}

/** A menu takes Escape (MUI's Modal closes it) and it goes no further: not to the page's selection. */
export function keepEscape(e: KeyboardEvent) {
    if (e.key === "Escape") {
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
    }
}

/** An open submenu's heading: its name, after ‹ back to the rows where it took the menu's place. */
export function Head({
    name,
    onBack,
    backLabel,
}: {
    readonly name: string;
    readonly onBack: (() => void) | undefined;
    /** ‹'s accessible name ("Back to the filters"). */
    readonly backLabel: string;
}) {
    return (
        <Box className="fm-head">
            {onBack === undefined ? null : (
                <IconButton size="small" aria-label={backLabel} onClick={onBack}>
                    ‹
                </IconButton>
            )}
            <Typography component="h2" className="fm-title">
                {name}
            </Typography>
        </Box>
    );
}

/**
 * A row's submenu: inside the menu's paper (no portal), so the menu's focus trap holds it and a
 * click on it or on another row isn't a click outside; fixed, so the paper's scrolling doesn't clip
 * it. Aligned with its row's top, on the side `sideFor` chose.
 */
export function Submenu({
    row,
    side,
    label,
    children,
}: {
    readonly row: HTMLElement;
    readonly side: "right" | "left";
    readonly label: string | undefined;
    readonly children: ReactNode;
}) {
    return (
        <Popper
            open
            anchorEl={row}
            placement={side === "left" ? "left-start" : "right-start"}
            disablePortal
            role="presentation"
            className="fm-pop"
            popperOptions={{ strategy: "fixed" }}
            modifiers={[
                { name: "flip", enabled: false },
                { name: "offset", options: { offset: [-6, GAP] } },
                // Kept in the window, sliding up or down only: the menu's scrolling paper, Popper's
                // default boundary, would pull it back over the rows.
                {
                    name: "preventOverflow",
                    options: { boundary: document.documentElement, padding: 8, altAxis: false },
                },
            ]}
        >
            <Paper elevation={8} className="fm-sub" data-side={side} role="group" aria-label={label}>
                {children}
            </Paper>
        </Popper>
    );
}
