// The bar over the graph: search and jump, Expand all, Collapse all, Reset View, Done, Highlight, and
// a slot for the filters (#360) and the edit controls (#361), passed in as children.
import { useId, useState, type ReactNode } from "react";
import { label } from "../core/model.ts";
import { stateLabel } from "../core/states.ts";
import { stateClass } from "./chips.tsx";
import { search } from "./describe.ts";
import { useGraph } from "./store.ts";
import { HIGHLIGHTS, type Highlight } from "./trace.ts";

export function Toolbar({ children }: { children?: ReactNode }) {
    const expandAll = useGraph((s) => s.expandAll);
    const collapseAll = useGraph((s) => s.collapseAll);
    const resetView = useGraph((s) => s.resetView);
    const showDone = useGraph((s) => s.showDone);
    const setShowDone = useGraph((s) => s.setShowDone);
    const highlight = useGraph((s) => s.highlight);
    const setHighlight = useGraph((s) => s.setHighlight);
    const paused = useGraph((s) => s.selected !== null && s.highlight !== "none");
    return (
        <div className="toolbar" role="toolbar" aria-label="The view">
            <Search />
            <button type="button" onClick={expandAll}>
                Expand all
            </button>
            <button type="button" onClick={collapseAll}>
                Collapse all
            </button>
            <button
                type="button"
                onClick={resetView}
                title="Close every box, hide done items, clear the selection and highlight"
            >
                Reset View
            </button>
            <label className="check">
                <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Done
            </label>
            <label
                className={`hl${paused ? " paused" : ""}`}
                title={paused ? "Paused while an item is selected: Escape brings it back" : undefined}
            >
                Highlight{" "}
                <select value={highlight} onChange={(e) => setHighlight(e.target.value as Highlight)}>
                    {HIGHLIGHTS.map((h) => (
                        <option key={h.id} value={h.id}>
                            {h.name}
                        </option>
                    ))}
                </select>
                {paused ? <span className="muted"> paused</span> : null}
            </label>
            {children === undefined ? null : <div className="toolbar-slot">{children}</div>}
        </div>
    );
}

/** Search by key or title; picking a match jumps to it (opening its ancestors). An ARIA combobox. */
function Search() {
    const analysis = useGraph((s) => s.analysis);
    const jump = useGraph((s) => s.jump);
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const listId = useId();
    if (analysis === null) return null;
    const matches = search(analysis, query);
    const showList = open && query.trim() !== "";
    const pick = (id: string | undefined) => {
        if (id === undefined) return;
        jump(id);
        setOpen(false);
    };
    return (
        <div className="search">
            <input
                type="search"
                role="combobox"
                aria-label="Search by key or title"
                placeholder="Search #n or title"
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
                    } else if (e.key === "Escape" && showList) {
                        // Closes the list only, never the graph's selection too.
                        e.stopPropagation();
                        e.nativeEvent.stopImmediatePropagation();
                        setOpen(false);
                    }
                }}
            />
            {showList ? (
                <ul className="search-list" role="listbox" id={listId} aria-label="Matches">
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
