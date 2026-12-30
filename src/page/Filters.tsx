// The filters in the bar (#360, #21): one Filters button, opening a
// menu of rows: Under first (#130, one item's subtree, its ancestors hidden too), Not under (#171,
// items hidden with all that depends on them), then one per filter
// the input's metadata offers (each facet, each date and number range, filters.ts) whose field Manage
// fields, in the View menu, hasn't turned off (#92; Manage filters, #77, before it), each saying what
// it's set to; a row opens that filter in a submenu beside the menu, which stays open (#30), or in the
// menu's place where the window has no room beside it: a searchable checklist (a radio list for
// Under), or a range's from and to. Closed items are hidden by Status's default, open and active
// statuses picked, which counts as set (#77). The menu is held to the window's height below its
// button, its rows scrolling over Clear filters, alone in its foot (#77, #92). After the button,
// `FilterChips`: one chip per filter set away from the default, its × clearing that one (#132, in
// place of #115's clear-filters button); and the filters' one note. Nothing here names a field:
// another source's types, statuses and fields just work (.claude/rules/filters.md).
// The controls are MUI's (#394); the button's funnel is a drawn glyph (#62), the button a
// command-bar one (#72, Toolbar.tsx), the submenu's pieces shared with the View menu's Card chip (menus.tsx).
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Divider from "@mui/material/Divider";
import ListItemText from "@mui/material/ListItemText";
import ListSubheader from "@mui/material/ListSubheader";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Popover from "@mui/material/Popover";
import Radio from "@mui/material/Radio";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import Chip from "@mui/material/Chip";
import {
    Fragment,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type KeyboardEvent,
    type ReactNode,
} from "react";
import { label } from "../core/model.ts";
import { filterView } from "./filter-store.ts";
import { BarButton } from "./Toolbar.tsx";
import {
    active,
    asideOptions,
    changedFilters,
    counts,
    cssColor,
    NOT_UNDER,
    notUnderOf,
    parents,
    pickSummary,
    rangeSummary,
    sameFilters,
    UNDER,
    type FilterChip,
    underName,
    validEnd,
    type Range,
    type RangeFilter,
} from "./filters.ts";
import { CROSS, FUNNEL, Glyph } from "./glyph.tsx";
import { Head, keepEscape, sideOf, Submenu, type Side } from "./menus.tsx";
import { useAnalysis } from "./snapshot.ts";
import { GraphStoreContext, useGraph } from "./store.ts";
import { shownItems } from "./view.ts";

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

/** A filter picked from a list: Under (one pick, #130), or Not under (#171) or a facet (several). */
interface Choice {
    readonly id: string;
    readonly name: string;
    readonly options: readonly ChoiceOption[];
    readonly picked: readonly string[];
    /** One pick, a radio list (Under). */
    readonly single?: boolean;
    /** The most options drawn at once: Not under's can be every item (#171). */
    readonly most?: number;
    /** Its row's summary, where it isn't its picks' names. */
    readonly summary?: string;
    /** The attribute its row is found by, holding its id; a facet's is `data-facet`. */
    readonly attr?: string;
    readonly set: (ids: string[]) => void;
}

/** Under's "Any" option (#130): no item, so every item shows. Never an item's id (ids are never empty). */
const ANY = "";

