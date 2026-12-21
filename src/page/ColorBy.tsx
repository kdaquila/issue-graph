// Color by (#39), the View menu's submenu since #62 (ViewMenu.tsx): None, then each facet the
// Filters menu lists as a checklist whose field Manage fields leaves on (#107), one picked at a
// time; under them, while one is picked, its legend (each option's colour and how many items carry
// it). Nothing here names a field
// (.claude/rules/filters.md, page.md). MUI's.
import Divider from "@mui/material/Divider";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Radio from "@mui/material/Radio";
import Typography from "@mui/material/Typography";
import { useMemo } from "react";
import { filterView } from "./filter-store.ts";
import { counts } from "./filters.ts";
import { Head } from "./menus.tsx";
import { coloringOf, useGraph } from "./store.ts";

/** The facet the cards are coloured by, by name, or null with none. */
export function useColorByName(): string | null {
    return useGraph(coloringOf)?.facet.name ?? null;
}

/**
 * Color by's choices and legend, in the View menu's submenu (or in its place, with ‹ back): a pick
 * colours the cards at once and leaves the list open, so the legend shows; the current choice takes
 * the focus as it opens; ← goes back to the View menu's rows.
 */
export function ColorByChoices({ inPlace, onBack }: { readonly inPlace: boolean; readonly onBack: () => void }) {
    const analysis = useGraph((s) => s.analysis);
    const colorBy = useGraph((s) => s.colorBy);
    const setColorBy = useGraph((s) => s.setColorBy);
    const hidden = useGraph((s) => s.hiddenFields);
    const coloring = useGraph(coloringOf);
    const { facets, showDone } = useGraph(filterView);
    const model = analysis?.model ?? null;
    const n = useMemo(
        () => (model === null || coloring === null ? null : counts(model, coloring.facet, showDone)),
        [model, coloring, showDone],
    );
    if (analysis === null) return null;
    // A field Manage fields turned off isn't offered (#107); Type and Status never are off.
    const shown = facets.filter((f) => !hidden.has(f.id));
    const choices = [{ id: null, name: "None" }, ...shown.map((f) => ({ id: f.id, name: f.name }))];
    return (
        <div className="cbm">
            <Head name="Color by" onBack={inPlace ? onBack : undefined} backLabel="Back to the View menu" />
            <MenuList
                className="fm-rows"
                aria-label="Color by"
                onKeyDown={(e) => {
                    if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        onBack();
                    }
                }}
            >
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
        </div>
    );
}
