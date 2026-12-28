// The View menu (#62), first in the bar, left of Filters: a "View" button with an eye and a ⌄ (#72), opening a
// menu of Reset view (it runs and closes the menu; Expand all and Collapse all are a button on the
// canvas since #159, Graph.tsx), Card chip
// (#110; Color by until then), whose choices open beside the menu as a filter's do in the Filters menu (#30), or in
// its place on a narrow window (Labels opening the list of labels the cards show the same way, #161),
// and Manage fields (#92), a dialog over the menu, which stays open
// behind it. Opening the menu changes nothing in the view. MUI's, in the Filters menu's style; each
// item an icon and its whole phrase, drawn glyphs (glyph.tsx).
import Box from "@mui/material/Box";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Popover from "@mui/material/Popover";
import { useRef, useState } from "react";
import { CardChipChoices, ChipLabels, useCardChipName } from "./CardChip.tsx";
import { DROP, EYE, Glyph, RESET, SWITCH } from "./glyph.tsx";
import { ManageFields } from "./ManageFields.tsx";
import { keepEscape, sideBeyond, sideOf, Submenu, submenuBox, type Side } from "./menus.tsx";
import { useAnalysis } from "./snapshot.ts";
import { useGraph } from "./store.ts";
import { BarButton } from "./Toolbar.tsx";

/** Card chip's submenu, or its Labels row's, while it's open: the row it hangs from, and where it shows. */
type Open = null | { readonly row: HTMLElement; readonly side: Side };

export function ViewMenu() {
    const analysis = useAnalysis();
    const resetView = useGraph((s) => s.resetView);
    const cardChip = useCardChipName();
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [open, setOpen] = useState<Open>(null);
    // The list of labels Card chip's Labels row opens (#161), beside Card chip's choices or in their place.
    const [labelsAt, setLabels] = useState<Open>(null);
    // A refresh can take every label away while the list is open: then it's closed.
    const hasLabels = (analysis?.model.input.meta.labels?.length ?? 0) > 0;
    const labels = hasLabels ? labelsAt : null;
    // Back from Card chip in the menu's place, its row takes the focus again.
    const [back, setBack] = useState(false);
    const [managing, setManaging] = useState(false);
    const rowsRef = useRef<HTMLUListElement>(null);
    if (analysis === null) return null;

    const close = () => {
        setAnchor(null);
        setOpen(null);
        setLabels(null);
        setBack(false);
        setManaging(false);
    };
    const run = (action: () => void) => () => {
        close();
        action();
    };
    // Back to the rows: the submenu closes and Card chip's row takes the focus again.
    const toRows = () => {
        if (open !== null && open.side !== "place") open.row.focus();
        else setBack(true);
        setOpen(null);
        setLabels(null);
    };
    // Back to Card chip's choices: Labels, the one picked, takes the focus (as they're drawn again, in their place).
    const toCardChip = () => {
        if (labels !== null && labels.side !== "place") labels.row.focus();
        setLabels(null);
    };
    const openLabels = (row: HTMLElement) => {
        // Already open beside them: into it, to its search.
        if (labels !== null) {
            row.closest(".fm")?.querySelector<HTMLElement>(".fm-labels input")?.focus();
            return;
        }
        const side = open?.side ?? "place";
        setLabels({ row, side: sideBeyond(submenuBox(row, side), side, window.innerWidth) });
    };
    const openCardChip = (row: HTMLElement) => {
        // Already open beside the menu: into it, to its current choice.
        if (open !== null && open.side !== "place") {
            setLabels(null);
            row.closest(".fm")?.querySelector<HTMLElement>(".fm-sub [aria-checked='true']")?.focus();
            return;
        }
        setOpen({ row, side: sideOf(rowsRef.current) });
    };
    // Escape steps back: from the labels to Card chip, from Card chip to the rows, from the rows out of
    // the menu; a click outside the menu and its submenus closes them all.
    const onClose = (_: unknown, reason: "backdropClick" | "escapeKeyDown") => {
        if (reason === "escapeKeyDown" && labels !== null) toCardChip();
        else if (reason === "escapeKeyDown" && open !== null) toRows();
        else close();
    };

    const choices =
        labels !== null && labels.side === "place" ? (
            <ChipLabels inPlace onBack={toCardChip} />
        ) : (
            <CardChipChoices
                inPlace={open?.side === "place"}
                onBack={toRows}
                labelsOpen={labels !== null}
                onLabels={openLabels}
                onOther={() => setLabels(null)}
            />
        );
    const body =
        open !== null && open.side === "place" ? (
            choices
        ) : (
            <>
                <MenuList ref={rowsRef} className="fm-rows vm-rows" aria-label="View">
                    <MenuItem
                        autoFocus={!back}
                        onClick={run(resetView)}
                        title="Close every box, hide done items, clear the selection and the filters, and show Status on the cards"
                    >
                        <ListItemIcon>
                            <Glyph d={RESET} />
                        </ListItemIcon>
                        <ListItemText>Reset view</ListItemText>
                    </MenuItem>
                    <MenuItem
                        className={`vm-cardchip${cardChip === null ? "" : " on"}${open === null ? "" : " open"}`}
                        selected={open !== null}
                        aria-haspopup="true"
                        aria-expanded={open !== null}
                        autoFocus={back}
                        onClick={(e) => openCardChip(e.currentTarget)}
                        onKeyDown={(e) => {
                            if (e.key === "ArrowRight") {
                                e.preventDefault();
                                openCardChip(e.currentTarget);
                            }
                        }}
                    >
                        <ListItemIcon>
                            <Glyph d={DROP} />
                        </ListItemIcon>
                        <ListItemText
                            primary="Card chip"
                            secondary={cardChip ?? "None"}
                            slotProps={{ primary: { className: "fm-name" }, secondary: { className: "fm-set" } }}
                        />
                        <span className="fm-go" aria-hidden="true">
                            ›
                        </span>
                    </MenuItem>
                    <MenuItem
                        className="vm-fields"
                        aria-haspopup="dialog"
                        onClick={() => {
                            setOpen(null);
                            setLabels(null);
                            setManaging(true);
                        }}
                    >
                        <ListItemIcon>
                            <Glyph d={SWITCH} />
                        </ListItemIcon>
                        <ListItemText>Manage fields</ListItemText>
                    </MenuItem>
                </MenuList>
                {open === null || open.side === "place" ? null : (
                    <Submenu row={open.row} side={open.side} label="Card chip">
                        {choices}
                    </Submenu>
                )}
                {labels === null || labels.side === "place" ? null : (
                    <Submenu row={labels.row} side={labels.side} label="Labels">
                        <Box className="fm-labels">
                            <ChipLabels inPlace={false} onBack={toCardChip} />
                        </Box>
                    </Submenu>
                )}
            </>
        );

    return (
        <Box className="view-menu" role="group" aria-label="View">
            <BarButton
                className="view-btn"
                icon={EYE}
                open={anchor !== null}
                aria-haspopup="dialog"
                onClick={(e) => setAnchor(e.currentTarget)}
            >
                View
            </BarButton>
            <Popover
                open={anchor !== null}
                anchorEl={anchor}
                onClose={onClose}
                onKeyDown={keepEscape}
                anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
                slotProps={{ paper: { className: "fm vm", role: "dialog", "aria-label": "View" } }}
            >
                {body}
                {managing ? <ManageFields onClose={() => setManaging(false)} /> : null}
            </Popover>
        </Box>
    );
}
