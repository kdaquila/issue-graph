// Color by, beside Filters in the bar (#39): a button saying what the cards are coloured by, opening
// a menu in the Filters menu's style: None, then each facet the Filters menu lists as a checklist,
// one picked at a time; under them, while one is picked, its legend (each option's colour and how
// many items carry it). Nothing here names a field (.claude/rules/filters.md, page.md). MUI's.
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Popover from "@mui/material/Popover";
import Radio from "@mui/material/Radio";
import Typography from "@mui/material/Typography";
import { useMemo, useState } from "react";
import { filterView } from "./filter-store.ts";
import { counts } from "./filters.ts";
import { coloringOf, useGraph } from "./store.ts";

export function ColorBy() {
    const analysis = useGraph((s) => s.analysis);
    const colorBy = useGraph((s) => s.colorBy);
    const setColorBy = useGraph((s) => s.setColorBy);
    const coloring = useGraph(coloringOf);
    const { facets, showDone } = useGraph(filterView);
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const model = analysis?.model ?? null;
    const n = useMemo(
        () => (model === null || coloring === null ? null : counts(model, coloring.facet, showDone)),
        [model, coloring, showDone],
    );
    if (analysis === null) return null;
    const name = coloring?.facet.name ?? null;
    const choices = [{ id: null, name: "None" }, ...facets.map((f) => ({ id: f.id, name: f.name }))];
    return (
        <Box className="colorby" role="group" aria-label="Color by">
            <Button
                className={`colorby-btn${name === null ? "" : " on"}`}
                color={name === null ? "inherit" : "primary"}
                aria-haspopup="dialog"
                aria-expanded={anchor !== null}
                onClick={(e) => setAnchor(e.currentTarget)}
            >
                {name === null ? "Color by" : `Color by: ${name}`}
            </Button>
            <Popover
                open={anchor !== null}
                anchorEl={anchor}
                onClose={() => setAnchor(null)}
                onKeyDown={(e) => {
                    // The menu takes Escape: it closes, and the page's Escape (clearing the selection) never sees it.
                    if (e.key === "Escape") {
                        e.stopPropagation();
                        e.nativeEvent.stopImmediatePropagation();
                    }
                }}
                anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
                slotProps={{ paper: { className: "fm cbm", role: "dialog", "aria-label": "Color by" } }}
            >
                <MenuList className="fm-rows" aria-label="Color by">
                    {choices.map((c) => {
                        const on = c.id === colorBy;
                        return (
                            <MenuItem
                                key={c.id ?? ""}
                                role="menuitemradio"
                                aria-checked={on}
                                autoFocus={on}
                                className="fm-opt"
                                onClick={() => setColorBy(c.id)}
                            >
                                <Radio
                                    size="small"
                                    checked={on}
                                    tabIndex={-1}
                                    disableRipple
                                    className="fm-mark"
                                    slotProps={{ input: { "aria-hidden": true, tabIndex: -1 } }}
                                />
                                <span className="nm">{c.name}</span>
                            </MenuItem>
                        );
                    })}
                </MenuList>
                {coloring === null ? null : (
                    <>
                        <Divider />
                        <Typography component="h3" className="fm-grp cbm-head" id="cbm-legend">
                            {coloring.facet.name}
                        </Typography>
                        <ul className="cbm-legend" aria-labelledby="cbm-legend">
                            {coloring.legend.map((s) => (
                                <li key={s.id} data-option={s.id}>
                                    <i className="cb-swatch" style={{ background: s.color }} aria-hidden="true" />
                                    <span className="nm">{s.name}</span>
                                    <small>{n?.get(s.id) ?? 0}</small>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </Popover>
        </Box>
    );
}
