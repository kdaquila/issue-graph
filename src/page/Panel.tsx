// The panel: the selected item's details, or, with nothing selected, the overview (ready, in
// flight, the longest chain, what's holding work up, cycles, checks). It floats at the right on a
// wide window and docks below the graph under 900px (style.css). Later steps add their own sections
// to ItemDetails (editing, #361) and to the overview.
import type { ReactNode } from "react";
import type { Analysis } from "../core/analyse.ts";
import { ancestors, label } from "../core/model.ts";
import { STATES, STATE_NAMES, waitingOn, type State } from "../core/states.ts";
import { Changes } from "./Changes.tsx";
import { ItemChip, StateChip } from "./chips.tsx";
import { BlockersEditor, BodyEditor, ParentEditor, TitleEditor } from "./Editors.tsx";
import { fieldValues, names } from "./describe.ts";
import { useGraph } from "./store.ts";

export function Panel() {
    const analysis = useGraph((s) => s.analysis);
    const selected = useGraph((s) => s.selected);
    const open = useGraph((s) => s.panelOpen);
    const setOpen = useGraph((s) => s.setPanelOpen);
    const select = useGraph((s) => s.select);
    const tab = useGraph((s) => s.panelTab);
    const setTab = useGraph((s) => s.setPanelTab);
    const count = useGraph((s) => s.edits.length);
    if (analysis === null) return null;
    const item = selected === null ? undefined : analysis.model.items.get(selected);
    const heading =
        tab === "changes"
            ? "Changes"
            : item === undefined
              ? "Overview"
              : `${label(analysis.model, item.id)} ${item.title}`;
    return (
        <aside className="panel" data-open={open ? "" : undefined} aria-labelledby="panel-title">
            <header className="panel-hd">
                <h2 id="panel-title" title={heading}>
                    {heading}
                </h2>
                {item !== undefined && tab === "item" ? (
                    <button
                        type="button"
                        className="icon"
                        aria-label="Clear the selection"
                        onClick={() => select(null)}
                    >
                        ×
                    </button>
                ) : null}
                <button
                    type="button"
                    className="icon"
                    aria-expanded={open}
                    aria-controls="panel-body"
                    aria-label={open ? "Collapse the panel" : "Open the panel"}
                    onClick={() => setOpen(!open)}
                >
                    {open ? "▾" : "▴"}
                </button>
            </header>
            {open ? (
                <div className="panel-body" id="panel-body">
                    <p className="ptabs" role="tablist" aria-label="The panel">
                        <button type="button" role="tab" aria-selected={tab === "item"} onClick={() => setTab("item")}>
                            {item === undefined ? "Overview" : label(analysis.model, item.id)}
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={tab === "changes"}
                            onClick={() => setTab("changes")}
                        >
                            Changes ({count})
                        </button>
                    </p>
                    {tab === "changes" ? (
                        <Changes />
                    ) : item === undefined ? (
                        <Overview analysis={analysis} />
                    ) : (
                        <ItemDetails analysis={analysis} id={item.id} />
                    )}
                </div>
            ) : null}
        </aside>
    );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
    return (
        <section className="psec">
            <h3>
                {title}
                {count === undefined ? null : <span className="n"> ({count})</span>}
            </h3>
            {children}
        </section>
    );
}

function Chips({ ids, empty = "None" }: { ids: readonly string[]; empty?: string }) {
    if (ids.length === 0) return <p className="none">{empty}</p>;
    return (
        <ul className="chips">
            {ids.map((id) => (
                <li key={id}>
                    <ItemChip id={id} withTitle />
                </li>
            ))}
        </ul>
    );
}

