// The filters in the bar (#360, #21): one Filters button, marked with how many are set, opening a
// menu of rows, one per filter the input's metadata offers (each facet, each date and number range,
// filters.ts) that Manage filters hasn't taken out (#77), each saying what it's set to; a row opens
// that filter in a submenu beside the menu, which stays open (#30), or in the menu's place where the
// window has no room beside it: a searchable checklist, or a range's from and to. Closed items are
// hidden by Status's default, open and active statuses picked, which counts as set (#77). The menu
// is held to the window's height below its button, its rows scrolling over Clear filters and Manage
// filters (#77). After the ⋯ menu (#72), `FilterStatus`: a count of what they keep, and the
// filters' one note. Nothing here names a field: another source's types, statuses and fields
// just work (.claude/rules/filters.md). The controls are MUI's (#394); the button's funnel is a
// drawn glyph (#62), the button a command-bar one (#72, Toolbar.tsx), the submenu's pieces shared with the View menu's Color by (menus.tsx).
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormGroup from "@mui/material/FormGroup";
import ListItemText from "@mui/material/ListItemText";
import ListSubheader from "@mui/material/ListSubheader";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Popover from "@mui/material/Popover";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { filterView } from "./filter-store.ts";
import { BarButton } from "./Toolbar.tsx";
import {
    active,
    activeCount,
    counts,
    cssColor,
    pickSummary,
    rangeSummary,
    sameFilters,
    STATUS,
    validEnd,
    type Range,
    type RangeFilter,
} from "./filters.ts";
import { FUNNEL } from "./glyph.tsx";
import { Head, keepEscape, sideOf, Submenu, type Side } from "./menus.tsx";
import { useGraph } from "./store.ts";

/**
 * The filter open, if any: one facet's options, or a range; the row it was opened from, and where it
 * shows.
 */
type View = null | {
    readonly kind: "choice" | "range";
    readonly id: string;
    readonly row: HTMLElement;
    readonly side: Side;
};

/** A filter picked from a list: a facet. */
interface Choice {
    readonly id: string;
    readonly name: string;
    readonly options: readonly ChoiceOption[];
    readonly picked: readonly string[];
    readonly set: (ids: string[]) => void;
}

/** The menu's tallest (#77), and the least it's held to on a very short window. */
const MENU_MAX = 640;
const MENU_MIN = 180;
/** Kept between the menu and the window's foot, and the menu's own gap under its button (`.fm`'s margin). */
const MENU_GAP = 16 + 6;

/**
 * The Filters menu's height limit (#77): the window's height under its button, less a gap, at most
 * `MENU_MAX` and at least `MENU_MIN` (a window shorter than that lets MUI slide the menu up).
 */
export function menuLimit(anchorBottom: number, windowHeight: number): number {
    return Math.max(MENU_MIN, Math.min(MENU_MAX, Math.floor(windowHeight - anchorBottom - MENU_GAP)));
}

/** The menu's limit while it's open, measured from its button, again as the window resizes. */
function useMenuLimit(anchor: HTMLElement | null): number | undefined {
    const [limit, setLimit] = useState<number | undefined>(undefined);
    useEffect(() => {
        if (anchor === null) return undefined;
        const measure = () => setLimit(menuLimit(anchor.getBoundingClientRect().bottom, window.innerHeight));
        measure();
        window.addEventListener("resize", measure);
        return () => window.removeEventListener("resize", measure);
    }, [anchor]);
    return anchor === null ? undefined : limit;
}

