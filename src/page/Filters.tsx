// The filters' row in the toolbar (#360): Under, then one combobox per facet the input's metadata
// offers (filters.ts), a from-to range per date and number field (#375), a count of what they keep,
// Clear filters, and the filters' one note. Nothing here names a field: another source's types,
// statuses and fields just work (.claude/rules/filters.md).
import { useId, useMemo, useRef, useState } from "react";
import { isClosed } from "../core/model.ts";
import { filterView } from "./filter-store.ts";
import { active, counts, cssColor, parents, validEnd, type Range, type RangeFilter } from "./filters.ts";
import { useGraph } from "./store.ts";

export function Filters() {
    const analysis = useGraph((s) => s.analysis);
    const filters = useGraph((s) => s.filters);
    const note = useGraph((s) => s.filterNote);
    const setPicks = useGraph((s) => s.setPicks);
    const setUnder = useGraph((s) => s.setUnder);
    const setRange = useGraph((s) => s.setRange);
    const clearFilters = useGraph((s) => s.clearFilters);
    const dismiss = useGraph((s) => s.dismissFilterNote);
    const { facets, ranges, matches, showDone } = useGraph(filterView);

    const model = analysis?.model ?? null;
    const under = useMemo(
        () => (model === null ? [] : parents(model).map((p) => ({ id: p.id, name: p.name, depth: p.depth }))),
        [model],
    );
    const options = useMemo(
        () =>
            model === null
                ? []
                : facets.map((f) => {
                      const n = counts(model, f, showDone);
                      return f.options.map((o) => ({ ...o, count: n.get(o.id) ?? 0 }));
                  }),
        [model, facets, showDone],
    );
    if (model === null) return null;
    const considered = [...model.items.keys()].filter((id) => showDone || !isClosed(model, id));
    const kept = matches === null ? 0 : considered.filter((id) => matches.has(id)).length;
    return (
        <div className="filters" role="group" aria-label="Filters">
            <Combo
                id="under"
                label="Under"
                single
                options={under}
                picked={filters.under === null ? [] : [filters.under]}
                onChange={(ids) => setUnder(ids[0] ?? null)}
                placeholder="Anywhere"
            />
            {facets.map((f, i) => (
                <Combo
                    key={f.id}
                    id={f.id}
                    label={f.name}
                    options={options[i] ?? []}
                    picked={filters.picks[f.id] ?? []}
                    onChange={(ids) => setPicks(f.id, ids)}
                    placeholder="Any"
                />
            ))}
            {ranges.map((r) => (
                <RangeBox
                    key={r.id}
                    filter={r}
                    range={filters.ranges[r.id] ?? OPEN}
                    onChange={(range) => setRange(r.id, range)}
                />
            ))}
            {active(filters) ? (
                <>
                    <span className="filter-count" role="status">
                        {kept} of {considered.length} match
                    </span>
                    <button type="button" onClick={clearFilters}>
                        Clear filters
                    </button>
                </>
            ) : null}
            {note === null ? null : (
                <p className="filter-note" role="note">
                    {note}{" "}
                    <button type="button" className="dismiss" aria-label="Dismiss the note" onClick={dismiss}>
                        ×
                    </button>
                </p>
            )}
        </div>
    );
}

const OPEN: Range = { from: null, to: null };

interface RangeBoxProps {
    readonly filter: RangeFilter;
    readonly range: Range;
    readonly onChange: (range: Range) => void;
}

/**
 * A date or number field's range: one line, its name, a from and a to (either may stay open), and ×
 * to clear both. What's typed is kept while it doesn't read as a value yet (a half-typed number);
 * only a value that does reaches the filters.
 */
