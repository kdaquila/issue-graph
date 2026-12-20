// The panel: the selected item's or arrow's details (#54: no overview, #52: no tabs; the pending edits
// are the Changes dialog's, opened from the bar). Two ways to show it (#55): floating at the graph's
// top right (the default), there only while something is selected, or docked at the graph's right in a
// resizable, collapsible side panel (`Dock.tsx` lays it out), which stays with nothing selected and then
// says how to fill it. Under 900px it floats, drawn below the graph (style.css). MUI's Paper and
// buttons (#394); the dock's glyphs are the address row's `Glyph`.
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import type { ReactNode } from "react";
import type { ExternalLink } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import { ancestors, label, waitingOn } from "../core/model.ts";
import { ItemChip, StatusChip } from "./chips.tsx";
import { BlockersEditor, BodyEditor, ParentEditor, TitleEditor } from "./Editors.tsx";
import { fieldValues, names } from "./describe.ts";
import { Glyph } from "./glyph.tsx";
import { useGraph, type SelectedArrow } from "./store.ts";

/** The dock's glyphs (#55): a window with its right column (dock), a window with one over it (float), and the chevrons. */
const DOCK = "M2.5 3.5h11v9h-11z M9.5 3.5v9";
const FLOAT = "M2.5 5.5h8v7h-8z M5.5 5.5V3.5h8v6h-3";
const COLLAPSE = "M6.5 3.5 11 8l-4.5 4.5";
const EXPAND = "M9.5 3.5 5 8l4.5 4.5";
/** The empty dock's picture: a card, and a pointer clicking it. */
const PICK = "M1.5 2.5h10v6.5h-10z M8.5 7.5l1.6 6 1.2-2.3 2.4 2.4 1-1-2.4-2.4 2.3-1.2z";

/** What's selected, as the panel shows it: the details' heading, and its body (null with nothing selected). */
function useSelection(): { heading: string; body: ReactNode; clear: () => void } | null {
    const analysis = useGraph((s) => s.analysis);
    const selected = useGraph((s) => s.selected);
    const select = useGraph((s) => s.select);
    const arrow = useGraph((s) => s.arrow);
    const selectArrow = useGraph((s) => s.selectArrow);
    if (analysis === null) return null;
    const item = selected === null ? undefined : analysis.model.items.get(selected);
    if (arrow !== null)
        return {
            heading: arrowHeading(analysis, arrow),
            body: <ArrowDetails analysis={analysis} arrow={arrow} />,
            clear: () => selectArrow(null),
        };
    // Nothing selected, or a selection the input no longer holds (gone after a Refresh).
    if (item === undefined) return null;
    return {
        heading: `${label(analysis.model, item.id)} ${item.title}`,
        body: <ItemDetails analysis={analysis} id={item.id} />,
        clear: () => select(null),
    };
}

/**
 * The floating panel: only with a selection; the graph has the room otherwise. Its dock button only
 * where docking shows (`canDock`): under 900px the panel sits below the graph either way.
 */
export function Panel({ canDock = true }: { canDock?: boolean }) {
    const open = useGraph((s) => s.panelOpen);
    const setOpen = useGraph((s) => s.setPanelOpen);
    const setDocked = useGraph((s) => s.setDocked);
    const shown = useSelection();
    if (shown === null) return null;
    return (
        <Paper
            component="aside"
            elevation={6}
            className="panel"
            data-open={open ? "" : undefined}
            aria-labelledby="panel-title"
        >
            <header className="panel-hd">
                <Typography variant="subtitle1" component="h2" id="panel-title" title={shown.heading} noWrap>
                    {shown.heading}
                </Typography>
                <IconButton size="small" aria-label="Clear the selection" onClick={shown.clear}>
                    ×
                </IconButton>
                {canDock ? (
                    <IconButton
                        size="small"
                        aria-label="Dock the panel on the right"
                        title="Dock the panel on the right"
                        onClick={() => setDocked(true)}
                    >
                        <Glyph d={DOCK} />
                    </IconButton>
                ) : null}
                <IconButton
                    size="small"
                    aria-expanded={open}
                    aria-controls="panel-body"
                    aria-label={open ? "Collapse the panel" : "Open the panel"}
                    onClick={() => setOpen(!open)}
                >
                    {open ? "▾" : "▴"}
                </IconButton>
            </header>
            {open ? (
                <div className="panel-body" id="panel-body">
                    {shown.body}
                </div>
            ) : null}
        </Paper>
    );
}

