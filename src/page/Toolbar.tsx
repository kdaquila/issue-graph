// The bar over the graph (#62): the View menu (Expand all, Collapse all, Reset view, Card chip), the
// Filters menu, the ⋯ menu (import and copy) right after it, then the filters' match count and note,
// passed in as children by App.tsx. Undo and Redo are gone from it (the keyboard and the Changes
// dialog keep them), and Changes sits in the header. MUI's (#394).
//
// Its buttons take the pattern of File Explorer's command bar (#72): borderless text buttons, an
// icon, the label and a small ⌄ for a button that opens a menu; a quiet background on hover and
// while its menu is open; a ring on keyboard focus, in place of MUI's focus ripple (round on a square
// button); one height for all, ⋯ an icon-only button in the same style.
import Box from "@mui/material/Box";
import Button, { type ButtonProps } from "@mui/material/Button";
import type { ReactNode } from "react";
import { DROPDOWN, Glyph } from "./glyph.tsx";

export function Toolbar({ children }: { children?: ReactNode }) {
    return (
        <Box className="toolbar" role="toolbar" aria-label="The view">
            {children}
        </Box>
    );
}

/**
 * One of the bar's menu buttons (#72): a text button with its icon (`icon`, a glyph's path), its
 * label and a ⌄, marked `open` while its menu is.
 */
export function BarButton({
    icon,
    open,
    className,
    children,
    ...rest
}: Omit<ButtonProps, "variant" | "startIcon" | "endIcon"> & {
    readonly icon: string;
    readonly open: boolean;
}) {
    return (
        <Button
            {...rest}
            variant="text"
            disableFocusRipple
            className={`bar-btn${open ? " open" : ""}${className === undefined ? "" : ` ${className}`}`}
            aria-expanded={open}
            startIcon={<Glyph d={icon} />}
            endIcon={<Glyph d={DROPDOWN} size={12} className="bar-chev" />}
        >
            {children}
        </Button>
    );
}
