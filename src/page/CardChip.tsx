// Card chip (#110; Color by, #39, until then), the View menu's submenu since #62 (ViewMenu.tsx):
// None, then each facet the Filters menu lists as a checklist whose field Manage fields leaves on
// (#107), one picked at a time, Status by default: the field whose values each card shows as its
// coloured chips. Nothing here names a field (.claude/rules/filters.md, page.md). MUI's.
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Radio from "@mui/material/Radio";
import { filterView } from "./filter-store.ts";
import { Head } from "./menus.tsx";
import { cardChipsOf, useGraph } from "./store.ts";

/** The facet the cards' chips show, by name, or null with none. */
export function useCardChipName(): string | null {
    return useGraph(cardChipsOf)?.facet.name ?? null;
}

/**
 * Card chip's choices, in the View menu's submenu (or in its place, with ‹ back): a pick changes the
 * cards' chips at once and leaves the list open; the current choice takes the focus as it opens; ←
 * goes back to the View menu's rows.
 */
export function CardChipChoices({ inPlace, onBack }: { readonly inPlace: boolean; readonly onBack: () => void }) {
    const analysis = useGraph((s) => s.analysis);
    const cardChip = useGraph((s) => s.cardChip);
    const setCardChip = useGraph((s) => s.setCardChip);
    const hidden = useGraph((s) => s.hiddenFields);
    const { facets } = useGraph(filterView);
    if (analysis === null) return null;
    // A field Manage fields turned off isn't offered (#107); Type and Status never are off.
    const shown = facets.filter((f) => !hidden.has(f.id));
    const choices = [{ id: null, name: "None" }, ...shown.map((f) => ({ id: f.id, name: f.name }))];
    return (
        <div className="cbm">
            <Head name="Card chip" onBack={inPlace ? onBack : undefined} backLabel="Back to the View menu" />
            <MenuList
                className="fm-rows"
                aria-label="Card chip"
                onKeyDown={(e) => {
                    if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        onBack();
                    }
                }}
            >
                {choices.map((c) => {
                    const on = c.id === cardChip;
                    return (
                        <MenuItem
                            key={c.id ?? ""}
                            role="menuitemradio"
                            aria-checked={on}
                            autoFocus={on}
                            className="fm-opt"
                            onClick={() => setCardChip(c.id)}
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
        </div>
    );
}
