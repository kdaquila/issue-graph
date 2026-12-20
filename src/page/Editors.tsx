// The editors in the panel's item details (#361): the title in place, the body as Markdown with a
// preview (never HTML), the parent and the blockers through combobox pickers. Each edit goes to the
// store's edit slice, which folds it into the pending ops; nothing here keeps an edit of its own
// once it's committed. The controls are MUI's (#394).
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import Markdown from "react-markdown";
import type { Analysis } from "../core/analyse.ts";
import { isAncestor, label } from "../core/model.ts";
import { ItemChip, itemClass, statusName } from "./chips.tsx";
import { search } from "./describe.ts";
import { useGraph } from "./store.ts";

/** Keeps Escape for the field it's pressed in: it cancels there and never clears the selection. */
function keepEscape(e: KeyboardEvent, then: () => void) {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    then();
}

/** The title: shown as a heading with an Edit button; Enter (or leaving the field) saves, Escape cancels. */
export function TitleEditor({ id, title }: { id: string; title: string }) {
    const edit = useGraph((s) => s.edit);
    const [draft, setDraft] = useState<string | null>(null);
    if (draft === null) {
        return (
            <Box className="title-line">
                <Typography className="title-text">{title}</Typography>
                <Button onClick={() => setDraft(title)} aria-label="Edit the title">
                    Edit
                </Button>
            </Box>
        );
    }
    const empty = draft.trim() === "";
    const save = () => {
        if (empty) return;
        edit({ kind: "setTitle", item: id, title: draft.trim() });
        setDraft(null);
    };
    return (
        <Box className="title-line editing">
            <TextField
                fullWidth
                value={draft}
                autoFocus
                error={empty}
                helperText={empty ? "A title can't be empty." : undefined}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => (empty ? undefined : save())}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        save();
                    } else keepEscape(e, () => setDraft(null));
                }}
                slotProps={{ htmlInput: { "aria-label": "Title" }, formHelperText: { role: "alert" } }}
            />
        </Box>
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
            <section className="psec body-sec">
                <Typography variant="subtitle2" component="h3" className="psec-h">
                    Body{" "}
                    <Button
                        onClick={() => {
                            setDraft(body);
                            setPreview(false);
                        }}
                        aria-label="Edit the body"
                    >
                        Edit
                    </Button>
                </Typography>
                {body.trim() === "" ? <p className="none">Empty</p> : <Body text={body} />}
            </section>
        );
    }
    return (
        <section className="psec body-sec editing">
            <Typography variant="subtitle2" component="h3" className="psec-h">
                Body
            </Typography>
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
        </section>
    );
}

