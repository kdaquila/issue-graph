// The editors in the panel's item details (#361, #82): each part a heading with its value or
// controls under it (`Part`). The title in place (with Save and Cancel, as the body has, #97), the body as Markdown with a preview (never HTML),
// the status, type and fields through selects and fields, the parent through a combobox picker with
// an × to clear it, and Blocked by, Blocks and Children as one kind of list (`RelationList`): a row
// per item, its line (key, title, status chip) and an ×, and an "Add …" picker under them. Each edit goes to the store's edit
// slice, which folds it into the pending ops; nothing here keeps an edit of its own once it's
// committed. The controls are MUI's (#394).
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import ListItemText from "@mui/material/ListItemText";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import Markdown from "react-markdown";
import type { ListImperativeAPI } from "react-window";
import type { Field, FieldValue } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import { label } from "../core/model.ts";
import { fieldFacet } from "./filters.ts";
import { ItemLine, OptionName, useOptionSwatches } from "./chips.tsx";
import { search } from "./describe.ts";
import { keepEscape as menuKeepsEscape } from "./menus.tsx";
import { JudgeQueue, PickerListbox, PickerRowsContext, type Judgement } from "./PickerList.tsx";
import { useGraph } from "./store.ts";

/** Keeps Escape for the field it's pressed in: it cancels there and never clears the selection. */
function keepEscape(e: KeyboardEvent, then: () => void) {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    then();
}

/**
 * One part of the item's details (#82): a small heading (with a count, and an action such as Edit
 * beside it), then its value or controls below. Every part of the panel is one.
 */
export function Part({
    title,
    count,
    action,
    className,
    children,
}: {
    title: string;
    count?: number;
    action?: ReactNode;
    className?: string;
    children: ReactNode;
}) {
    return (
        <section className={`psec ${className ?? ""}`} aria-label={title}>
            <Typography variant="subtitle2" component="h3" className="psec-h">
                {title}
                {count === undefined ? null : <span className="n"> ({count})</span>}
                {action}
            </Typography>
            {children}
        </section>
    );
}

/** A title is one line: a newline typed or pasted into the field becomes a space (#97). */
export function oneLine(text: string): string {
    return text.replace(/\r\n|[\r\n]/g, " ");
}

/**
 * The title, under its heading with an Edit button. Its edit mode is the Body's (#97): the field,
 * then Cancel and Save title under it; Enter saves too (the title is one line), Escape cancels, and
 * clicking away leaves the edit open, as the Body's does. The field wraps a long title rather than
 * scrolling it, and never holds a newline. An empty title is refused.
 */
export function TitleEditor({ id, title }: { id: string; title: string }) {
    const edit = useGraph((s) => s.edit);
    const [draft, setDraft] = useState<string | null>(null);
    if (draft === null) {
        return (
            <Part
                title="Title"
                className="title-sec"
                action={
                    <Button onClick={() => setDraft(title)} aria-label="Edit the title">
                        Edit
                    </Button>
                }
            >
                <Typography className="title-text">{title}</Typography>
            </Part>
        );
    }
    const empty = draft.trim() === "";
    const save = () => {
        if (empty) return;
        edit({ kind: "setTitle", item: id, title: draft.trim() });
        setDraft(null);
    };
    return (
        <Part title="Title" className="title-sec editing">
            <TextField
                multiline
                fullWidth
                minRows={1}
                value={draft}
                autoFocus
                error={empty}
                helperText={empty ? "A title can't be empty." : undefined}
                onChange={(e) => setDraft(oneLine(e.target.value))}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        // An IME's Enter picks its candidate; it isn't the title's.
                        if (e.nativeEvent.isComposing) return;
                        e.preventDefault();
                        save();
                    } else keepEscape(e, () => setDraft(null));
                }}
                slotProps={{ htmlInput: { "aria-label": "Title" }, formHelperText: { role: "alert" } }}
            />
            <Box className="actions">
                <Button onClick={() => setDraft(null)}>Cancel</Button>
                <Button variant="contained" color="primary" disabled={empty} onClick={save}>
                    Save title
                </Button>
            </Box>
        </Part>
    );
}

/** Markdown as React elements: raw HTML in it is dropped, never rendered. */
export function Body({ text }: { text: string }) {
    return (
        <div className="md">
            <Markdown skipHtml>{text}</Markdown>
        </div>
    );
}