/** The selected item: its state, fields, where it sits, its links, its waits and its children. */
export function ItemDetails({ analysis, id }: { analysis: Analysis; id: string }) {
    const input = useGraph((s) => s.input);
    const { model } = analysis;
    const item = model.items.get(id);
    if (item === undefined || input === null) return null;
    const status = model.status.get(id);
    const type = input.meta.types?.find((t) => t.id === item.type);
    const under = ancestors(model, id).toReversed();
    const inherited = waitingOn(model, id).filter((w) => w.who !== id);
    const labels = names(input.meta.labels, item.labels);
    const people = names(input.meta.people, item.assignees);
    return (
        <div className="details">
            <TitleEditor key={`title:${id}`} id={id} title={item.title} />
            <p className="state-line">
                <StateChip id={id} /> <span className="muted">{status?.name}</span>
                {type === undefined ? null : <span className="tag">{type.name}</span>}
            </p>
            <ParentEditor key={`parent:${id}`} analysis={analysis} id={id}>
                <p className="under">
                    Under:{" "}
                    {under.length === 0 ? (
                        <span className="muted">the top level</span>
                    ) : (
                        under.map((a, i) => (
                            <span key={a}>
                                {i > 0 ? " › " : ""}
                                <ItemChip id={a} />
                            </span>
                        ))
                    )}
                </p>
            </ParentEditor>
            <dl className="fields">
                {fieldValues(input, item).map((f) => (
                    <div key={f.name}>
                        <dt>{f.name}</dt>
                        <dd>{f.value}</dd>
                    </div>
                ))}
                {labels.length > 0 ? (
                    <div>
                        <dt>Labels</dt>
                        <dd>{labels.join(", ")}</dd>
                    </div>
                ) : null}
                {people.length > 0 ? (
                    <div>
                        <dt>Assignees</dt>
                        <dd>{people.join(", ")}</dd>
                    </div>
                ) : null}
            </dl>
            <BlockersEditor key={`blockers:${id}`} analysis={analysis} id={id} />
            <Section title="Blocks" count={model.blocks.get(id)?.length ?? 0}>
                <Chips ids={model.blocks.get(id) ?? []} />
            </Section>
            {inherited.length > 0 ? (
                <Section title="Waits through its parents" count={inherited.length}>
                    <ul className="lines">
                        {inherited.map((w) => (
                            <li key={`${w.who}<${w.blocker}`}>
                                <ItemChip id={w.blocker} /> blocks <ItemChip id={w.who} />
                            </li>
                        ))}
                    </ul>
                </Section>
            ) : null}
            {(model.children.get(id)?.length ?? 0) > 0 ? (
                <Section title="Children" count={model.children.get(id)?.length ?? 0}>
                    <Chips ids={model.children.get(id) ?? []} />
                </Section>
            ) : null}
            <BodyEditor key={`body:${id}`} id={id} body={item.body ?? ""} />
            {item.url === undefined ? null : (
                <p>
                    <a href={item.url} target="_blank" rel="noreferrer">
                        Open {label(model, id)} at the source ↗
                    </a>
                </p>
            )}
        </div>
    );
}

/** With nothing selected: the counts and each analysis, its items as chips that jump. */
function Overview({ analysis }: { analysis: Analysis }) {
    const counts = new Map<State, number>(STATES.map((s) => [s, 0]));
    for (const s of analysis.states.values()) counts.set(s, (counts.get(s) ?? 0) + 1);
    return (
        <div className="overview">
            <p className="state-counts">
                {STATES.map((s) => (
                    <span key={s} className={`chip s-${s}`}>
                        {STATE_NAMES[s]} {counts.get(s)}
                    </span>
                ))}
            </p>
            <Section title="Ready" count={analysis.ready.length}>
                <Chips ids={analysis.ready} />
            </Section>
            <Section title="In flight" count={analysis.inFlight.length}>
                <Chips ids={analysis.inFlight} />
            </Section>
            <Section title="Longest chain" count={analysis.critical.length}>
                <Chips ids={analysis.critical.path} />
            </Section>
            <Section title="Not ready, holding work up" count={analysis.stalled.length}>
                {analysis.stalled.length === 0 ? (
                    <p className="none">None</p>
                ) : (
                    <ul className="lines">
                        {analysis.stalled.map((s) => (
                            <li key={s.item}>
                                <ItemChip id={s.item} withTitle /> holds up {s.held.length}
                                {s.folded.length > 0 ? `, with ${s.folded.length} under it` : ""}
                            </li>
                        ))}
                    </ul>
                )}
            </Section>
            <Section title="Cycles" count={analysis.cycles.length}>
                {analysis.cycles.length === 0 ? (
                    <p className="none">None</p>
                ) : (
                    <ul className="lines">
                        {analysis.cycles.map((c) => (
                            <li key={c.join(",")}>
                                {c.map((id) => (
                                    <ItemChip key={id} id={id} />
                                ))}
                            </li>
                        ))}
                    </ul>
                )}
            </Section>
            <Section title="Checks" count={analysis.checks.length}>
                {analysis.checks.length === 0 ? (
                    <p className="none">None</p>
                ) : (
                    <ul className="lines">
                        {analysis.checks.map((c, i) => (
                            <li key={i} className={`check ${c.level}`}>
                                <span className="lvl">{c.level}</span> {c.message}{" "}
                                {c.items.map((id) => (
                                    <ItemChip key={id} id={id} />
                                ))}
                            </li>
                        ))}
                    </ul>
                )}
            </Section>
        </div>
    );
}
