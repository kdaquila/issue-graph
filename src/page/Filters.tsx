// The filters' row in the toolbar (#360): Under, then one combobox per facet the input's metadata
// offers (filters.ts), a from-to range per date and number field (#375), a count of what they keep,
// Clear filters, and the filters' one note. Nothing here names a field: another source's types,
// statuses and fields just work (.claude/rules/filters.md). The controls are MUI's (#394).
import Alert from "@mui/material/Alert";
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import Radio from "@mui/material/Radio";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useMemo, useState } from "react";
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
    const underPick = useMemo(() => (filters.under === null ? NONE : [filters.under]), [filters.under]);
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
        <Box className="filters" role="group" aria-label="Filters">
            <Combo
                id="under"
                label="Under"
                single
                options={under}
                picked={underPick}
                onChange={(ids) => setUnder(ids[0] ?? null)}
                placeholder="Anywhere"
            />
            {facets.map((f, i) => (
                <Combo
                    key={f.id}
                    id={f.id}
                    label={f.name}
                    options={options[i] ?? []}
                    picked={filters.picks[f.id] ?? NONE}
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
                    <Typography component="span" className="filter-count" role="status">
                        {kept} of {considered.length} match
                    </Typography>
                    <Button onClick={clearFilters}>Clear filters</Button>
                </>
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
        </Box>
    );
}

const OPEN: Range = { from: null, to: null };
const NONE: readonly string[] = [];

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
    const end = (which: "from" | "to") => (
        <TextField
            type={type}
            className={`rng-${which}`}
            value={shown(which)}
            onChange={(e) => edit(which, e.target.value)}
            slotProps={{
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
        <Box className="rng" data-range={id} role="group" aria-label={`${name} range`}>
            <Typography component="span" className="rng-l" aria-hidden="true">
                {name}
            </Typography>
            {end("from")}
            <span className="rng-to" aria-hidden="true">
                –
            </span>
            {end("to")}
            {set ? (
                <IconButton
                    size="small"
                    aria-label={`Clear ${name} range`}
                    onClick={() => {
                        setDraft({ from: "", to: "" });
                        onChange(OPEN);
                    }}
                >
                    ×
                </IconButton>
            ) : null}
        </Box>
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
 * One filter: MUI's Autocomplete, multiple, kept to one line: the first pick a chip with its ×, the
 * rest a "+n" chip (always, not only while it's unfocused as `limitTags` would). Typing narrows the
 * list, Enter or a click toggles an option, Backspace on an empty field drops the last pick, and
 * Escape closes the list (before it can clear the selection: Autocomplete stops it there).
 */
export function Combo({ id, label, options, picked, onChange, single = false, placeholder }: ComboProps) {
    const byId = useMemo(() => new Map(options.map((o) => [o.id, o] as const)), [options]);
    // The same array while the picks are (the store keeps theirs; NONE stands for none): Autocomplete
    // takes a new value as a change, and a change puts the field's text back, even mid-typing.
    const value = useMemo(() => picked.map((p) => byId.get(p) ?? { id: p, name: p }), [picked, byId]);
    const grouped = options.some((o) => o.group !== undefined);
    return (
        <Autocomplete<ComboOption, true, true, false>
            multiple
            disableClearable
            autoHighlight
            disableCloseOnSelect={!single}
            className="cb"
            data-facet={id}
            options={options}
            value={value}
            onChange={(_, next) => {
                const ids = next.map((o) => o.id);
                // A single pick replaces the one before it.
                onChange(single ? ids.slice(-1) : ids);
            }}
            getOptionLabel={(o) => o.name}
            getOptionKey={(o) => o.id}
            isOptionEqualToValue={(o, v) => o.id === v.id}
            {...(grouped ? { groupBy: (o: ComboOption) => o.group ?? "" } : {})}
            renderGroup={(params) => (
                // "No …" has no group: no empty heading over it.
                <li key={params.key} className="cb-grp">
                    {params.group === "" ? null : <div className="cb-grp-h">{params.group}</div>}
                    <ul className="cb-grp-ul">{params.children}</ul>
                </li>
            )}
            noOptionsText="No matches"
            slotProps={{ listbox: { "aria-label": label } }}
            renderValue={(picks, getItemProps) => {
                const first = picks[0];
                if (first === undefined) return null;
                const rest = picks.slice(1).map((o) => o.name);
                const { key, ...item } = getItemProps({ index: 0 });
                return [
                    <Chip
                        key={key}
                        {...item}
                        size="small"
                        className={`${item.className} pick`}
                        label={first.name}
                        title={first.name}
                    />,
                    rest.length > 0 ? (
                        <Chip
                            key="more"
                            size="small"
                            variant="outlined"
                            className="more"
                            label={`+${rest.length}`}
                            title={`${rest.length} more selected: ${rest.join(", ")}`}
                            aria-label={`${rest.length} more selected: ${rest.join(", ")}`}
                        />
                    ) : null,
                ];
            }}
            renderOption={(props, o, { selected }) => {
                const { key, style, ...rest } = props;
                const color = cssColor(o.color);
                const Mark = single ? Radio : Checkbox;
                return (
                    <li
                        key={key}
                        {...rest}
                        className={`${rest.className ?? ""} cb-opt`}
                        style={o.depth === undefined ? style : { ...style, paddingLeft: 8 + 16 * o.depth }}
                    >
                        <Mark size="small" checked={selected} tabIndex={-1} disableRipple className="cb-mark" />
                        {color === undefined ? null : (
                            <i className="swatch" style={{ background: color }} aria-hidden="true" />
                        )}
                        <span className="nm">{o.name}</span>
                        {o.count === undefined ? null : <small>{o.count}</small>}
                    </li>
                );
            }}
            renderInput={(params) => (
                <TextField
                    {...params}
                    label={label}
                    placeholder={value.length === 0 ? placeholder : undefined}
                    slotProps={{
                        ...params.slotProps,
                        inputLabel: { ...params.slotProps.inputLabel, shrink: true },
                    }}
                />
            )}
        />
    );
}