/** The body: its Markdown shown, and an editor with Write and Preview tabs. */
export function BodyEditor({ id, body }: { id: string; body: string }) {
    const edit = useGraph((s) => s.edit);
    const [draft, setDraft] = useState<string | null>(null);
    const [preview, setPreview] = useState(false);
    if (draft === null) {
        return (
            <Part
                title="Body"
                className="body-sec"
                action={
                    <Button
                        onClick={() => {
                            setDraft(body);
                            setPreview(false);
                        }}
                        aria-label="Edit the body"
                    >
                        Edit
                    </Button>
                }
            >
                {body.trim() === "" ? <p className="none">Empty</p> : <Body text={body} />}
            </Part>
        );
    }
    return (
        <Part title="Body" className="body-sec editing">
            <Tabs value={preview ? 1 : 0} onChange={(_, v: number) => setPreview(v === 1)} aria-label="The body">
                <Tab label="Write" />
                <Tab label="Preview" />
            </Tabs>
            {preview ? (
                <Body text={draft} />
            ) : (
                <TextField
                    multiline
                    fullWidth
                    rows={12}
                    value={draft}
                    autoFocus
                    className="mono"
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => keepEscape(e, () => setDraft(null))}
                    slotProps={{ htmlInput: { "aria-label": "Body (Markdown)" } }}
                />
            )}
            <Box className="actions">
                <Button onClick={() => setDraft(null)}>Cancel</Button>
                <Button
                    variant="contained"
                    color="primary"
                    onClick={() => {
                        edit({ kind: "setBody", item: id, body: draft });
                        setDraft(null);
                    }}
                >
                    Save body
                </Button>
            </Box>
        </Part>
    );
}

/**
 * Picks an item by key or title: MUI's Autocomplete over the analysis' items (`allow` deciding
 * which may be picked). Its list opens as soon as the field is focused or clicked, every item in
 * the model's order, and narrows to the search's matches as you type (#93); it's virtualized
 * (`PickerListbox`), so thousands of items open at once. Enter (on the first match once something's
 * typed, or the one the arrows reach) or a click picks; Escape closes the list, then clears the
 * field, and goes no further. `refuse` gives why a match can't be picked: it's shown, disabled,
 * with the reason under it, so it doesn't just vanish (#2); judged only for the rows drawn, a few
 * at a time (`JudgeQueue`), and a pick of one not judged yet goes to `onPick`, whose own judgement
 * says why. Also the address row's search, which passes an `icon` for the field's start and a
 * `title` for its tooltip (#51).
 */