/**
 * The docked panel (#55), filling the side panel `Dock.tsx` sizes: the details, or with nothing
 * selected a picture and a line saying how to fill it. Collapsed, a strip with the button that expands it.
 */
export function DockedPanel({
    collapsed,
    onCollapse,
    onExpand,
}: {
    collapsed: boolean;
    onCollapse: () => void;
    onExpand: () => void;
}) {
    const setDocked = useGraph((s) => s.setDocked);
    const shown = useSelection();
    if (collapsed)
        return (
            <aside className="dock-panel dock-strip" aria-label="Details (collapsed)">
                <IconButton
                    size="small"
                    aria-expanded={false}
                    aria-label="Expand the details panel"
                    title="Expand the details panel"
                    onClick={onExpand}
                >
                    <Glyph d={EXPAND} />
                </IconButton>
            </aside>
        );
    const heading = shown?.heading ?? "Details";
    return (
        <aside className="dock-panel" aria-labelledby="panel-title">
            <header className="panel-hd">
                <Typography variant="subtitle1" component="h2" id="panel-title" title={heading} noWrap>
                    {heading}
                </Typography>
                {shown === null ? null : (
                    <IconButton size="small" aria-label="Clear the selection" onClick={shown.clear}>
                        ×
                    </IconButton>
                )}
                <IconButton
                    size="small"
                    aria-label="Float the panel over the graph"
                    title="Float the panel over the graph"
                    onClick={() => setDocked(false)}
                >
                    <Glyph d={FLOAT} />
                </IconButton>
                <IconButton
                    size="small"
                    aria-expanded={true}
                    aria-label="Collapse the details panel"
                    title="Collapse the details panel"
                    onClick={onCollapse}
                >
                    <Glyph d={COLLAPSE} />
                </IconButton>
            </header>
            {shown === null ? (
                <div className="dock-empty">
                    <Glyph d={PICK} size={48} />
                    <Typography color="text.secondary">Select a card or an arrow to see its details</Typography>
                </div>
            ) : (
                <div className="panel-body" id="panel-body">
                    {shown.body}
                </div>
            )}
        </aside>
    );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
    return (
        <section className="psec">
            <Typography variant="subtitle2" component="h3" className="psec-h">
                {title}
                {count === undefined ? null : <span className="n"> ({count})</span>}
            </Typography>
            {children}
        </section>
    );
}

