// The filters in the bar (#360, #21): one Filters button, marked with how many are set, opening a
// menu of rows: Closed items, a switch that shows closed items too (#33), then one per filter the
// input's metadata offers (Under, each facet, each date and number
// range, filters.ts), each saying what it's set to; a row opens that filter in a submenu beside the
// menu, which stays open (#30), or in the menu's place where the window has no room beside it: a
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
import Paper from "@mui/material/Paper";
import Popover from "@mui/material/Popover";
import Popper from "@mui/material/Popper";
import Radio from "@mui/material/Radio";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Fragment, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { isClosed } from "../core/model.ts";
import { planInfo } from "../plan/plan.ts";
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

/** Where an open filter shows: in a submenu to the right or left of the menu, or in its place. */
type Side = "right" | "left" | "place";

/**
 * The filter open, if any: one filter's options (a facet's or Under's), or a range; the row it was
 * opened from, and where it shows.
 */
type View = null | {
    readonly kind: "choice" | "range";
    readonly id: string;
    readonly row: HTMLElement;
    readonly side: Side;
};

/** The submenu's width (`.fm-sub` in style.css), and the room kept between it and the window's edge. */
const SUB_WIDTH = 320;
const EDGE = 16;
/** Under this window width an open filter always takes the menu's place. */
const NARROW = 600;

/** The menu's left and right edges, in the window's coordinates. */
export interface MenuBox {
    readonly left: number;
    readonly right: number;
}

/**
 * Where a filter opened from the menu shows: beside the menu on the right if there's room for the
 * submenu there, else on the left, else (a narrow window) in the menu's place.
 */