export function Picker({
    analysis,
    label: name,
    placeholder,
    allow = () => true,
    refuse,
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
    allow?: (id: string) => boolean;
    refuse?: Judgement;
    onPick: (id: string) => void;
    className?: string;
}) {
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const listRef = useRef<ListImperativeAPI | null>(null);
    // The refusals the drawn rows still need, judged a few at a time (#93).
    const [queue] = useState(() => new JudgeQueue());
    useEffect(() => () => queue.stop(), [queue]);
    useSyncExternalStore(queue.subscribe, queue.version);
    const { model } = analysis;
    const typed = query.trim() !== "";
    const matches = (typed ? search(analysis, query, Infinity) : [...model.items.keys()]).filter(allow);
    return (
        <PickerRowsContext value={{ analysis, refuse: refuse ?? null, queue, listRef, query }}>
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

/** The value a select shows for "no value": MUI's Select wants a string, never null. */
const NONE = "";

/** A select under a part's heading: MUI's Select, its menu keeping Escape from the page (#82). */
function Choice({
    name,
    value,
    onChange,
    children,
}: {
    name: string;
    value: string;
    onChange: (value: string) => void;
    children: ReactNode;
}) {
    return (
        <Select
            size="small"
            fullWidth
            className="choice"
            value={value}
            displayEmpty
            onChange={(e) => onChange(e.target.value)}
            inputProps={{ "aria-label": name }}
            MenuProps={{ onKeyDown: menuKeepsEscape }}
        >
            {children}
        </Select>
    );
}

/**
 * The status: one of the input's statuses (#82), each after its colour's swatch, the card chip's
 * (#120), in the field and in its list.
 */
export function StatusEditor({ analysis, id }: { analysis: Analysis; id: string }) {
    const edit = useGraph((s) => s.edit);
    const colours = useOptionSwatches("status");
    const item = analysis.model.items.get(id);
    if (item === undefined) return null;
    return (
        <Part title="Status">
            <Choice
                name="Status"
                value={item.status}
                onChange={(status) => edit({ kind: "setStatus", item: id, status })}
            >
                {analysis.model.input.meta.statuses.map((st) => (
                    <MenuItem key={st.id} value={st.id}>
                        <OptionName swatch={colours?.get(st.id)} name={st.name} />
                    </MenuItem>
                ))}
            </Choice>
        </Part>
    );
}

/**
 * The type: one of the input's types, or none (#82). Not shown where the input has no types. Each
 * after its swatch where the types have colours (#120).
 */
export function TypeEditor({ analysis, id }: { analysis: Analysis; id: string }) {
    const edit = useGraph((s) => s.edit);
    const colours = useOptionSwatches("type");
    const item = analysis.model.items.get(id);
    const types = analysis.model.input.meta.types ?? [];
    if (item === undefined || (types.length === 0 && (item.type ?? null) === null)) return null;
    return (
        <Part title="Type">
            <Choice
                name="Type"
                value={item.type ?? NONE}
                onChange={(type) => edit({ kind: "setType", item: id, type: type === NONE ? null : type })}
            >
                <MenuItem value={NONE}>
                    <em className="muted">None</em>
                </MenuItem>
                {types.map((t) => (
                    <MenuItem key={t.id} value={t.id}>
                        <OptionName swatch={colours?.get(t.id)} name={t.name} />
                    </MenuItem>
                ))}
            </Choice>
        </Part>
    );
}

/**
 * One of the input's fields, under its name (#82): a select of its options (single, with None), a
 * list of checkboxes (multi), the browser's date field (date), or a field committed on Enter or on
 * leaving it, Escape putting it back (number and text). Clearing it removes the value. A select
 * field's options each after their swatch where its options have colours (#120), closed and open.
 */
export function FieldEditor({ id, field, value }: { id: string; field: Field; value: FieldValue | undefined }) {
    const edit = useGraph((s) => s.edit);
    const colours = useOptionSwatches(fieldFacet(field.id));
    const set = (v: FieldValue | null) => edit({ kind: "setField", item: id, field: field.id, value: v });
    const options = field.options ?? [];
    const name = field.name;
    let control: ReactNode;
    switch (field.kind) {
        case "single":
            control = (
                <Choice
                    name={name}
                    value={typeof value === "string" ? value : NONE}
                    onChange={(v) => set(v === NONE ? null : v)}
                >
                    <MenuItem value={NONE}>
                        <em className="muted">None</em>
                    </MenuItem>
                    {options.map((o) => (
                        <MenuItem key={o.id} value={o.id}>
                            <OptionName swatch={colours?.get(o.id)} name={o.name} />
                        </MenuItem>
                    ))}
                </Choice>
            );
            break;
        case "multi": {
            const picked = Array.isArray(value) ? value : [];
            control = (
                <Select<string[]>
                    size="small"
                    fullWidth
                    multiple
                    displayEmpty
                    className="choice"
                    value={picked}
                    // Kept in the options' order, as the tracker shows them.
                    onChange={(e) => {
                        const v = e.target.value;
                        const chosen = new Set(typeof v === "string" ? v.split(",") : v);
                        set(options.filter((o) => chosen.has(o.id)).map((o) => o.id));
                    }}
                    renderValue={(ids) =>
                        ids.length === 0 ? (
                            <em className="muted">None</em>
                        ) : (
                            <span className="opt-names">
                                {options
                                    .filter((o) => ids.includes(o.id))
                                    .map((o) => (
                                        <OptionName key={o.id} swatch={colours?.get(o.id)} name={o.name} />
                                    ))}
                            </span>
                        )
                    }
                    inputProps={{ "aria-label": name }}
                    MenuProps={{ onKeyDown: menuKeepsEscape }}
                >
                    {options.map((o) => (
                        <MenuItem key={o.id} value={o.id}>
                            <Checkbox size="small" checked={picked.includes(o.id)} />
                            {colours === null ? null : (
                                <i
                                    className="swatch opt-swatch"
                                    style={{ background: colours.get(o.id)?.color }}
                                    aria-hidden="true"
                                />
                            )}
                            <ListItemText primary={o.name} />
                        </MenuItem>
                    ))}
                </Select>
            );
            break;
        }
        case "date":
            control = (
                <TextField
                    size="small"
                    fullWidth
                    type="date"
                    value={typeof value === "string" ? value : ""}
                    // The browser gives a whole date or nothing: each is one edit, folded into one op.
                    onChange={(e) => set(e.target.value === "" ? null : e.target.value)}
                    slotProps={{ htmlInput: { "aria-label": name } }}
                />
            );
            break;
        case "number":
        case "text":
            control = (
                <TypedField
                    key={`${id}:${field.id}:${String(value ?? "")}`}
                    name={name}
                    number={field.kind === "number"}
                    value={value === undefined || Array.isArray(value) ? "" : String(value)}
                    onCommit={(text) => {
                        if (text.trim() === "") set(null);
                        else if (field.kind === "number") set(Number(text));
                        else set(text);
                    }}
                />
            );
            break;
    }
    return <Part title={name}>{control}</Part>;
}

/** A number or text field: its draft committed on Enter or on leaving it; Escape puts it back. */
function TypedField({
    name,
    number,
    value,
    onCommit,
}: {
    name: string;
    number: boolean;
    value: string;
    onCommit: (text: string) => void;
}) {
    const [draft, setDraft] = useState(value);
    const bad = number && draft.trim() !== "" && !Number.isFinite(Number(draft));
    const commit = () => {
        if (!bad && draft !== value) onCommit(draft);
    };
    return (
        <TextField
            size="small"
            fullWidth
            type={number ? "number" : "text"}
            value={draft}
            error={bad}
            helperText={bad ? "A number, such as 3 or 2.5." : undefined}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    commit();
                } else keepEscape(e, () => setDraft(value));
            }}
            slotProps={{ htmlInput: { "aria-label": name } }}
        />
    );
}