/** The most of Not under's options drawn at once (#171): thousands of rows would open slowly. */
const ASIDE_MOST = 200;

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
    const analysis = useAnalysis();
    const filters = useGraph((s) => s.filters);
    const byDefault = useGraph((s) => s.defaultFilters);
    const hidden = useGraph((s) => s.hiddenFields);
    const setPicks = useGraph((s) => s.setPicks);
    const setRange = useGraph((s) => s.setRange);
    const setUnder = useGraph((s) => s.setUnder);
    const setNotUnder = useGraph((s) => s.setNotUnder);
    const clearFilters = useGraph((s) => s.clearFilters);
    const { facets, ranges: allRanges, showDone } = useGraph(filterView);
    // The button the menu hangs from, while it is open.
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [view, setView] = useState<View>(null);
    // The row last opened, focused again on the way back.
    const [last, setLast] = useState<string | null>(null);
    const rowsRef = useRef<HTMLUListElement>(null);
    const limit = useMenuLimit(anchor);
    // A chip's request to open the menu (#132), at a filter's submenu once the menu is in (`wanted`).
    const store = useContext(GraphStoreContext);
    const group = useRef<HTMLDivElement>(null);
    const wanted = useRef<string | null>(null);
    useEffect(
        () =>
            store?.subscribe((s, before) => {
                const ask = s.filterMenu;
                if (ask === before.filterMenu || ask === null) return;
                const button = group.current?.querySelector<HTMLElement>(".filters-btn");
                if (button == null) return;
                wanted.current = ask.id;
                setView(null);
                setLast(ask.id);
                setAnchor(button);
            }),
        [store],
    );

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
    // Under's options (#130): Any, then every item with children, indented by its depth in the tree.
    const unders = useMemo(
        (): ChoiceOption[] =>
            model === null ? [] : [{ id: ANY, name: "Any" }, ...parents(model).map((p) => ({ ...p }))],
        [model],
    );
    // Not under's options (#171): every item Status's closed rule shows, and those picked.
    const aside = notUnderOf(filters);
    const asides = useMemo(
        (): ChoiceOption[] => (model === null ? [] : asideOptions(model, shownItems(model, showDone), aside)),
        [model, showDone, aside],
    );
    if (model === null) return null;
    const under = filters.under ?? null;

    // Under first (#130, as before #77: it narrows the whole graph to one subtree, and the others
    // filter inside it), then Not under (#171), then the rows of the fields Manage fields leaves on (#92).
    const underChoice: Choice = {
        id: UNDER,
        name: "Under",
        options: unders,
        picked: [under ?? ANY],
        single: true,
        summary: under === null ? "Any" : underName(model, under),
        attr: "data-under",
        set: (ids) => setUnder(ids[0] === undefined || ids[0] === ANY ? null : ids[0]),
    };
    const asideChoice: Choice = {
        id: NOT_UNDER,
        name: "Not under",
        options: asides,
        picked: aside,
        most: ASIDE_MOST,
        // One reads "#n title"; several, their keys alone.
        summary: pickSummary(aside.map((id) => (aside.length === 1 ? underName(model, id) : label(model, id)))),
        attr: "data-not-under",
        set: setNotUnder,
    };
    const facetChoices: Choice[] = facets.flatMap((f, i) =>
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
    const choices = [underChoice, asideChoice, ...facetChoices];
    const ranges = allRanges.filter((r) => !hidden.has(r.id));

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
    // which clears the selection: the window's listener sees the native event unless it's stopped. A click outside the menu and its submenu closes both.
    const onClose = (_: unknown, reason: "backdropClick" | "escapeKeyDown") => {
        if (reason === "escapeKeyDown" && view !== null) back();
        else close();
    };

    // The menu is in: a chip asked for a filter's submenu, so it opens beside its row, as a click would.
    const entered = () => {
        const id = wanted.current;
        wanted.current = null;
        if (id === null) return;
        const kind = ranges.some((r) => r.id === id) ? "range" : "choice";
        const attr = kind === "range" ? "data-range" : (choices.find((c) => c.id === id)?.attr ?? "data-facet");
        const row = rowsRef.current?.querySelector<HTMLElement>(`[${attr}="${CSS.escape(id)}"]`);
        if (row != null) go(kind, id, row);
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
                    if (choice.single === true) back();
                }}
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
                                data={{ [c.attr ?? "data-facet"]: c.id }}
                                name={c.name}
                                summary={c.summary ?? pickSummary(names)}
                                on={c.picked.some((id) => c.single !== true || id !== ANY)}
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
        <Box className="filters" role="group" aria-label="The filters" ref={group}>
            <BarButton
                className="filters-btn"
                color="inherit"
                icon={FUNNEL}
                open={anchor !== null}
                aria-haspopup="dialog"
                onClick={(e) => setAnchor(e.currentTarget)}
            >
                Filters
            </BarButton>
            <Popover
                open={anchor !== null}
                anchorEl={anchor}
                onClose={onClose}
                onKeyDown={keepEscape}
                anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
                slotProps={{
                    transition: { onEntered: entered },
                    paper: {
                        className: "fm fm-limit",
                        role: "dialog",
                        "aria-label": "Filters",
                        style: limit === undefined ? undefined : { maxHeight: limit },
                    },
                }}
            >
                {body}
            </Popover>
        </Box>
    );
}

