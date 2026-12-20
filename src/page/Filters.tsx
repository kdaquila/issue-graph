// The filters in the bar (#360, #21): one Filters button, marked with how many are set, opening a
// menu of rows, one per filter the input's metadata offers (Under, each facet, each date and number
// range, filters.ts), each saying what it's set to; a row opens that filter in the menu's place: a
// searchable checklist, or a range's from and to. Beside the button, a count of what they keep, and
// the filters' one note. Nothing here names a field: another source's types, statuses and fields
// just work (.claude/rules/filters.md). The controls are MUI's (#394).
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import ListItemText from "@mui/material/ListItemText";
import ListSubheader from "@mui/material/ListSubheader";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Popover from "@mui/material/Popover";
import Radio from "@mui/material/Radio";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { isClosed } from "../core/model.ts";
import { filterView } from "./filter-store.ts";
import {
    active,
    activeCount,
    counts,
    cssColor,
    parents,
    pickSummary,
    rangeSummary,
    validEnd,
    type Range,
    type RangeFilter,
} from "./filters.ts";
import { useGraph } from "./store.ts";

/** What the menu shows: its rows, or one filter's options (a facet's or Under's), or a range. */
type View = null | { readonly kind: "choice" | "range"; readonly id: string };

/** A filter picked from a list: Under (one pick) or a facet (several). */
interface Choice {
    readonly id: string;
    readonly name: string;
    readonly options: readonly ChoiceOption[];
    readonly picked: readonly string[];
    readonly single: boolean;
    /** What the row says with nothing picked. */
    readonly none: string;
    readonly set: (ids: string[]) => void;
}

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
    // The button the menu hangs from, while it is open.
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [view, setView] = useState<View>(null);
    // The row last opened, focused again on the way back.
    const [last, setLast] = useState<string | null>(null);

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

    const choices: Choice[] = [
        {
            id: "under",
            name: "Under",
            options: under,
            picked: filters.under === null ? NONE : [filters.under],
            single: true,
            none: "Anywhere",
            set: (ids) => setUnder(ids[0] ?? null),
        },
        ...facets.map((f, i) => ({
            id: f.id,
            name: f.name,
            options: options[i] ?? [],
            picked: filters.picks[f.id] ?? NONE,
            single: false,
            none: "Any",
            set: (ids: string[]) => setPicks(f.id, ids),
        })),
    ];
    const considered = [...model.items.keys()].filter((id) => showDone || !isClosed(model, id));
    const kept = matches === null ? 0 : considered.filter((id) => matches.has(id)).length;
    const n = activeCount(filters);

    const close = () => {
        setAnchor(null);
        setView(null);
        setLast(null);
    };
    const back = () => setView(null);
    const go = (next: NonNullable<View>) => {
        setLast(next.id);
        setView(next);
    };
    // Escape steps back: from a filter to the rows, from the rows out of the menu (MUI's Modal calls
    // onClose with "escapeKeyDown"); it goes no further, to the page's Escape, which clears the
    // selection: the window's listener sees the native event unless it's stopped (as Paste… does).
    const onClose = (_: unknown, reason: "backdropClick" | "escapeKeyDown") => {
        if (reason === "escapeKeyDown" && view !== null) back();
        else close();
    };

    const choice = view?.kind === "choice" ? choices.find((c) => c.id === view.id) : undefined;
    const range = view?.kind === "range" ? ranges.find((r) => r.id === view.id) : undefined;
    let body: ReactNode;
    if (choice !== undefined) {
        body = (
            <ChoiceList
                key={choice.id}
                choice={choice}
                onBack={back}
                onPick={(ids) => {
                    choice.set(ids);
                    // A single pick is made: back to the rows, as a radio menu closes.
                    if (choice.single) back();
                }}
            />
        );
    } else if (range !== undefined) {
        body = (
            <>
                <Head name={range.name} onBack={back} />
                <RangeBox
                    filter={range}
                    range={filters.ranges[range.id] ?? OPEN}
                    onChange={(r) => setRange(range.id, r)}
                />
            </>
        );
    } else {
        const autoFocus = (id: string, i: number) => (last === null ? i === 0 : last === id);
        body = (
            <>
                <MenuList className="fm-rows" aria-label="Filters">
                    {choices.map((c, i) => {
                        const byId = new Map(c.options.map((o) => [o.id, o.name] as const));
                        const names = c.picked.map((p) => byId.get(p) ?? p);
                        return (
                            <Row
                                key={c.id}
                                data={{ "data-facet": c.id }}
                                name={c.name}
                                summary={pickSummary(names, c.none)}
                                on={names.length > 0}
                                autoFocus={autoFocus(c.id, i)}
                                onClick={() => go({ kind: "choice", id: c.id })}
                            />
                        );
                    })}
                    {ranges.map((r, i) => {
                        const value = filters.ranges[r.id] ?? OPEN;
                        return (
                            <Row
                                key={r.id}
                                data={{ "data-range": r.id }}
                                name={r.name}
                                summary={rangeSummary(value)}
                                on={value.from !== null || value.to !== null}
                                autoFocus={autoFocus(r.id, choices.length + i)}
                                onClick={() => go({ kind: "range", id: r.id })}
                            />
                        );
                    })}
                </MenuList>
                <Divider />
                <Box className="fm-foot">
                    <Button disabled={!active(filters)} onClick={clearFilters}>
                        Clear filters
                    </Button>
                </Box>
            </>
        );
    }

    return (
        <Box className="filters" role="group" aria-label="The filters">
            <Button
                className={`filters-btn${n > 0 ? " on" : ""}`}
                color={n > 0 ? "primary" : "inherit"}
                aria-haspopup="dialog"
                aria-expanded={anchor !== null}
                aria-label={n > 0 ? `Filters, ${n} set` : "Filters"}
                onClick={(e) => setAnchor(e.currentTarget)}
            >
                Filters
                {n > 0 ? (
                    <span className="filters-n" aria-hidden="true">
                        {n}
                    </span>
                ) : null}
            </Button>
            {active(filters) ? (
                <Typography component="span" className="filter-count" role="status">
                    {kept} of {considered.length} match
                </Typography>
            ) : null}
            {note === null ? null : (
                <Alert
                    severity="info"
                    role="note"
                    className="filter-note"
                    closeText="Dismiss the note"
                    onClose={dismiss}
                >
                    {note}
                </Alert>
            )}
            <Popover
                open={anchor !== null}
                anchorEl={anchor}
                onClose={onClose}
                onKeyDown={(e) => {
                    if (e.key === "Escape") {
                        e.stopPropagation();
                        e.nativeEvent.stopImmediatePropagation();
                    }
                }}
                anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
                slotProps={{ paper: { className: "fm", role: "dialog", "aria-label": "Filters" } }}
            >
                {body}
            </Popover>
        </Box>
    );
}