/** Each pick's reason, judged once per analysis: it's new with every edit list, so they're judged afresh. */
const reasons = new WeakMap<Analysis, Map<string, string | null>>();

/**
 * A picker's judgement, kept per analysis under the key `keyOf` gives (naming both ends, so another
 * selected item is judged afresh): `judge` works a reason out once, `known` reads it if it's kept.
 */
function judgement(analysis: Analysis, keyOf: (id: string) => string, judge: (id: string) => string | null): Judgement {
    const kept = () => {
        let known = reasons.get(analysis);
        if (known === undefined) reasons.set(analysis, (known = new Map()));
        return known;
    };
    return {
        judge: (id) => {
            const known = kept();
            const key = keyOf(id);
            if (!known.has(key)) known.set(key, judge(id));
            return known.get(key) ?? null;
        },
        known: (id) => kept().get(keyOf(id)),
    };
}

/**
 * One row of a part: the item as a line (#120: its key and title, a click jumping to it, then its
 * status's small chip) and an × that undoes the relation. The parent's row and every row of
 * Blocked by, Blocks and Children (#82).
 */
function Row({
    analysis,
    id,
    remove,
    onRemove,
}: {
    analysis: Analysis;
    id: string;
    remove: string;
    onRemove: () => void;
}) {
    return (
        <li className="removable">
            <ItemLine analysis={analysis} id={id} />
            <IconButton size="small" aria-label={remove} title={remove} onClick={onRemove}>
                ×
            </IconButton>
        </li>
    );
}

/**
 * Blocked by, Blocks and Children alike (#82): a row per item, its line and an × (`remove` says what
 * it does), then an "Add …" picker whose matches `refuse` judges, a refused one shown disabled with
 * its reason; a pick goes through `add`, which says why if it's refused all the same.
 */
function RelationList({
    analysis,
    title,
    ids,
    remove,
    onRemove,
    add,
    placeholder,
    refuse,
    onAdd,
}: {
    analysis: Analysis;
    title: string;
    ids: readonly string[];
    remove: (other: string) => string;
    onRemove: (other: string) => void;
    /** The picker's accessible name, such as "Add a blocker". */
    add: string;
    placeholder: string;
    refuse: Judgement;
    onAdd: (other: string) => string | null;
}) {
    const [refused, setRefused] = useState<string | null>(null);
    return (
        <Part title={title} count={ids.length}>
            {ids.length === 0 ? (
                <Typography className="none">None</Typography>
            ) : (
                <ul className="chips rel-list">
                    {ids.map((o) => (
                        <Row key={o} analysis={analysis} id={o} remove={remove(o)} onRemove={() => onRemove(o)} />
                    ))}
                </ul>
            )}
            <Picker
                analysis={analysis}
                label={add}
                placeholder={placeholder}
                refuse={refuse}
                onPick={(o) => setRefused(onAdd(o))}
            />
            {refused !== null ? (
                <Typography role="status" className="pick-refused">
                    {refused}
                </Typography>
            ) : null}
        </Part>
    );
}

/**
 * The item's blockers (#361, #82). The picker refuses what a drag would (#2): a match that would
 * link the item to itself, link it twice or bring in an error (a cycle, an ancestor or descendant
 * link) is shown disabled with the drag's reason, judged once per edit list; a pick goes through
 * the slice's `link`, as a drop does.
 */
