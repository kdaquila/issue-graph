// The View menu (#62), first in the bar, left of Filters: a "View" button with an eye, opening a
// menu of Expand all, Collapse all and Reset view (each runs and closes the menu) and Color by,
// whose choices and legend open beside the menu as a filter's do in the Filters menu (#30), or in
// its place on a narrow window. Opening the menu changes nothing in the view. MUI's, in the Filters
// menu's style; each item an icon and its whole phrase, drawn glyphs (glyphs.tsx).
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Popover from "@mui/material/Popover";
import { useRef, useState } from "react";
import { ColorByChoices, useColorByName } from "./ColorBy.tsx";
import { COLLAPSE, DROP, EXPAND, EYE, Glyph, RESET } from "./glyphs.tsx";
import { keepEscape, sideOf, Submenu, type Side } from "./menus.tsx";
import { useGraph } from "./store.ts";

/** Color by's submenu, while it's open: the row it hangs from, and where it shows. */
type Open = null | { readonly row: HTMLElement; readonly side: Side };

export function ViewMenu() {
    const analysis = useGraph((s) => s.analysis);
    const expandAll = useGraph((s) => s.expandAll);
    const collapseAll = useGraph((s) => s.collapseAll);
    const resetView = useGraph((s) => s.resetView);
    const colorBy = useColorByName();
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [open, setOpen] = useState<Open>(null);
    // Back from Color by in the menu's place, its row takes the focus again.
    const [back, setBack] = useState(false);
    const rowsRef = useRef<HTMLUListElement>(null);
    if (analysis === null) return null;

    const close = () => {
        setAnchor(null);
        setOpen(null);
        setBack(false);
    };
    const run = (action: () => void) => () => {
        close();
        action();
    };
    // Back to the rows: the submenu closes and Color by's row takes the focus again.
    const toRows = () => {
        if (open !== null && open.side !== "place") open.row.focus();
        else setBack(true);
        setOpen(null);
    };
    const openColorBy = (row: HTMLElement) => {
        // Already open beside the menu: into it, to its current choice.
        if (open !== null && open.side !== "place") {
            row.closest(".fm")?.querySelector<HTMLElement>(".fm-sub [aria-checked='true']")?.focus();
            return;
        }
        setOpen({ row, side: sideOf(rowsRef.current) });
    };
    // Escape steps back: from Color by to the rows, from the rows out of the menu; a click outside
    // the menu and its submenu closes both.
    const onClose = (_: unknown, reason: "backdropClick" | "escapeKeyDown") => {
        if (reason === "escapeKeyDown" && open !== null) toRows();
        else close();
    };

    const choices = <ColorByChoices inPlace={open?.side === "place"} onBack={toRows} />;
    const body =
        open !== null && open.side === "place" ? (
            choices
        ) : (
            <>
                <MenuList ref={rowsRef} className="fm-rows vm-rows" aria-label="View">
                    <MenuItem autoFocus={!back} onClick={run(expandAll)}>
                        <ListItemIcon>
                            <Glyph d={EXPAND} />
                        </ListItemIcon>
                        <ListItemText>Expand all</ListItemText>
                    </MenuItem>
                    <MenuItem onClick={run(collapseAll)}>
                        <ListItemIcon>
                            <Glyph d={COLLAPSE} />
                        </ListItemIcon>
                        <ListItemText>Collapse all</ListItemText>
                    </MenuItem>
                    <MenuItem
                        onClick={run(resetView)}
                        title="Close every box, hide done items, clear the selection, the filters and Color by"
                    >
                        <ListItemIcon>
                            <Glyph d={RESET} />
                        </ListItemIcon>
                        <ListItemText>Reset view</ListItemText>
                    </MenuItem>
                    <MenuItem
                        className={`vm-colorby${colorBy === null ? "" : " on"}${open === null ? "" : " open"}`}
                        selected={open !== null}
                        aria-haspopup="true"
                        aria-expanded={open !== null}
                        autoFocus={back}
                        onClick={(e) => openColorBy(e.currentTarget)}
                        onKeyDown={(e) => {
                            if (e.key === "ArrowRight") {
                                e.preventDefault();
                                openColorBy(e.currentTarget);
                            }
                        }}
                    >
                        <ListItemIcon>
                            <Glyph d={DROP} />
                        </ListItemIcon>
                        <ListItemText
                            primary="Color by"
                            secondary={colorBy ?? "None"}
                            slotProps={{ primary: { className: "fm-name" }, secondary: { className: "fm-set" } }}
                        />
                        <span className="fm-go" aria-hidden="true">
                            ›
                        </span>
                    </MenuItem>
                </MenuList>
                {open === null || open.side === "place" ? null : (
                    <Submenu row={open.row} side={open.side} label="Color by">
                        {choices}
                    </Submenu>
                )}
            </>
        );

    return (
        <Box className="view-menu" role="group" aria-label="View">
            <Button
                className="view-btn"
                aria-haspopup="dialog"
                aria-expanded={anchor !== null}
                startIcon={<Glyph d={EYE} />}
                onClick={(e) => setAnchor(e.currentTarget)}
            >
                View
            </Button>
            <Popover
                open={anchor !== null}
                anchorEl={anchor}
                onClose={onClose}
                onKeyDown={keepEscape}
                anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
                slotProps={{ paper: { className: "fm vm", role: "dialog", "aria-label": "View" } }}
            >
                {body}
            </Popover>
        </Box>
    );
}