function Chips({ ids, empty = "None" }: { ids: readonly string[]; empty?: string }) {
    if (ids.length === 0) return <Typography className="none">{empty}</Typography>;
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

/** The panel's title for a selected arrow: "#a blocks #b", or how many links a merged one holds. */
function arrowHeading(analysis: Analysis, arrow: SelectedArrow): string {
    const only = arrow.links.length === 1 ? arrow.links[0] : undefined;
    if (only === undefined) return `${arrow.links.length} links`;
    return `${label(analysis.model, only.blocker)} blocks ${label(analysis.model, only.item)}`;
}

/**
 * A selected arrow (#31): each link it stands for as "#a blocks #b", each end a chip that brings the
 * card it's drawn on into view without selecting it, so the other end is a click away too; where an
 * end is drawn on a closed box, which box; for one link, wherever it's drawn, Remove and how to move
 * an end (#31, #40); for a merged arrow, an × on each link (#40).
 */
function ArrowDetails({ analysis, arrow }: { analysis: Analysis; arrow: SelectedArrow }) {
    const reveal = useGraph((s) => s.reveal);
    const unlink = useGraph((s) => s.unlink);
    const { model } = analysis;
    const end = (id: string, drawn: string) => (
        <ItemChip id={id} onClick={() => reveal(drawn)} title={`Show ${label(model, drawn)} on the graph`} />
    );
    // Each end drawn on a closed box standing in for it, with that box.
    const inside = new Map<string, string>();
    for (const l of arrow.links) {
        if (l.blocker !== arrow.source) inside.set(l.blocker, arrow.source);
        if (l.item !== arrow.target) inside.set(l.item, arrow.target);
    }
    const only = arrow.editable ? arrow.links[0] : undefined;
    const merged = arrow.links.length > 1 && !arrow.removed;
    const name = (l: { blocker: string; item: string }) => `${label(model, l.blocker)} blocks ${label(model, l.item)}`;
    return (
        <div className="details arrow-details">
            {arrow.links.length > 1 ? (
                <Typography className="muted">
                    One arrow for {arrow.links.length} links between {label(model, arrow.source)} and{" "}
                    {label(model, arrow.target)}.
                </Typography>
            ) : null}
            <ul className="lines">
                {arrow.links.map((l) => (
                    <li key={`${l.blocker}>${l.item}`}>
                        {end(l.blocker, arrow.source)} blocks {end(l.item, arrow.target)}
                        {merged ? (
                            <IconButton
                                size="small"
                                className="link-x"
                                aria-label={`Remove the link: ${name(l)}`}
                                title="Remove this link"
                                onClick={() => unlink(l.blocker, l.item)}
                            >
                                ×
                            </IconButton>
                        ) : null}
                    </li>
                ))}
            </ul>
            {inside.size > 0 ? (
                <ul className="lines muted">
                    {[...inside].map(([item, box]) => (
                        <li key={item}>
                            {label(model, item)} is inside {label(model, box)}, drawn closed.
                        </li>
                    ))}
                </ul>
            ) : null}
            {arrow.removed ? <Typography className="muted">Removed by a pending edit.</Typography> : null}
            {only !== undefined ? (
                <>
                    <p className="arrow-actions">
                        <Button onClick={() => unlink(only.blocker, only.item)}>Remove link</Button>
                    </p>
                    <Typography className="muted">{moveHint(arrow.grips)}</Typography>
                </>
            ) : merged ? (
                <Typography className="muted">
                    Remove one with its ×. Delete removes nothing here: this arrow stands for several links.
                </Typography>
            ) : null}
        </div>
    );
}

/** How a selected arrow's ends move, by which of them have a grip (#40). */
function moveHint(grips: SelectedArrow["grips"]): string {
    switch (grips) {
        case true:
            return "Drag either end of the arrow to another card to move it; Delete removes it.";
        case "source":
            return "Drag its start to another card to move it (its end is on an open box); Delete removes it.";
        case "target":
            return "Drag its end to another card to move it (its start is on an open box); Delete removes it.";
        default:
            return "Delete removes it. Its ends are on open boxes, so they move through Blocked by.";
    }
}

/** The selected item: its link at the source, its status, type, fields, where it sits, its links, its waits and its children. */
export function ItemDetails({ analysis, id }: { analysis: Analysis; id: string }) {
    const input = useGraph((s) => s.input);
    const { model } = analysis;
    const item = model.items.get(id);
    if (item === undefined || input === null) return null;
    const type = input.meta.types?.find((t) => t.id === item.type);
    const under = ancestors(model, id).toReversed();
    const inherited = waitingOn(model, id).filter((w) => w.who !== id);
    const labels = names(input.meta.labels, item.labels);
    const people = names(input.meta.people, item.assignees);
    const external = item.external ?? [];
    const outsideParent = external.find((x) => x.rel === "parent");
    return (
        <div className="details">
            {/* The link first, under the header (#57), not after a body that can run for pages. */}
            {item.url === undefined ? null : (
                <Typography className="source-link">
                    <Link href={item.url} target="_blank" rel="noreferrer">
                        Open {label(model, id)} at the source ↗
                    </Link>
                </Typography>
            )}
            <TitleEditor key={`title:${id}`} id={id} title={item.title} />
            <p className="state-line">
                <StatusChip id={id} />
                {type === undefined ? null : <span className="tag">{type.name}</span>}
            </p>
            <ParentEditor key={`parent:${id}`} analysis={analysis} id={id}>
                <p className="under">
                    Under:{" "}
                    {under.length === 0 && outsideParent !== undefined ? (
                        <span className="muted">
                            <External link={outsideParent} />, outside this graph
                        </span>
                    ) : under.length === 0 ? (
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
            {external.length > 0 ? (
                <Section title="Outside this graph" count={external.length}>
                    <ul className="lines external">
                        {external.map((x) => (
                            <li key={`${x.rel}:${x.key}`}>
                                {RELATION[x.rel]} <External link={x} />
                            </li>
                        ))}
                    </ul>
                </Section>
            ) : null}
            <BodyEditor key={`body:${id}`} id={id} body={item.body ?? ""} />
        </div>
    );
}

/** How an item relates to a link outside the graph, as the line's start. */
const RELATION: Record<ExternalLink["rel"], string> = {
    parent: "Under",
    child: "Has the child",
    blockedBy: "Blocked by",
};

/**
 * A link to something the input doesn't hold (another repository's issue, #24): its key as text,
 * a link to the source when it has a URL; never a chip, since there's no card to jump to.
 */
function External({ link }: { link: ExternalLink }) {
    return link.url === undefined ? (
        <span className="ext-key">{link.key}</span>
    ) : (
        <Link className="ext-key" href={link.url} target="_blank" rel="noreferrer">
            {link.key} ↗
        </Link>
    );
}