export function BlockersEditor({ analysis, id }: { analysis: Analysis; id: string }) {
    const unlink = useGraph((s) => s.unlink);
    const link = useGraph((s) => s.link);
    const linkRefused = useGraph((s) => s.linkRefused);
    const { model } = analysis;
    return (
        <RelationList
            analysis={analysis}
            title="Blocked by"
            ids={model.items.get(id)?.blockedBy ?? []}
            remove={(b) => `Remove the link: ${label(model, b)} no longer blocks ${label(model, id)}`}
            onRemove={(b) => unlink(b, id)}
            add="Add a blocker"
            placeholder="Add a blocker"
            refuse={judgement(
                analysis,
                (b) => `${b}>${id}`,
                (b) => linkRefused(b, id),
            )}
            onAdd={(b) => link(b, id)}
        />
    );
}

/** What the item blocks (#82): the same list, the item the blocker in each link. */
export function BlocksEditor({ analysis, id }: { analysis: Analysis; id: string }) {
    const unlink = useGraph((s) => s.unlink);
    const link = useGraph((s) => s.link);
    const linkRefused = useGraph((s) => s.linkRefused);
    const { model } = analysis;
    return (
        <RelationList
            analysis={analysis}
            title="Blocks"
            ids={model.blocks.get(id) ?? []}
            remove={(o) => `Remove the link: ${label(model, id)} no longer blocks ${label(model, o)}`}
            onRemove={(o) => unlink(id, o)}
            add="Add an item it blocks"
            placeholder="Add an item it blocks"
            refuse={judgement(
                analysis,
                (o) => `${id}>${o}`,
                (o) => linkRefused(id, o),
            )}
            onAdd={(o) => link(id, o)}
        />
    );
}

/**
 * The item's children (#82): adding one moves it under this item (refused, saying why, if it would
 * loop, is already here, or brings in an error, such as past the source's depth limit); its × moves
 * it to the top level, as GitHub's removeSubIssue leaves a sub-issue.
 */
export function ChildrenEditor({ analysis, id }: { analysis: Analysis; id: string }) {
    const edit = useGraph((s) => s.edit);
    const reparent = useGraph((s) => s.reparent);
    const parentRefused = useGraph((s) => s.parentRefused);
    const { model } = analysis;
    return (
        <RelationList
            analysis={analysis}
            title="Children"
            ids={model.children.get(id) ?? []}
            remove={(c) => `Remove the child: ${label(model, c)} moves to the top level`}
            onRemove={(c) => edit({ kind: "setParent", item: c, parent: null })}
            add="Add a child"
            placeholder="Add a child"
            refuse={judgement(
                analysis,
                (c) => `${c}^${id}`,
                (c) => parentRefused(c, id),
            )}
            onAdd={(c) => reparent(c, id)}
        />
    );
}

/**
 * The parent (#82): its line and an × that moves the item to the top level, or "None (top level)"
 * (or a parent outside the graph, `outside`), then a picker to set it, whose matches are judged as
 * Children's are. Replaces #361's Change parent and Move to the top level.
 */
export function ParentEditor({ analysis, id, outside }: { analysis: Analysis; id: string; outside?: ReactNode }) {
    const edit = useGraph((s) => s.edit);
    const reparent = useGraph((s) => s.reparent);
    const parentRefused = useGraph((s) => s.parentRefused);
    const [refused, setRefused] = useState<string | null>(null);
    const { model } = analysis;
    const parent = model.items.get(id)?.parent ?? null;
    return (
        <Part title="Parent">
            {parent !== null ? (
                <ul className="chips rel-list">
                    <Row
                        analysis={analysis}
                        id={parent}
                        remove={`Clear the parent: ${label(model, id)} moves to the top level`}
                        onRemove={() => edit({ kind: "setParent", item: id, parent: null })}
                    />
                </ul>
            ) : (
                <Typography className="none">{outside ?? "None (top level)"}</Typography>
            )}
            <Picker
                analysis={analysis}
                label="Set the parent"
                placeholder="Set the parent"
                refuse={judgement(
                    analysis,
                    (p) => `${id}^${p}`,
                    (p) => parentRefused(id, p),
                )}
                onPick={(p) => setRefused(reparent(id, p))}
            />
            {refused !== null ? (
                <Typography role="status" className="pick-refused">
                    {refused}
                </Typography>
            ) : null}
        </Part>
    );
}