export function Filters() {
    const analysis = useGraph((s) => s.analysis);
    const filters = useGraph((s) => s.filters);
    const byDefault = useGraph((s) => s.defaultFilters);
    const hidden = useGraph((s) => s.hiddenFilters);
    const setPicks = useGraph((s) => s.setPicks);
    const setRange = useGraph((s) => s.setRange);
    const clearFilters = useGraph((s) => s.clearFilters);
    const { facets, ranges: allRanges, showDone } = useGraph(filterView);
    // The button the menu hangs from, while it is open.
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [view, setView] = useState<View>(null);
    // The row last opened, focused again on the way back.
    const [last, setLast] = useState<string | null>(null);
    const [managing, setManaging] = useState(false);
    const rowsRef = useRef<HTMLUListElement>(null);
    const limit = useMenuLimit(anchor);

    const model = analysis?.model ?? null;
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

    // The rows Manage filters leaves in the menu (#77).
    const choices: Choice[] = facets.flatMap((f, i) =>
        hidden.has(f.id)
            ? []
            : [
                  {
                      id: f.id,
                      name: f.name,
                      options: options[i] ?? [],
                      picked: filters.picks[f.id] ?? NONE,
                      set: (ids: string[]) => setPicks(f.id, ids),
                  },
              ],
    );
    const ranges = allRanges.filter((r) => !hidden.has(r.id));
    // Status's default counts (#77): it hides closed items, and the button says so.
    const n = activeCount(filters);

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
        setView({ kind, id, row, side: sideOf(rowsRef.current) });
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
                onPick={(ids) => choice.set(ids)}
            />
        );
    } else if (range !== undefined) {
        open = (
            <Fragment key={range.id}>
                <Head name={range.name} onBack={inPlace ? back : undefined} backLabel="Back to the filters" />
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
        // The row to focus as the rows show: the one last opened, else the first.
        const first = choices[0]?.id ?? ranges[0]?.id;
        const autoFocus = (id: string) => (last === null ? id === first : last === id);
        const isOpen = (id: string) => view !== null && view.id === id;
        body = (
            <>
                <MenuList ref={rowsRef} className="fm-rows" aria-label="Filters">
                    {choices.map((c) => {
                        const byId = new Map(c.options.map((o) => [o.id, o.name] as const));
                        const names = c.picked.map((p) => byId.get(p) ?? p);
                        return (
                            <Row
                                key={c.id}
                                data={{ "data-facet": c.id }}
                                name={c.name}
                                summary={pickSummary(names)}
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
                    <Button
                        className="fm-manage"
                        onClick={() => {
                            setView(null);
                            setManaging(true);
                        }}
                    >
                        Manage filters
                    </Button>
                    {/* Back to the source's default (#77), so off while it's there. */}
                    <Button disabled={sameFilters(filters, byDefault)} onClick={clearFilters}>
                        Clear filters
                    </Button>
                </Box>
                {open === null || view === null || view.side === "place" ? null : (
                    <Submenu row={view.row} side={view.side} label={choice?.name ?? range?.name}>
                        {open}
                    </Submenu>
                )}
            </>
        );
    }

    return (
        <Box className="filters" role="group" aria-label="The filters">
            <BarButton
                className={`filters-btn${n > 0 ? " on" : ""}`}
                color={n > 0 ? "primary" : "inherit"}
                icon={FUNNEL}
                open={anchor !== null}
                aria-haspopup="dialog"
                aria-label={n > 0 ? `Filters, ${n} set` : "Filters"}
                onClick={(e) => setAnchor(e.currentTarget)}
            >
                Filters
                {n > 0 ? (
                    <span className="filters-n" aria-hidden="true">
                        {n}
                    </span>
                ) : null}
            </BarButton>
            <Popover
                open={anchor !== null}
                anchorEl={anchor}
                onClose={onClose}
                onKeyDown={keepEscape}
                anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
                slotProps={{
                    paper: {
                        className: "fm fm-limit",
                        role: "dialog",
                        "aria-label": "Filters",
                        style: limit === undefined ? undefined : { maxHeight: limit },
                    },
                }}
            >
                {body}
                {managing ? <ManageFilters onClose={() => setManaging(false)} /> : null}
            </Popover>
        </Box>
    );
}

/**
 * The filters' one note (#72), after the ⋯ menu, apart from the buttons. Their count is in the
 * status bar under the graph (#94, `MatchCount`).
 */
export function FilterNote() {
    const note = useGraph((s) => s.filterNote);
    const dismiss = useGraph((s) => s.dismissFilterNote);
    if (note === null) return null;
    return (
        <Alert severity="info" role="note" className="filter-note" closeText="Dismiss the note" onClose={dismiss}>
            {note}
        </Alert>
    );
}

/**
 * What the filters keep (#94), for the status bar: "10 of 14 match" while any filter is set, else
 * the items counted ("14 items"), as File Explorer counts a folder's.
 */
export function MatchCount() {
    const analysis = useGraph((s) => s.analysis);
    const filters = useGraph((s) => s.filters);
    const { matches } = useGraph(filterView);
    const model = analysis?.model ?? null;
    if (model === null) return null;
    // Of every item (#77): closed ones are hidden by Status now, a filter like the rest.
    const total = model.items.size;
    const kept = matches === null ? 0 : matches.size;
    return (
        <Typography component="span" className="filter-count">
            {active(filters) ? `${kept} of ${total} match` : `${total} item${total === 1 ? "" : "s"}`}
        </Typography>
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

export interface ChoiceOption {
    readonly id: string;
    readonly name: string;
    readonly count?: number;
    readonly color?: string;
    /** A heading the option sits under (a status's category). */
    readonly group?: string;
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
 * check, colour and count, under its group's heading if it has one. A click, or
 * Enter or Space on an option, toggles it and leaves the list open; Enter in the search toggles the
 * first match; ↓ from the search goes to the options, where the arrows move; ← on an option, or in
 * the search with the caret at its start, goes back to the rows.
 */
export function ChoiceList({ choice, inPlace, onBack, onPick }: ChoiceListProps) {
    const { name, options, picked } = choice;
    const [query, setQuery] = useState("");
    const list = useRef<HTMLUListElement>(null);
    const q = query.trim().toLowerCase();
    const shown = q === "" ? options : options.filter((o) => o.name.toLowerCase().includes(q));
    const toggle = (id: string) => onPick(picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id]);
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
                role="menuitemcheckbox"
                aria-checked={selected}
                className="fm-opt"
                onClick={() => toggle(o.id)}
            >
                <Checkbox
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
            <Head name={name} onBack={inPlace ? onBack : undefined} backLabel="Back to the filters" />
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

/**
 * Manage filters (#77): which filters the Filters menu lists, each a checkbox, in the menu's order;
 * kept per source. Status always stays (it holds closed items); taking out a filter that's set
 * clears it, and its line says so. A dialog over the menu, which stays open behind it.
 */
function ManageFilters({ onClose }: { readonly onClose: () => void }) {
    const filters = useGraph((s) => s.filters);
    const hidden = useGraph((s) => s.hiddenFilters);
    const setShown = useGraph((s) => s.setFilterShown);
    const { facets, ranges } = useGraph(filterView);
    const all = [
        ...facets.map((f) => ({ id: f.id, name: f.name, set: (filters.picks[f.id] ?? NONE).length > 0 })),
        ...ranges.map((r) => {
            const v = filters.ranges[r.id];
            return { id: r.id, name: r.name, set: v !== undefined && (v.from !== null || v.to !== null) };
        }),
    ];
    return (
        <Dialog open onClose={onClose} onKeyDown={keepEscape} aria-labelledby="manage-filters-title" className="mf">
            <DialogTitle id="manage-filters-title">Manage filters</DialogTitle>
            <DialogContent>
                <Typography className="mf-lede">The filters the Filters menu lists.</Typography>
                <FormGroup>
                    {all.map((f) => {
                        const status = f.id === STATUS;
                        const note = status
                            ? "Always listed: it hides closed items"
                            : f.set && !hidden.has(f.id)
                              ? "Set: taking it out clears it"
                              : null;
                        return (
                            <FormControlLabel
                                key={f.id}
                                data-filter={f.id}
                                className="mf-row"
                                control={
                                    <Checkbox
                                        size="small"
                                        checked={!hidden.has(f.id)}
                                        disabled={status}
                                        onChange={(e) => setShown(f.id, e.target.checked)}
                                    />
                                }
                                label={
                                    <>
                                        <span className="mf-name">{f.name}</span>
                                        {note === null ? null : <span className="mf-note">{note}</span>}
                                    </>
                                }
                            />
                        );
                    })}
                </FormGroup>
            </DialogContent>
            <DialogActions>
                <Button variant="contained" color="primary" onClick={onClose}>
                    Done
                </Button>
            </DialogActions>
        </Dialog>
    );
}
