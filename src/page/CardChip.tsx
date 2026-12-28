// Card chip (#110; Color by, #39, until then), the View menu's submenu since #62 (ViewMenu.tsx):
// None, then each facet the Filters menu lists as a checklist whose field Manage fields leaves on
// (#107), one picked at a time, Status by default: the field whose values each card shows as its
// coloured chips. Labels opens a list of its own (#161): which labels the cards
// show; no other field is named here (.claude/rules/filters.md, page.md). MUI's.
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Radio from "@mui/material/Radio";
import { filterView } from "./filter-store.ts";
import { ChoiceList } from "./Filters.tsx";
import { LABELS, NO_VALUE } from "./filters.ts";
import { Head } from "./menus.tsx";
import { useAnalysis } from "./snapshot.ts";
import { cardChipsOf, useGraph } from "./store.ts";

/** The facet the cards' chips show, by name, or null with none. */
export function useCardChipName(): string | null {
    return useGraph(cardChipsOf)?.facet.name ?? null;
}

/**
 * Card chip's choices, in the View menu's submenu (or in its place, with ‹ back): a pick changes the
 * cards' chips at once and leaves the list open; the current choice takes the focus as it opens; ←
 * goes back to the View menu's rows. Labels, picked by a click or →, opens its list of labels too
 * (#161), and says how many show where that's not all.
 */
export function CardChipChoices({
    inPlace,
    onBack,
    labelsOpen,
    onLabels,
    onOther,
}: {
    readonly inPlace: boolean;
    readonly onBack: () => void;
    /** Whether the list of labels is open beside it. */
    readonly labelsOpen: boolean;
    /** Opens the list of labels from its row. */
    readonly onLabels: (row: HTMLElement) => void;
    /** Another choice was picked: the list of labels closes. */
    readonly onOther: () => void;
}) {
    const analysis = useAnalysis();
    const cardChip = useGraph((s) => s.cardChip);
    const setCardChip = useGraph((s) => s.setCardChip);
    const chipLabels = useGraph((s) => s.chipLabels);
    const hidden = useGraph((s) => s.hiddenFields);
    const { facets } = useGraph(filterView);
    if (analysis === null) return null;
    // A field Manage fields turned off isn't offered (#107); Type and Status never are off.
    const shown = facets.filter((f) => !hidden.has(f.id));
    const labelCount = analysis.model.input.meta.labels?.length ?? 0;
    const openLabels = (row: HTMLElement) => {
        setCardChip(LABELS);
        onLabels(row);
    };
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
                    const labels = c.id === LABELS;
                    return (
                        <MenuItem
                            key={c.id ?? ""}
                            role="menuitemradio"
                            aria-checked={on}
                            autoFocus={on}
                            className={`fm-opt${labels && labelsOpen ? " open" : ""}`}
                            selected={labels && labelsOpen}
                            {...(labels ? { "aria-haspopup": true, "aria-expanded": labelsOpen } : {})}
                            onClick={(e) => {
                                if (labels) {
                                    openLabels(e.currentTarget);
                                    return;
                                }
                                setCardChip(c.id);
                                onOther();
                            }}
                            onKeyDown={(e) => {
                                if (!labels || e.key !== "ArrowRight") return;
                                e.preventDefault();
                                openLabels(e.currentTarget);
                            }}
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
                            {labels && chipLabels !== null && chipLabels.size < labelCount ? (
                                <small>
                                    {chipLabels.size} of {labelCount}
                                </small>
                            ) : null}
                            {labels ? (
                                <span className="fm-go" aria-hidden="true">
                                    ›
                                </span>
                            ) : null}
                        </MenuItem>
                    );
                })}
            </MenuList>
        </div>
    );
}

/**
 * The labels the cards show (#161), a searchable checklist beside Card chip's choices or in their
 * place: every one ticked by default. It hides no card, as the Labels filter would.
 */
export function ChipLabels({ inPlace, onBack }: { readonly inPlace: boolean; readonly onBack: () => void }) {
    const chipLabels = useGraph((s) => s.chipLabels);
    const setChipLabels = useGraph((s) => s.setChipLabels);
    const labels = useGraph(filterView).facets.find((f) => f.id === LABELS);
    if (labels === undefined) return null;
    // "No Labels" is never a chip, so it's not offered.
    const options = labels.options.filter((o) => o.id !== NO_VALUE);
    const all = options.map((o) => o.id);
    const every = chipLabels === null || chipLabels.size === all.length;
    return (
        <>
            <ChoiceList
                choice={{ name: labels.name, options, picked: chipLabels === null ? all : [...chipLabels] }}
                inPlace={inPlace}
                onBack={onBack}
                onPick={setChipLabels}
                backLabel="Back to Card chip"
            />
            <Box className="fm-foot">
                <Button onClick={() => setChipLabels(every ? [] : all)}>{every ? "Untick all" : "Tick all"}</Button>
            </Box>
        </>
    );
}