/** The room kept for "+n" when the chips overflow the bar (its width allowing two digits), and their gap. */
const MORE_ROOM = 44;
const CHIP_GAP = 6;

/** The window's width, as React state: the chips' room follows it (#132). */
function useWindowWidth(): number {
    return useSyncExternalStore(
        (on) => {
            window.addEventListener("resize", on);
            return () => window.removeEventListener("resize", on);
        },
        () => window.innerWidth,
    );
}

/**
 * One chip per filter set away from the source's default (#132, in place of #115's clear-filters
 * button), after Filters: "Name: summary", in the menu's order (Under, Not under, the facets, the ranges;
 * `changedFilters`), so the default Status has none. Its × (or Delete or Backspace on it) puts that
 * filter alone back to its default, Status to its open and active statuses; its label opens the
 * Filters menu at that filter's submenu. The row never wraps: where the chips overflow it, as many as
 * fit stay beside "+n" (at least the first, which gives way with an ellipsis), measured before paint,
 * again as they or the window's width change; "+n" names the rest and opens the menu.
 */
export function FilterChips() {
    const analysis = useAnalysis();
    const filters = useGraph((s) => s.filters);
    const byDefault = useGraph((s) => s.defaultFilters);
    const { facets, ranges } = useGraph(filterView);
    const width = useWindowWidth();
    const model = analysis?.model ?? null;
    if (model === null) return null;
    const chips = changedFilters(model, facets, ranges, filters, byDefault);
    if (chips.length === 0) return null;
    // What the room was measured for: kept as one row (not remounted), so a chip that takes the focus
    // as another is cleared keeps it.
    const measure = `${chips.map((c) => `${c.id}=${c.summary}`).join("\u0000")}|${width}`;
    return <ChipRow chips={chips} measure={measure} />;
}

