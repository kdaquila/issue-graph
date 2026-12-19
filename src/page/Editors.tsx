// The editors in the panel's item details (#361): the title in place, the body as Markdown with a
// preview (never HTML), the parent and the blockers through combobox pickers. Each edit goes to the
// store's edit slice, which folds it into the pending ops; nothing here keeps an edit of its own
// once it's committed.
import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import Markdown from "react-markdown";
import type { Analysis } from "../core/analyse.ts";
import { isAncestor, label } from "../core/model.ts";
import { stateLabel } from "../core/states.ts";
import { ItemChip, stateClass } from "./chips.tsx";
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
            <div className="title-line">
                <p className="title-text">{title}</p>
                <button type="button" className="small" onClick={() => setDraft(title)} aria-label="Edit the title">
                    Edit
                </button>
            </div>
        );
    }
    const empty = draft.trim() === "";
    const save = () => {
        if (empty) return;
        edit({ kind: "setTitle", item: id, title: draft.trim() });
        setDraft(null);
    };
    return (
        <div className="title-line editing">
            <input
                type="text"
                aria-label="Title"
                aria-invalid={empty}
                value={draft}
                autoFocus
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => (empty ? undefined : save())}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        save();
                    } else keepEscape(e, () => setDraft(null));
                }}
            />
            {empty ? (
                <p className="field-error" role="alert">
                    A title can't be empty.
                </p>
            ) : null}
        </div>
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
                <h3>
                    Body{" "}
                    <button
                        type="button"
                        className="small"
                        onClick={() => {
                            setDraft(body);
                            setPreview(false);
                        }}
                        aria-label="Edit the body"
                    >
                        Edit
                    </button>
                </h3>
                {body.trim() === "" ? <p className="none">Empty</p> : <Body text={body} />}
            </section>
        );
    }
    return (
        <section className="psec body-sec editing">
            <h3>Body</h3>
            <p className="tabs" role="tablist" aria-label="The body">
                <button type="button" role="tab" aria-selected={!preview} onClick={() => setPreview(false)}>
                    Write
                </button>
                <button type="button" role="tab" aria-selected={preview} onClick={() => setPreview(true)}>
                    Preview
                </button>
            </p>
            {preview ? (
                <Body text={draft} />
            ) : (
                <textarea
                    aria-label="Body (Markdown)"
                    value={draft}
                    rows={12}
                    autoFocus
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => keepEscape(e, () => setDraft(null))}
                />
            )}
            <p className="actions">
                <button type="button" onClick={() => setDraft(null)}>
                    Cancel
                </button>
                <button
                    type="button"
                    onClick={() => {
                        edit({ kind: "setBody", item: id, body: draft });
                        setDraft(null);
                    }}
                >
                    Save body
                </button>
            </p>
        </section>
    );
}

/**
 * Picks an item by key or title: an ARIA combobox over the analysis' items, `allow` deciding which
 * may be picked. Enter or a click picks; Escape closes the list.
 */
export function Picker({
    analysis,
    label: name,
    placeholder,
    allow,
    onPick,
}: {
    analysis: Analysis;
    label: string;
    placeholder: string;
    allow: (id: string) => boolean;
    onPick: (id: string) => void;
}) {
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const listId = useId();
    const matches = search(analysis, query, 200).filter(allow).slice(0, 12);
    const showList = open && query.trim() !== "";
    const pick = (id: string | undefined) => {
        if (id === undefined) return;
        onPick(id);
        setQuery("");
        setOpen(false);
    };
    return (
        <div className="picker">
            <input
                type="search"
                role="combobox"
                aria-label={name}
                placeholder={placeholder}
                aria-expanded={showList}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={showList && matches.length > 0 ? `${listId}-${active}` : undefined}
                value={query}
                onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                    setOpen(true);
                }}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                onKeyDown={(e) => {
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                        e.preventDefault();
                        setOpen(true);
                        const n = matches.length;
                        if (n > 0) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                    } else if (e.key === "Enter") {
                        e.preventDefault();
                        pick(matches[active]);
                    } else if (showList || query !== "") {
                        keepEscape(e, () => {
                            setOpen(false);
                            setQuery("");
                        });
                    }
                }}
            />
            {showList ? (
                <ul className="search-list" role="listbox" id={listId} aria-label={`${name}: matches`}>
                    {matches.length === 0 ? (
                        <li className="none" role="presentation">
                            No match
                        </li>
                    ) : (
                        matches.map((id, i) => (
                            <li
                                key={id}
                                id={`${listId}-${i}`}
                                role="option"
                                aria-selected={i === active}
                                className={i === active ? "act" : undefined}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => pick(id)}
                            >
                                <span className="key">{label(analysis.model, id)}</span>{" "}
                                <span className="ti">{analysis.model.items.get(id)?.title}</span>{" "}
                                <span className={`chip ${stateClass(analysis.states.get(id))}`}>
                                    {stateLabel(analysis.model, analysis.states, id)}
                                </span>
                            </li>
                        ))
                    )}
                </ul>
            ) : null}
        </div>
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
            <p className="edit-row">
                <button type="button" className="small" onClick={() => setPicking(!picking)} aria-expanded={picking}>
                    Change parent
                </button>
                {parent !== null ? (
                    <button
                        type="button"
                        className="small"
                        onClick={() => edit({ kind: "setParent", item: id, parent: null })}
                    >
                        Move to the top level
                    </button>
                ) : null}
            </p>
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

/** The item's blockers, each with a ×, and a picker to add one. */
export function BlockersEditor({ analysis, id }: { analysis: Analysis; id: string }) {
    const edit = useGraph((s) => s.edit);
    const blockedBy = analysis.model.items.get(id)?.blockedBy ?? [];
    return (
        <section className="psec">
            <h3>
                Blocked by<span className="n"> ({blockedBy.length})</span>
            </h3>
            {blockedBy.length === 0 ? (
                <p className="none">None</p>
            ) : (
                <ul className="chips">
                    {blockedBy.map((b) => (
                        <li key={b} className="removable">
                            <ItemChip id={b} withTitle />
                            <button
                                type="button"
                                className="icon x"
                                aria-label={`Remove the link: ${label(analysis.model, b)} no longer blocks ${label(analysis.model, id)}`}
                                title="Remove this link"
                                onClick={() => edit({ kind: "removeBlocker", item: id, blocker: b })}
                            >
                                ×
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            <Picker
                analysis={analysis}
                label="Add a blocker"
                placeholder="Add a blocker: #n or title"
                allow={(c) => c !== id && !blockedBy.includes(c)}
                onPick={(b) => edit({ kind: "addBlocker", item: id, blocker: b })}
            />
        </section>
    );
}