const OPEN: Range = { from: null, to: null };
const NONE: readonly string[] = [];

interface RowProps {
    readonly data: Readonly<Record<string, string>>;
    readonly name: string;
    readonly summary: string;
    readonly on: boolean;
    readonly autoFocus: boolean;
    readonly onClick: () => void;
}

/** A filter's row in the menu: its name, what it's set to, and › to open it. */
function Row({ data, name, summary, on, autoFocus, onClick }: RowProps) {
    return (
        <MenuItem {...data} className={`fm-row${on ? " on" : ""}`} autoFocus={autoFocus} onClick={onClick}>
            <ListItemText
                primary={name}
                secondary={summary}
                slotProps={{ primary: { className: "fm-name" }, secondary: { className: "fm-set" } }}
            />
            <span className="fm-go" aria-hidden="true">
                ›
            </span>
        </MenuItem>
    );
}

/** An open filter's heading: ‹ back to the rows, and its name. */
function Head({ name, onBack }: { readonly name: string; readonly onBack: () => void }) {
    return (
        <Box className="fm-head">
            <IconButton size="small" aria-label="Back to the filters" onClick={onBack}>
                ‹
            </IconButton>
            <Typography component="h2" className="fm-title">
                {name}
            </Typography>
        </Box>
    );
}

export interface ChoiceOption {
    readonly id: string;
    readonly name: string;
    readonly count?: number;
    readonly color?: string;
    /** A heading the option sits under (a status's category). */
    readonly group?: string;
    /** How far to indent it (Under's tree). */
    readonly depth?: number;
}

interface ChoiceListProps {
    readonly choice: Choice;
    readonly onBack: () => void;
    readonly onPick: (ids: string[]) => void;
}

