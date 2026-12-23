// An item picker's list, virtualized (#93): MUI's Autocomplete hands its listbox every option, and
// react-window draws only the rows in view (and a few either side), so a project of thousands of
// items opens its list at once. The pattern is MUI's documented one: the Autocomplete's
// `renderOption` returns each option's props and id, not an element, and this listbox lays them out.
import { createContext, use, type HTMLAttributes, type Ref, type RefObject } from "react";
import { List, type ListImperativeAPI, type RowComponentProps } from "react-window";
import type { Analysis } from "../core/analyse.ts";
import { label } from "../core/model.ts";
import { StatusChip } from "./chips.tsx";

/** A row's height, in px: one line (key, title, status). */
export const ROW = 36;
/** How many rows the list shows before it scrolls. */
export const ROWS_SHOWN = 8;

/** What `renderOption` hands the listbox for each option: MUI's props for its `li`, and the item's id. */
export type PickerOption = [props: HTMLAttributes<HTMLLIElement> & { key?: string }, id: string];

/** What the rows need from their picker, passed through context (the list is in a portal). */
export interface PickerRows {
    analysis: Analysis;
    /** The list's handle: the picker scrolls the row the arrows reach into view. */
    listRef: RefObject<ListImperativeAPI | null>;
    /** What's typed: a new query starts the list from its top. */
    query: string;
}

export const PickerRowsContext = createContext<PickerRows | null>(null);

interface RowData {
    options: readonly PickerOption[];
    rows: PickerRows;
}

/**
 * The listbox: MUI's own props (its role, name, id and handlers) on a wrapper, the rows in a
 * react-window `List` inside it.
 */
export function PickerListbox({
    ref,
    children,
    ownerState: _ownerState,
    ...rest
}: HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLDivElement>; ownerState?: unknown }) {
    const rows = use(PickerRowsContext);
    const options = (children ?? []) as unknown as readonly PickerOption[];
    if (rows === null) return null;
    return (
        <div ref={ref} {...rest}>
            <List<RowData, "ul">
                key={rows.query}
                className="picker-rows"
                listRef={rows.listRef}
                rowCount={options.length}
                rowHeight={ROW}
                rowComponent={Row}
                rowProps={{ options, rows }}
                style={{ height: Math.min(options.length, ROWS_SHOWN) * ROW }}
                overscanCount={5}
                tagName="ul"
                role="none"
            />
        </div>
    );
}

/**
 * One option: its key, title and status chip. MUI marks the highlighted option by its class, on the
 * element, when the arrows reach it; a row drawn only once the list has scrolled to it takes the
 * mark itself, from the field's `aria-activedescendant`.
 */
function Row({ index, style, options, rows }: RowComponentProps<RowData>) {
    const option = options[index];
    if (option === undefined) return null;
    const [{ key: _key, className, ...props }, id] = option;
    const { model } = rows.analysis;
    return (
        <li
            {...props}
            ref={markIfActive}
            className={`${className ?? ""} pick-opt`}
            style={style}
            aria-posinset={index + 1}
            aria-setsize={options.length}
        >
            <span className="key">{label(model, id)}</span>
            <span className="ti">{model.items.get(id)?.title}</span>
            <StatusChip analysis={rows.analysis} id={id} />
        </li>
    );
}

/** Gives a row MUI's highlight if the field's active descendant is this row. */
function markIfActive(li: HTMLLIElement | null) {
    if (li === null || li.id === "") return;
    for (const field of li.ownerDocument.querySelectorAll("[aria-activedescendant]")) {
        if (field.getAttribute("aria-activedescendant") === li.id) li.classList.add("Mui-focused");
    }
}
