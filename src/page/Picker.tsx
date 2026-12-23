// The item picker, a combobox over every item: the address row's Search. Its virtualized list is
// PickerList.tsx's. The controls are MUI's (#394).
import Autocomplete from "@mui/material/Autocomplete";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import { useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { ListImperativeAPI } from "react-window";
import type { Analysis } from "../core/analyse.ts";
import { label } from "../core/model.ts";
import { search } from "./describe.ts";
import { PickerListbox, PickerRowsContext } from "./PickerList.tsx";

/**
 * Picks an item by key or title: MUI's Autocomplete over the analysis' items. Its list opens as soon as the field is focused or clicked, every item in
 * the model's order, and narrows to the search's matches as you type (#93); it's virtualized
 * (`PickerListbox`), so thousands of items open at once. Enter (on the first match once something's
 * typed, or the one the arrows reach) or a click picks; Escape closes the list, then clears the
 * field, and goes no further. The address row's Search is one, with an `icon` at the field's start
 * and a `title` for its tooltip (#51).
 */
export function Picker({
    analysis,
    label: name,
    placeholder,
    onPick,
    className,
    icon,
    title,
}: {
    analysis: Analysis;
    /** The field's accessible name. */
    label: string;
    placeholder: string;
    /** Drawn at the field's start, in an `InputAdornment`. */
    icon?: ReactNode;
    /** The field's tooltip. */
    title?: string;
    onPick: (id: string) => void;
    className?: string;
}) {
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const listRef = useRef<ListImperativeAPI | null>(null);
    const { model } = analysis;
    const typed = query.trim() !== "";
    const matches = typed ? search(analysis, query, Infinity) : [...model.items.keys()];
    return (
        <PickerRowsContext value={{ analysis, listRef, query }}>
            <Autocomplete<string, false, false, false>
                className={`picker ${className ?? ""}`}
                options={matches}
                value={null}
                inputValue={query}
                open={open}
                openOnFocus
                onOpen={() => setOpen(true)}
                onClose={() => setOpen(false)}
                onInputChange={(_, v, reason) => {
                    setQuery(reason === "input" ? v : "");
                    if (reason === "input") setOpen(true);
                }}
                onKeyDown={(e) => {
                    // Enter here picks a match, never submits a form round the picker.
                    if (e.key === "Enter") e.preventDefault();
                    if (open) drawRowFor(e.key, e.target as HTMLElement, matches.length, listRef.current);
                }}
                onHighlightChange={(_, id, reason) => {
                    // The arrows can reach a row not drawn yet: bring it into view, and it's drawn.
                    if (reason !== "keyboard" || id === null) return;
                    const index = matches.indexOf(id);
                    if (index >= 0) listRef.current?.scrollToRow({ index, align: "auto" });
                }}
                onChange={(_, id) => {
                    if (id === null) return;
                    onPick(id);
                    setQuery("");
                    setOpen(false);
                }}
                filterOptions={(ids) => ids}
                getOptionKey={(id) => id}
                getOptionLabel={(id) => `${label(model, id)} ${model.items.get(id)?.title ?? ""}`}
                // Only once something's typed: Enter in a field just clicked picks nothing by chance.
                autoHighlight={typed}
                clearOnEscape
                noOptionsText="No match"
                renderOption={(props, id) => [props, id] as unknown as ReactNode}
                slotProps={{
                    // MUI's own listbox drawn as ours (`component`), not replaced (`slots`): it carries
                    // the options' styles.
                    listbox: { component: PickerListbox, "aria-label": `${name}: matches` },
                    popper: { className: "picker-popper" },
                }}
                renderInput={(params) => (
                    <TextField
                        {...params}
                        placeholder={placeholder}
                        slotProps={{
                            ...params.slotProps,
                            input:
                                icon === undefined
                                    ? params.slotProps.input
                                    : {
                                          ...params.slotProps.input,
                                          startAdornment: <InputAdornment position="start">{icon}</InputAdornment>,
                                      },
                            htmlInput: { ...params.slotProps.htmlInput, "aria-label": name, title },
                        }}
                    />
                )}
            />
        </PickerRowsContext>
    );
}

/**
 * Draws the row a key is about to move MUI's highlight to, before MUI looks for it (#93): MUI takes
 * an option missing from the page for a disabled one and moves past it, so End, Home, a page or a
 * wrap from one end to the other would stop at the last row drawn. The list is scrolled to the row
 * and its scroll handled at once (`flushSync`), so the row is there when MUI's own handler runs.
 */
function drawRowFor(key: string, field: HTMLElement, count: number, list: ListImperativeAPI | null) {
    if (list === null || count === 0) return;
    const at = Number(/-option-(\d+)$/.exec(field.getAttribute("aria-activedescendant") ?? "")?.[1] ?? -1);
    const last = count - 1;
    const to: Record<string, number> = {
        Home: 0,
        End: last,
        ArrowDown: at >= last ? 0 : at + 1,
        ArrowUp: at <= 0 ? last : at - 1,
        PageDown: Math.min(last, at + 5),
        PageUp: Math.max(0, at - 5),
    };
    const index = to[key];
    if (index === undefined) return;
    list.scrollToRow({ index, align: "auto" });
    const element = list.element;
    if (element !== null) flushSync(() => element.dispatchEvent(new Event("scroll")));
}