/**
 * One filter's options, in the menu: a search field that narrows them, then each option with its
 * check (a radio on Under), colour and count, under its group's heading if it has one. A click, or
 * Enter or Space on an option, toggles it and leaves the list open; Enter in the search toggles the
 * first match; ↓ from the search goes to the options, where the arrows move.
 */
export function ChoiceList({ choice, onBack, onPick }: ChoiceListProps) {
    const { name, options, picked, single } = choice;
    const [query, setQuery] = useState("");
    const list = useRef<HTMLUListElement>(null);
    const q = query.trim().toLowerCase();
    const shown = q === "" ? options : options.filter((o) => o.name.toLowerCase().includes(q));
    const toggle = (id: string) => {
        if (single) onPick(picked.includes(id) ? [] : [id]);
        else onPick(picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id]);
    };
    const onSearchKey = (e: KeyboardEvent) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            list.current?.querySelector<HTMLElement>("[role^='menuitem']")?.focus();
        } else if (e.key === "Enter") {
            e.preventDefault();
            const first = shown[0];
            if (first !== undefined) toggle(first.id);
        }
    };
    const Mark = single ? Radio : Checkbox;
    const items: ReactNode[] = [];
    let group: string | undefined;
    for (const o of shown) {
        if (o.group !== undefined && o.group !== "" && o.group !== group) {
            items.push(
                <ListSubheader key={`g:${o.group}`} className="fm-grp" role="presentation" disableSticky>
                    {o.group}
                </ListSubheader>,
            );
        }
        group = o.group;
        const selected = picked.includes(o.id);
        const color = cssColor(o.color);
        items.push(
            <MenuItem
                key={o.id}
                role={single ? "menuitemradio" : "menuitemcheckbox"}
                aria-checked={selected}
                className="fm-opt"
                style={o.depth === undefined ? undefined : { paddingLeft: 8 + 16 * o.depth }}
                onClick={() => toggle(o.id)}
            >
                <Mark
                    size="small"
                    checked={selected}
                    tabIndex={-1}
                    disableRipple
                    className="fm-mark"
                    slotProps={{ input: { "aria-hidden": true, tabIndex: -1 } }}
                />
                {color === undefined ? null : <i className="swatch" style={{ background: color }} aria-hidden="true" />}
                <span className="nm">{o.name}</span>
                {o.count === undefined ? null : <small>{o.count}</small>}
            </MenuItem>,
        );
    }
    return (
        <>
            <Head name={name} onBack={onBack} />
            <Box className="fm-search">
                <TextField
                    autoFocus
                    fullWidth
                    value={query}
                    placeholder={`Search ${name}`}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={onSearchKey}
                    slotProps={{ htmlInput: { "aria-label": `Search ${name}` } }}
                />
            </Box>
            {shown.length === 0 ? (
                <Typography className="fm-empty">No matches</Typography>
            ) : (
                <MenuList ref={list} className="fm-opts" aria-label={name} autoFocusItem={false}>
                    {items}
                </MenuList>
            )}
        </>
    );
}

interface RangeBoxProps {
    readonly filter: RangeFilter;
    readonly range: Range;
    readonly onChange: (range: Range) => void;
}

/**
 * A date or number field's range, in the menu: a from and a to (either may stay open), and Clear.
 * What's typed is kept while it doesn't read as a value yet (a half-typed number); only a value that
 * does reaches the filters.
 */
export function RangeBox({ filter, range, onChange }: RangeBoxProps) {
    const { name, kind } = filter;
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
    const end = (which: "from" | "to") => (
        <TextField
            type={type}
            className={`rng-${which}`}
            label={which === "from" ? "From" : "To"}
            autoFocus={which === "from"}
            value={shown(which)}
            onChange={(e) => edit(which, e.target.value)}
            slotProps={{
                inputLabel: { shrink: true },
                htmlInput: {
                    "aria-label": `${name} ${which}`,
                    ...(kind === "date"
                        ? which === "from"
                            ? { max: range.to ?? undefined }
                            : { min: range.from ?? undefined }
                        : {}),
                },
            }}
        />
    );
    return (
        <Box className="rng" role="group" aria-label={`${name} range`}>
            {end("from")}
            {end("to")}
            <Button
                className="rng-clear"
                disabled={!set}
                aria-label={`Clear ${name} range`}
                onClick={() => {
                    setDraft({ from: "", to: "" });
                    onChange(OPEN);
                }}
            >
                Clear
            </Button>
        </Box>
    );
}