export function sideFor(menu: MenuBox | undefined, windowWidth: number): Side {
    if (windowWidth < NARROW) return "place";
    // Not laid out (no width, as in jsdom, which has no offsets): beside it on the right.
    if (menu === undefined || !(menu.right > menu.left)) return "right";
    if (windowWidth - menu.right >= SUB_WIDTH + EDGE) return "right";
    if (menu.left >= SUB_WIDTH + EDGE) return "left";
    return "place";
}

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
    // Closed items shown, as the switch says (the view's own `showDone` is also on while a closed
    // status is picked).
    const doneOn = useGraph((s) => s.showDone);
    const setShowDone = useGraph((s) => s.setShowDone);
    // What a source opens with: a plan shows its done steps, an input hides closed items (#1).
    const doneByDefault = useGraph((s) => s.input !== null && planInfo(s.input) !== null);
    const { facets, ranges, matches, showDone } = useGraph(filterView);
    // The button the menu hangs from, while it is open.
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [view, setView] = useState<View>(null);
    // The row last opened, focused again on the way back.
    const [last, setLast] = useState<string | null>(null);
    const rowsRef = useRef<HTMLUListElement>(null);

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
    // Closed items counts as one more when it's not what the source opens with: it changes what the
    // graph shows, as a filter does.
    const n = activeCount(filters) + (doneOn === doneByDefault ? 0 : 1);

    const close = () => {
        setAnchor(null);
        setView(null);
        setLast(null);
    };
    // Back to the rows: a submenu closes and its row takes the focus again; in the menu's place, the
    // rows come back and focus the row last opened (`autoFocus`).
    const back = () => {
        if (view !== null && view.side !== "place") view.row.focus();
        setView(null);
    };
    const go = (kind: "choice" | "range", id: string, row: HTMLElement) => {
        // Its submenu is open already: into it, to its first field (a new one takes it by autoFocus).
        if (view !== null && view.id === id && view.side !== "place") {
            row.closest(".fm")?.querySelector<HTMLElement>(".fm-sub input")?.focus();
            return;
        }
        setLast(id);
        // Its layout box, not getBoundingClientRect's: while the menu grows open it's scaled down.
        const paper = rowsRef.current?.closest<HTMLElement>(".fm");
        const menu =
            paper == null ? undefined : { left: paper.offsetLeft, right: paper.offsetLeft + paper.offsetWidth };
        setView({ kind, id, row, side: sideFor(menu, window.innerWidth) });
    };
    // Escape steps back: from a filter to the rows (closing its submenu), from the rows out of the
    // menu (MUI's Modal calls onClose with "escapeKeyDown"); it goes no further, to the page's Escape,
    // which clears the selection: the window's listener sees the native event unless it's stopped (as
    // Paste… does). A click outside the menu and its submenu closes both.
    const onClose = (_: unknown, reason: "backdropClick" | "escapeKeyDown") => {
        if (reason === "escapeKeyDown" && view !== null) back();
        else close();
    };

    const choice = view?.kind === "choice" ? choices.find((c) => c.id === view.id) : undefined;
    const range = view?.kind === "range" ? ranges.find((r) => r.id === view.id) : undefined;
    const inPlace = view?.side === "place";
    // The open filter: its options or its range, with ‹ back in the menu's place.
    let open: ReactNode = null;
    if (choice !== undefined) {
        open = (
            <ChoiceList
                key={choice.id}
                choice={choice}
                inPlace={inPlace}
                onBack={back}
                onPick={(ids) => {
                    choice.set(ids);
                    // A single pick is made: back to the rows, as a radio menu closes.
                    if (choice.single) back();
                }}
            />
        );
    } else if (range !== undefined) {
        open = (
            <Fragment key={range.id}>
                <Head name={range.name} onBack={inPlace ? back : undefined} />
                <RangeBox
                    filter={range}
                    range={filters.ranges[range.id] ?? OPEN}
                    onChange={(r) => setRange(range.id, r)}
                />
            </Fragment>
        );
    }
    let body: ReactNode;
    if (open !== null && inPlace) {
        body = open;
    } else {
        // The row to focus as the rows show: the one last opened, else the first (Closed items).
        const autoFocus = (id: string) => last === id;
        const isOpen = (id: string) => view !== null && view.id === id;
        body = (
            <>
                <MenuList ref={rowsRef} className="fm-rows" aria-label="Filters">
                    <DoneRow
                        on={doneOn}
                        autoFocus={last === null}
                        onToggle={() => {
                            // A row other than the open submenu's was picked: the submenu closes.
                            setView(null);
                            setShowDone(!doneOn);
                        }}
                    />
                    {choices.map((c) => {
                        const byId = new Map(c.options.map((o) => [o.id, o.name] as const));
                        const names = c.picked.map((p) => byId.get(p) ?? p);
                        return (
                            <Row
                                key={c.id}
                                data={{ "data-facet": c.id }}
                                name={c.name}
                                summary={pickSummary(names, c.none)}
                                on={names.length > 0}
                                open={isOpen(c.id)}
                                autoFocus={autoFocus(c.id)}
                                onOpen={(row) => go("choice", c.id, row)}
                            />
                        );
                    })}
                    {ranges.map((r) => {
                        const value = filters.ranges[r.id] ?? OPEN;
                        return (
                            <Row
                                key={r.id}
                                data={{ "data-range": r.id }}
                                name={r.name}
                                summary={rangeSummary(value)}
                                on={value.from !== null || value.to !== null}
                                open={isOpen(r.id)}
                                autoFocus={autoFocus(r.id)}
                                onOpen={(row) => go("range", r.id, row)}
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
                {/*
                 * The submenu: inside the menu's paper (no portal), so the menu's focus trap holds it
                 * and a click on it or on another row isn't a click outside; fixed, so the paper's
                 * scrolling doesn't clip it. Aligned with its row's top, on the side sideFor chose.
                 */}
                {open === null || view === null ? null : (
                    <Popper
                        open
                        anchorEl={view.row}
                        placement={view.side === "left" ? "left-start" : "right-start"}
                        disablePortal
                        role="presentation"
                        className="fm-pop"
                        popperOptions={{ strategy: "fixed" }}
                        modifiers={[
                            { name: "flip", enabled: false },
                            { name: "offset", options: { offset: [-6, 6] } },
                            // Kept in the window, sliding up or down only: the menu's scrolling paper,
                            // Popper's default boundary, would pull it back over the rows.
                            {
                                name: "preventOverflow",
                                options: { boundary: document.documentElement, padding: 8, altAxis: false },
                            },
                        ]}
                    >
                        <Paper
                            elevation={8}
                            className="fm-sub"
                            data-side={view.side}
                            role="group"
                            aria-label={choice?.name ?? range?.name}
                        >
                            {open}
                        </Paper>
                    </Popper>
                )}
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
    /** Its submenu is open. */
    readonly open: boolean;
    readonly autoFocus: boolean;
    readonly onOpen: (row: HTMLElement) => void;
}

/**
 * A filter's row in the menu: its name, what it's set to, and › to open it, by a click, Enter or →;
 * highlighted while its submenu is open.
 */
function Row({ data, name, summary, on, open, autoFocus, onOpen }: RowProps) {
    return (
        <MenuItem
            {...data}
            className={`fm-row${on ? " on" : ""}${open ? " open" : ""}`}
            selected={open}
            aria-haspopup="true"
            aria-expanded={open}
            autoFocus={autoFocus}
            onClick={(e) => onOpen(e.currentTarget)}
            onKeyDown={(e) => {
                if (e.key === "ArrowRight") {
                    e.preventDefault();
                    onOpen(e.currentTarget);
                }
            }}
        >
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

/**
 * Closed items (#33): a row whose switch shows closed items too, or hides them; a click, Enter or
 * Space flips it, and it opens nothing.
 */
function DoneRow({
    on,
    autoFocus,
    onToggle,
}: {
    readonly on: boolean;
    readonly autoFocus: boolean;
    readonly onToggle: () => void;
}) {
    return (
        <MenuItem
            data-done=""
            role="menuitemcheckbox"
            aria-checked={on}
            className={`fm-row fm-done${on ? " on" : ""}`}
            autoFocus={autoFocus}
            onClick={onToggle}
        >
            <ListItemText
                primary="Closed items"
                secondary={on ? "Shown" : "Hidden"}
                slotProps={{ primary: { className: "fm-name" }, secondary: { className: "fm-set" } }}
            />
            <Switch
                size="small"
                checked={on}
                tabIndex={-1}
                className="fm-switch"
                slotProps={{ input: { "aria-hidden": true, tabIndex: -1 } }}
            />
        </MenuItem>
    );
}

/** An open filter's heading: its name, after ‹ back to the rows where it took the menu's place. */
function Head({ name, onBack }: { readonly name: string; readonly onBack: (() => void) | undefined }) {
    return (
        <Box className="fm-head">
            {onBack === undefined ? null : (
                <IconButton size="small" aria-label="Back to the filters" onClick={onBack}>
                    ‹
                </IconButton>
            )}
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
    /** It took the menu's place, so its heading offers ‹ back. */
    readonly inPlace: boolean;
    readonly onBack: () => void;
    readonly onPick: (ids: string[]) => void;
}

/**
 * One filter's options, in the menu: a search field that narrows them, then each option with its
 * check (a radio on Under), colour and count, under its group's heading if it has one. A click, or
 * Enter or Space on an option, toggles it and leaves the list open; Enter in the search toggles the
 * first match; ↓ from the search goes to the options, where the arrows move; ← on an option, or in
 * the search with the caret at its start, goes back to the rows.
 */
export function ChoiceList({ choice, inPlace, onBack, onPick }: ChoiceListProps) {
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
        } else if (e.key === "ArrowLeft") {
            const input = e.target as HTMLInputElement;
            if (input.selectionStart === 0 && input.selectionEnd === 0) {
                e.preventDefault();
                onBack();
            }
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
            <Head name={name} onBack={inPlace ? onBack : undefined} />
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
                <MenuList
                    ref={list}
                    className="fm-opts"
                    aria-label={name}
                    autoFocusItem={false}
                    onKeyDown={(e) => {
                        if (e.key === "ArrowLeft") {
                            e.preventDefault();
                            onBack();
                        }
                    }}
                >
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