function ChipRow({ chips, measure }: { readonly chips: readonly FilterChip[]; readonly measure: string }) {
    const clearFilter = useGraph((s) => s.clearFilter);
    const openFilterMenu = useGraph((s) => s.openFilterMenu);
    const ref = useRef<HTMLDivElement | null>(null);
    // How many fit, for what was measured; measured again (every chip drawn first) when that changes.
    const [measured, setMeasured] = useState<{ readonly for: string; readonly fit: number } | null>(null);
    const fit = measured?.for === measure ? measured.fit : null;
    useLayoutEffect(() => {
        const el = ref.current;
        if (el === null || fit !== null || chips.length < 2) return;
        if (el.scrollWidth <= el.clientWidth) return;
        const room = el.clientWidth - MORE_ROOM - CHIP_GAP;
        let used = 0;
        let n = 0;
        for (const kid of el.querySelectorAll<HTMLElement>(".fchip")) {
            const w = kid.offsetWidth + (n === 0 ? 0 : CHIP_GAP);
            if (used + w > room) break;
            used += w;
            n += 1;
        }
        setMeasured({ for: measure, fit: Math.max(1, Math.min(n, chips.length - 1)) });
    }, [chips, fit, measure]);
    const shown = fit === null ? chips : chips.slice(0, fit);
    const rest = chips.slice(shown.length);
    // The chip goes as it's cleared: the focus moves to the next chip, else the one before, else to
    // the Filters button, rather than falling to the page.
    const clear = (id: string, el: HTMLElement | null) => {
        const row = el?.closest(".filter-chips");
        const all = [...(row?.querySelectorAll<HTMLElement>(".fchip") ?? [])];
        const at = el === null ? -1 : all.indexOf(el);
        const next =
            all[at + 1] ?? all[at - 1] ?? row?.closest(".toolbar")?.querySelector<HTMLElement>(".filters-btn") ?? null;
        next?.focus();
        clearFilter(id);
    };
    return (
        <Box
            ref={ref}
            className={`filter-chips${fit === null ? " measuring" : ""}`}
            role="group"
            aria-label="Filters set"
        >
            {shown.map((c) => (
                <Chip
                    key={c.id}
                    className="fchip"
                    data-chip={c.id}
                    size="small"
                    variant="outlined"
                    label={`${c.name}: ${c.summary}`}
                    title={`${c.name}: ${c.summary}`}
                    onClick={() => openFilterMenu(c.id)}
                    onDelete={(e: { currentTarget: EventTarget | null }) => {
                        const el =
                            e.currentTarget instanceof Element ? e.currentTarget.closest<HTMLElement>(".fchip") : null;
                        clear(c.id, el);
                    }}
                    deleteIcon={
                        <span className="fchip-x" role="button" aria-label={`Clear ${c.name} filter`} title="Clear">
                            <Glyph d={CROSS} size={12} />
                        </span>
                    }
                />
            ))}
            {rest.length === 0 ? null : (
                <Chip
                    className="fchip fchip-more"
                    size="small"
                    variant="outlined"
                    label={`+${rest.length}`}
                    aria-label={`${rest.length} more filters set: open the Filters menu`}
                    title={rest.map((c) => `${c.name}: ${c.summary}`).join("\n")}
                    onClick={() => openFilterMenu(null)}
                />
            )}
        </Box>
    );
}

/**
 * The filters' one note (#72), after the chips, apart from the buttons. Their count is in the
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
    const analysis = useAnalysis();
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
    /** A heading the option sits under (a milestone's, Open or Closed). */
    readonly group?: string;
    /** How far to indent it (Under's tree, #130). */
    readonly depth?: number;
}

interface ChoiceListProps {
    readonly choice: Pick<Choice, "name" | "options" | "picked" | "single" | "most">;
    /** It took the menu's place, so its heading offers ‹ back. */
    readonly inPlace: boolean;
    readonly onBack: () => void;
    readonly onPick: (ids: string[]) => void;
    /** ‹'s accessible name, where it goes back to something else than the filters (Card chip, #161). */
    readonly backLabel?: string;
}

/**
 * One filter's options, in the menu: a search field that narrows them, then each option with its
 * check, colour and count, under its group's heading if it has one. A click, or
 * Enter or Space on an option, toggles it and leaves the list open; Enter in the search toggles the
 * first match; ↓ from the search goes to the options, where the arrows move; ← on an option, or in
 * the search with the caret at its start, goes back to the rows.
 */
export function ChoiceList({ choice, inPlace, onBack, onPick, backLabel = "Back to the filters" }: ChoiceListProps) {
    const { name, options, picked, single = false, most = Infinity } = choice;
    const [query, setQuery] = useState("");
    const list = useRef<HTMLUListElement>(null);
    const q = query.trim().toLowerCase();
    const found = q === "" ? options : options.filter((o) => o.name.toLowerCase().includes(q));
    // The first `most`, and any picked past them, so a pick can always be unticked.
    const shown = found.length <= most ? found : found.filter((o, i) => i < most || picked.includes(o.id));
    const cut = found.length - shown.length;
    const toggle = (id: string) => {
        if (single) onPick([id]);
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
            <Head name={name} onBack={inPlace ? onBack : undefined} backLabel={backLabel} />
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
            {cut === 0 ? null : <Typography className="fm-cut">{`${cut} more: type to narrow`}</Typography>}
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