/**
 * Picks an item by key or title: MUI's Autocomplete over the analysis' items (the search's matches,
 * `allow` deciding which may be picked), its list shown once something's typed. Enter (on the first
 * match, or the one the arrows reach) or a click picks; Escape closes the list, then clears the
 * field, and goes no further. `refuse` gives why a match can't be picked: it's shown, disabled,
 * with the reason under it, so it doesn't just vanish (#2). Also the address row's search, which
 * passes an `icon` for the field's start and a `title` for its tooltip (#51).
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
    refuse?: (id: string) => string | null;
    onPick: (id: string) => void;
    className?: string;
}) {
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const matches = search(analysis, query, 200).filter(allow).slice(0, 12);
    const { model } = analysis;
    return (
        <Autocomplete<string, false, false, false>
            className={`picker ${className ?? ""}`}
            options={matches}
            value={null}
            inputValue={query}
            open={open && query.trim() !== ""}
            onOpen={() => setOpen(true)}
            onClose={() => setOpen(false)}
            onInputChange={(_, v, reason) => {
                setQuery(reason === "input" ? v : "");
                if (reason === "input") setOpen(true);
            }}
            onKeyDown={(e) => {
                // Enter here picks a match, never submits a form round the picker.
                if (e.key === "Enter") e.preventDefault();
            }}
            onChange={(_, id) => {
                if (id === null) return;
                onPick(id);
                setQuery("");
                setOpen(false);
            }}
            filterOptions={(ids) => ids}
            getOptionDisabled={(id) => (refuse?.(id) ?? null) !== null}
            getOptionLabel={(id) => `${label(model, id)} ${model.items.get(id)?.title ?? ""}`}
            autoHighlight
            clearOnEscape
            noOptionsText="No match"
            slotProps={{ listbox: { "aria-label": `${name}: matches` }, popper: { className: "picker-popper" } }}
            renderOption={(props, id) => {
                const { key, ...rest } = props;
                const why = refuse?.(id) ?? null;
                return (
                    <li key={key} {...rest} className={`${rest.className ?? ""} pick-opt`}>
                        <span className="key">{label(model, id)}</span>
                        <span className="ti">{model.items.get(id)?.title}</span>
                        <span className={`chip ${itemClass(analysis, id)}`}>{statusName(analysis, id)}</span>
                        {why !== null ? <span className="why">{why}</span> : null}
                    </li>
                );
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
    );
}

/** "Under: #W › #E", with a picker to move the item and a button to move it to the top. */
export function ParentEditor({ analysis, id, children }: { analysis: Analysis; id: string; children: ReactNode }) {
    const edit = useGraph((s) => s.edit);
    const [picking, setPicking] = useState(false);
    const { model } = analysis;
    const parent = model.items.get(id)?.parent ?? null;
    return (
        <div className="under-edit">
            {children}
            <Box className="edit-row">
                <Button onClick={() => setPicking(!picking)} aria-expanded={picking}>
                    Change parent
                </Button>
                {parent !== null ? (
                    <Button onClick={() => edit({ kind: "setParent", item: id, parent: null })}>
                        Move to the top level
                    </Button>
                ) : null}
            </Box>
            {picking ? (
                <Picker
                    analysis={analysis}
                    label="New parent"
                    placeholder="Parent: #n or title"
                    allow={(c) => c !== id && c !== parent && !isAncestor(model, id, c)}
                    onPick={(p) => {
                        edit({ kind: "setParent", item: id, parent: p });
                        setPicking(false);
                    }}
                />
            ) : null}
        </div>
    );
}

/** Each link's reason, judged once per analysis: it's new with every edit list, so they're judged afresh. */
const reasons = new WeakMap<Analysis, Map<string, string | null>>();
function judged(analysis: Analysis, key: string, judge: () => string | null): string | null {
    let known = reasons.get(analysis);
    if (known === undefined) reasons.set(analysis, (known = new Map()));
    if (!known.has(key)) known.set(key, judge());
    return known.get(key) ?? null;
}

/**
 * The item's blockers, each with a ×, and a picker to add one. The picker refuses what a drag
 * would (#2): a match that would link the item to itself, link it twice or bring in an error (a
 * cycle, an ancestor or descendant link) is shown disabled with the drag's reason, judged once per
 * edit list; a pick goes through the slice's `link`, as a drop does, and says why if it's refused.
 */
export function BlockersEditor({ analysis, id }: { analysis: Analysis; id: string }) {
    const edit = useGraph((s) => s.edit);
    const link = useGraph((s) => s.link);
    const linkRefused = useGraph((s) => s.linkRefused);
    const [refused, setRefused] = useState<string | null>(null);
    const blockedBy = analysis.model.items.get(id)?.blockedBy ?? [];
    const refuse = (b: string) => judged(analysis, `${b}>${id}`, () => linkRefused(b, id));
    return (
        <section className="psec">
            <Typography variant="subtitle2" component="h3" className="psec-h">
                Blocked by<span className="n"> ({blockedBy.length})</span>
            </Typography>
            {blockedBy.length === 0 ? (
                <Typography className="none">None</Typography>
            ) : (
                <ul className="chips">
                    {blockedBy.map((b) => (
                        <li key={b} className="removable">
                            <ItemChip id={b} withTitle />
                            <IconButton
                                size="small"
                                aria-label={`Remove the link: ${label(analysis.model, b)} no longer blocks ${label(analysis.model, id)}`}
                                title="Remove this link"
                                onClick={() => edit({ kind: "removeBlocker", item: id, blocker: b })}
                            >
                                ×
                            </IconButton>
                        </li>
                    ))}
                </ul>
            )}
            <Picker
                analysis={analysis}
                label="Add a blocker"
                placeholder="Add a blocker: #n or title"
                refuse={refuse}
                onPick={(b) => setRefused(link(b, id))}
            />
            {refused !== null ? (
                <Typography role="status" className="pick-refused">
                    {refused}
                </Typography>
            ) : null}
        </section>
    );
}