export function RangeBox({ filter, range, onChange }: RangeBoxProps) {
    const { id, name, kind } = filter;
    const [draft, setDraft] = useState<Readonly<Record<"from" | "to", string>>>({ from: "", to: "" });
    const commit = (text: string) => (validEnd(kind, text) ? text : null);
    // The draft shows while it means what the filters hold; otherwise (Clear filters, a reload) theirs does.
    const shown = (end: "from" | "to") => (commit(draft[end]) === range[end] ? draft[end] : (range[end] ?? ""));
    const edit = (end: "from" | "to", text: string) => {
        setDraft({ ...draft, [end]: text });
        const value = commit(text);
        if (value !== range[end]) onChange({ ...range, [end]: value });
    };
    const set = range.from !== null || range.to !== null;
    const type = kind === "date" ? "date" : "number";
    return (
        <div className="rng" data-range={id} role="group" aria-label={`${name} range`}>
            <span className="rng-l" aria-hidden="true">
                {name}
            </span>
            <input
                type={type}
                aria-label={`${name} from`}
                value={shown("from")}
                max={kind === "date" ? (range.to ?? undefined) : undefined}
                onChange={(e) => edit("from", e.target.value)}
            />
            <span className="rng-to" aria-hidden="true">
                –
            </span>
            <input
                type={type}
                aria-label={`${name} to`}
                value={shown("to")}
                min={kind === "date" ? (range.from ?? undefined) : undefined}
                onChange={(e) => edit("to", e.target.value)}
            />
            {set ? (
                <button
                    type="button"
                    className="rng-x"
                    aria-label={`Clear ${name} range`}
                    onClick={() => {
                        setDraft({ from: "", to: "" });
                        onChange(OPEN);
                    }}
                >
                    ×
                </button>
            ) : null}
        </div>
    );
}

export interface ComboOption {
    readonly id: string;
    readonly name: string;
    readonly count?: number;
    readonly color?: string;
    /** A heading the option sits under (a status's category). */
    readonly group?: string;
    /** How far to indent it (Under's tree). */
    readonly depth?: number;
}

interface ComboProps {
    /** The facet it filters, for `data-facet`. */
    readonly id: string;
    readonly label: string;
    readonly options: readonly ComboOption[];
    readonly picked: readonly string[];
    readonly onChange: (ids: string[]) => void;
    /** One pick at most, and picking closes the list. */
    readonly single?: boolean;
    readonly placeholder: string;
}

/**
 * One filter: an ARIA combobox that stays one line, showing the first pick as a chip and the rest as
 * a "+n" badge; typing narrows the list, Enter or a click toggles an option, Backspace on an empty
 * field drops the last pick, and Escape closes the list (before it can clear the selection).
 */
