// An item picker's list, virtualized (#93): MUI's Autocomplete hands its listbox every option, and
// react-window draws only the rows in view (and a few either side), so a project of thousands of
// items opens its list at once. The pattern is MUI's documented one: the Autocomplete's
// `renderOption` returns each option's props and id, not an element, and this listbox lays them out.
import { createContext, use, useLayoutEffect, type HTMLAttributes, type Ref, type RefObject } from "react";
import { List, type ListImperativeAPI, type RowComponentProps } from "react-window";
import type { Analysis } from "../core/analyse.ts";
import { label } from "../core/model.ts";
import { itemClass, statusName } from "./chips.tsx";

/** A row's height, in px: one line (key, title, status), or two when a refused match says why. */
export const ROW = 36;
export const ROW_WHY = 54;
/** How many rows the list shows before it scrolls. */
export const ROWS_SHOWN = 8;

/** What `renderOption` hands the listbox for each option: MUI's props for its `li`, and the item's id. */
export type PickerOption = [props: HTMLAttributes<HTMLLIElement> & { key?: string }, id: string];

/** How long one pass of judging may take, in ms, before it gives way to the page (`Refusals`). */
export const JUDGE_BUDGET = 8;

/** Why a match can't be picked: `judge` works it out (and keeps it), `known` only reads what's kept. */
export interface Judgement {
    judge: (id: string) => string | null;
    /** Undefined until `judge` has been asked for `id` (on this edit list). */
    known: (id: string) => string | null | undefined;
}

/**
 * The refusals the drawn rows still need, judged a few at a time (#93). A refusal can be costly
 * (the parent picker's is a full analysis, about 120 ms on a few hundred items), so a row whose
 * refusal isn't known yet asks for it (`ask`) and is drawn as one that can be picked, and `drain`
 * judges what was asked for in passes of `JUDGE_BUDGET`, each pass after the first in a task of
 * its own: a cheap judgement (the blocker picker's) lands before the list is painted, and a costly
 * one fills the rows in as it goes, without holding up the field, the list or its scrolling. Each
 * pass that judges something tells the picker to draw again (`subscribe`, `version`).
 */
export class JudgeQueue {
    #asked = new Set<string>();
    #listeners = new Set<() => void>();
    #timer: ReturnType<typeof setTimeout> | null = null;
    #version = 0;
    #judge: ((id: string) => unknown) | null = null;

    ask(id: string) {
        this.#asked.add(id);
    }

    /**
     * Judges what's been asked for, for `JUDGE_BUDGET` ms, and the rest in later tasks. Called on
     * every draw of the list; while a later pass is due it only updates the judgement that pass
     * uses, so the draws its own passes cause don't chain them into one long task.
     */
    drain(judge: (id: string) => unknown) {
        this.#judge = judge;
        if (this.#timer === null) this.#pass();
    }

    #pass = () => {
        this.#timer = null;
        const judge = this.#judge;
        if (judge === null) return;
        const start = performance.now();
        let judged = 0;
        for (const id of this.#asked) {
            if (judged > 0 && performance.now() - start > JUDGE_BUDGET) break;
            this.#asked.delete(id);
            judge(id);
            judged++;
        }
        if (this.#asked.size > 0) this.#timer = setTimeout(this.#pass, 0);
        if (judged > 0) {
            this.#version++;
            for (const listener of this.#listeners) listener();
        }
    };

    subscribe = (listener: () => void) => {
        this.#listeners.add(listener);
        return () => {
            this.#listeners.delete(listener);
        };
    };

    /** Changes with each pass that judged something. */
    version = () => this.#version;

    /** Stops judging and forgets what was asked: the picker is gone. */
    stop() {
        if (this.#timer !== null) clearTimeout(this.#timer);
        this.#timer = null;
        this.#asked.clear();
    }
}

/** What the rows need from their picker, passed through context (the list is in a portal). */
export interface PickerRows {
    analysis: Analysis;
    /** Why a match can't be picked; none for a picker that refuses nothing. */
    refuse: Judgement | null;
    /** The refusals the drawn rows still need. */
    queue: JudgeQueue;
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
 * react-window `List` inside it. A row's height is worked out only once the list reaches it, so a
 * refusal is asked for by the rows drawn, never for the whole list on open; a row not judged yet
 * is drawn as one that can be picked (a pick of it is judged in full all the same).
 */
export function PickerListbox({
    ref,
    children,
    ownerState: _ownerState,
    ...rest
}: HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLDivElement>; ownerState?: unknown }) {
    const rows = use(PickerRowsContext);
    const options = (children ?? []) as unknown as readonly PickerOption[];
    // The rows drawn have asked for their refusals: judge them, the first pass before paint.
    useLayoutEffect(() => {
        if (rows?.refuse) rows.queue.drain(rows.refuse.judge);
    });
    if (rows === null) return null;
    const why = (index: number) => whyOf(rows, options[index]?.[1] ?? "");
    const height = (index: number) => (why(index) === null ? ROW : ROW_WHY);
    // Eight rows' room; a shorter list takes its rows' own.
    let shown = ROWS_SHOWN * ROW;
    if (options.length <= ROWS_SHOWN) {
        shown = 0;
        for (let i = 0; i < options.length; i++) shown += height(i);
    }
    return (
        <div ref={ref} {...rest}>
            <List<RowData, "ul">
                key={rows.query}
                className="picker-rows"
                listRef={rows.listRef}
                rowCount={options.length}
                rowHeight={height}
                rowComponent={Row}
                rowProps={{ options, rows }}
                style={{ height: shown }}
                overscanCount={5}
                tagName="ul"
                role="none"
            />
        </div>
    );
}

/**
 * One option: its key, title and status chip, and a refused match's reason under them (shown
 * disabled, so it doesn't just vanish, #2). MUI marks the highlighted option by its class, on the
 * element, when the arrows reach it; a row drawn only once the list has scrolled to it takes the
 * mark itself, from the field's `aria-activedescendant`.
 */
function Row({ index, style, options, rows }: RowComponentProps<RowData>) {
    const option = options[index];
    if (option === undefined) return null;
    const [{ key: _key, className, ...props }, id] = option;
    const { model } = rows.analysis;
    const why = whyOf(rows, id);
    return (
        <li
            {...props}
            ref={markIfActive}
            className={`${className ?? ""} pick-opt`}
            style={style}
            aria-disabled={why !== null}
            aria-posinset={index + 1}
            aria-setsize={options.length}
        >
            <span className="key">{label(model, id)}</span>
            <span className="ti">{model.items.get(id)?.title}</span>
            <span className={`chip ${itemClass(rows.analysis, id)}`}>{statusName(rows.analysis, id)}</span>
            {why !== null ? (
                <span className="why" title={why}>
                    {why}
                </span>
            ) : null}
        </li>
    );
}

/** Why `id` is refused, as far as it's known: one not judged yet is asked for, and passes for now. */
function whyOf(rows: PickerRows, id: string): string | null {
    if (rows.refuse === null) return null;
    const why = rows.refuse.known(id);
    if (why !== undefined) return why;
    rows.queue.ask(id);
    return null;
}

/** Gives a row MUI's highlight if the field's active descendant is this row. */
function markIfActive(li: HTMLLIElement | null) {
    if (li === null || li.id === "") return;
    for (const field of li.ownerDocument.querySelectorAll("[aria-activedescendant]")) {
        if (field.getAttribute("aria-activedescendant") === li.id) li.classList.add("Mui-focused");
    }
}