export function Combo({ id, label, options, picked, onChange, single = false, placeholder }: ComboProps) {
    const uid = useId();
    const inputRef = useRef<HTMLInputElement>(null);
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const [act, setAct] = useState(-1);
    const names = new Map(options.map((o) => [o.id, o.name] as const));
    const nameOf = (v: string) => names.get(v) ?? v;
    const q = query.trim().toLowerCase();
    const shown = q === "" ? options : options.filter((o) => o.name.toLowerCase().includes(q));
    const pickedSet = new Set(picked);

    const toggle = (v: string) => {
        if (single) onChange(pickedSet.has(v) ? [] : [v]);
        else onChange(pickedSet.has(v) ? picked.filter((p) => p !== v) : [...picked, v]);
    };
    const pick = (o: ComboOption | undefined) => {
        if (o === undefined) return;
        toggle(o.id);
        setQuery("");
        if (single) close();
        else setAct(options.indexOf(o));
    };
    const close = () => {
        setOpen(false);
        setAct(-1);
    };
    const first = picked[0];
    const rest = picked.slice(1).map(nameOf);
    const listId = `${uid}-list`;
    const optId = (i: number) => `${uid}-o${i}`;
    return (
        <div className="cb" data-facet={id}>
            <div
                className="cbf"
                onClick={(e) => {
                    if ((e.target as Element).closest(".pick")) return;
                    inputRef.current?.focus();
                    setOpen(true);
                }}
            >
                <label htmlFor={`${uid}-in`}>{label}</label>
                {first === undefined ? null : (
                    <span className="picks">
                        <span className="pick" title={nameOf(first)}>
                            <span>{nameOf(first)}</span>
                            <button
                                type="button"
                                aria-label={`Remove ${label} ${nameOf(first)}`}
                                onClick={() => {
                                    inputRef.current?.focus();
                                    toggle(first);
                                }}
                            >
                                ×
                            </button>
                        </span>
                        {rest.length > 0 ? (
                            <button
                                type="button"
                                className="more"
                                title={`${rest.length} more selected: ${rest.join(", ")}`}
                                aria-label={`${rest.length} more selected: ${rest.join(", ")}. Show them all`}
                                onClick={() => {
                                    inputRef.current?.focus();
                                    setOpen(true);
                                }}
                            >
                                +{rest.length}
                            </button>
                        ) : null}
                    </span>
                )}
                <input
                    ref={inputRef}
                    id={`${uid}-in`}
                    type="text"
                    role="combobox"
                    autoComplete="off"
                    spellCheck={false}
                    aria-autocomplete="list"
                    aria-expanded={open}
                    aria-controls={listId}
                    aria-activedescendant={open && act >= 0 && act < shown.length ? optId(act) : undefined}
                    placeholder={first === undefined ? placeholder : ""}
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setOpen(true);
                        setAct(0);
                    }}
                    onBlur={() => {
                        setQuery("");
                        close();
                    }}
                    onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return;
                        const n = shown.length;
                        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                            e.preventDefault();
                            const down = e.key === "ArrowDown";
                            setOpen(true);
                            if (n > 0) setAct((a) => (a < 0 ? (down ? 0 : n - 1) : (a + (down ? 1 : n - 1)) % n));
                        } else if (e.key === "Enter") {
                            if (open && act >= 0 && act < n) {
                                e.preventDefault();
                                pick(shown[act]);
                            }
                        } else if (e.key === "Escape") {
                            if (open || query !== "") {
                                // Closes the list only, never the graph's selection too.
                                e.preventDefault();
                                e.stopPropagation();
                                e.nativeEvent.stopImmediatePropagation();
                                setQuery("");
                                close();
                            }
                        } else if (e.key === "Backspace" && query === "" && picked.length > 0) {
                            e.preventDefault();
                            onChange(picked.slice(0, -1));
                        }
                    }}
                />
            </div>
            {open ? (
                <ul
                    className="cbl"
                    id={listId}
                    role="listbox"
                    aria-label={label}
                    aria-multiselectable={!single}
                    onMouseDown={(e) => e.preventDefault()}
                >
                    {shown.length === 0 ? (
                        <li className="none" role="presentation">
                            No matches
                        </li>
                    ) : (
                        shown.flatMap((o, i) => {
                            const heading =
                                o.group !== undefined && o.group !== shown[i - 1]?.group ? (
                                    <li key={`g-${o.group}`} className="grp" role="presentation">
                                        {o.group}
                                    </li>
                                ) : null;
                            const color = cssColor(o.color);
                            const option = (
                                <li
                                    key={o.id}
                                    id={optId(i)}
                                    role="option"
                                    aria-selected={pickedSet.has(o.id)}
                                    className={i === act ? "act" : undefined}
                                    style={o.depth === undefined ? undefined : { paddingLeft: 10 + 16 * o.depth }}
                                    onClick={() => pick(o)}
                                >
                                    {color === undefined ? null : (
                                        <i className="swatch" style={{ background: color }} aria-hidden="true" />
                                    )}
                                    <span className="nm">{o.name}</span>
                                    {o.count === undefined ? null : <small>{o.count}</small>}
                                </li>
                            );
                            return heading === null ? [option] : [heading, option];
                        })
                    )}
                </ul>
            ) : null}
        </div>
    );
}
