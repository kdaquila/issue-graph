// The side panel: two views under one title bar (#103), switched by its two headings, MUI `Tabs`:
// **Details**, the selected item's or arrow's details (#54: no overview), and **Changes (n)**, the
// pending edits (`Changes.tsx`; a dialog from #52 until #103), ⚠ in the error colour while errors
// block export. Selecting a card or an arrow switches it to Details (the store's `select`,
// `selectArrow` and `jump`); an item revealed from the Changes list keeps it on Changes. Always
// docked at the graph's right since #73 (#55 added docking beside a floating panel; the owner
// dropped floating): a resizable, collapsible side panel (`Dock.tsx` lays it out), which stays with
// nothing selected and then says how to fill it, and collapses to a strip holding both views' words,
// each a button opening the panel on its view. Under 900px it's drawn below the graph (style.css),
// folding to its title bar. MUI's Paper and buttons (#394); the dock's glyphs are the address row's `Glyph`.
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import Paper from "@mui/material/Paper";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import Typography from "@mui/material/Typography";
import type { ReactNode } from "react";
import type { ExternalLink } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import { label, waitingOn } from "../core/model.ts";
import { Changes } from "./Changes.tsx";
import { ItemChip } from "./chips.tsx";
import type { PanelView } from "./dock-slice.ts";
import {
    BlockersEditor,
    BlocksEditor,
    BodyEditor,
    ChildrenEditor,
    FieldEditor,
    ParentEditor,
    Part,
    StatusEditor,
    TitleEditor,
    TypeEditor,
} from "./Editors.tsx";
import { names } from "./describe.ts";
import { fieldFacet } from "./filters.ts";
import { Glyph } from "./glyph.tsx";
import { useGraph, type SelectedArrow } from "./store.ts";

/** The dock's glyphs (#55): the chevrons that collapse and expand it. */
const COLLAPSE = "M6.5 3.5 11 8l-4.5 4.5";
const EXPAND = "M9.5 3.5 5 8l4.5 4.5";
/** The empty dock's picture: a card, and a pointer clicking it. */
const PICK = "M1.5 2.5h10v6.5h-10z M8.5 7.5l1.6 6 1.2-2.3 2.4 2.4 1-1-2.4-2.4 2.3-1.2z";

/** Each view's tab, by id, for the body's `aria-labelledby`. */
const TAB_ID: Record<PanelView, string> = { details: "panel-tab-details", changes: "panel-tab-changes" };

/**
 * What's selected, as the panel shows it (null with nothing selected): its Details heading
 * ("Details" for an item, #82, whose title is its first part; "#a blocks #b" for an arrow), what
 * sits beside it (an item's link at the source), its body, and `name`, what's selected in words, for
 * the collapsed strip's accessible name.
 */
function useSelection(): {
    heading: string;
    beside: ReactNode;
    name: string;
    body: ReactNode;
    clear: () => void;
} | null {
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
            beside: null,
            name: arrowHeading(analysis, arrow),
            body: <ArrowDetails analysis={analysis} arrow={arrow} />,
            clear: () => selectArrow(null),
        };
    // Nothing selected, or a selection the input no longer holds (gone after a Refresh).
    if (item === undefined) return null;
    const key = label(analysis.model, item.id);
    return {
        heading: "Details",
        // The link beside the heading (#82; #57 had it as the details' first line).
        beside:
            item.url === undefined ? null : (
                <Link className="source-link" href={item.url} target="_blank" rel="noreferrer" noWrap>
                    Open {key} at the source ↗
                </Link>
            ),
        name: `${key} ${item.title}`,
        body: <ItemDetails analysis={analysis} id={item.id} />,
        clear: () => select(null),
    };
}

/** The pending edits' count and the errors blocking their export, for Changes (n) and its ⚠. */
function useChangeCount(): { count: number; errors: number; words: string } {
    const count = useGraph((s) => s.edits.length);
    const errors = useGraph((s) => s.verdict.errors.length);
    return {
        count,
        errors,
        words: errors > 0 ? `${errors} error${errors === 1 ? "" : "s"} block export` : "",
    };
}

/** "Changes (n)", and ⚠ in the error colour while errors block export (as the old button was). */
function ChangesWord({ count, errors }: { count: number; errors: number }) {
    return (
        <>
            Changes ({count}){errors > 0 ? <span className="changes-warn"> ⚠</span> : null}
        </>
    );
}

/**
 * The title bar's two headings (#103), a switch between the views: Details (an arrow's "#a blocks
 * #b" while one is selected) and Changes (n).
 */
function ViewTabs({ heading }: { heading: string }) {
    const view = useGraph((s) => s.panelView);
    const showPanel = useGraph((s) => s.showPanel);
    const { count, errors, words } = useChangeCount();
    return (
        <Tabs
            value={view}
            onChange={(_, v: PanelView) => showPanel(v)}
            className="panel-tabs"
            aria-label="The side panel's views"
            textColor="inherit"
        >
            <Tab
                value="details"
                id={TAB_ID.details}
                aria-controls="panel-body"
                className="panel-tab"
                title={heading}
                label={<span className="panel-tab-text">{heading}</span>}
            />
            <Tab
                value="changes"
                id={TAB_ID.changes}
                aria-controls="panel-body"
                className="panel-tab"
                title={words === "" ? undefined : words}
                label={
                    <span className="panel-tab-text">
                        <ChangesWord count={count} errors={errors} />
                    </span>
                }
            />
        </Tabs>
    );
}

/** The panel's body for its view: the details (or the placeholder), or the Changes list. */
function ViewBody({ shown }: { shown: ReturnType<typeof useSelection> }) {
    const view = useGraph((s) => s.panelView);
    if (view === "changes")
        return (
            <div className="panel-body" id="panel-body" role="tabpanel" aria-labelledby={TAB_ID.changes}>
                <Changes />
            </div>
        );
    if (shown === null)
        return (
            <div className="dock-empty" id="panel-body" role="tabpanel" aria-labelledby={TAB_ID.details}>
                <Glyph d={PICK} size={48} />
                <Typography color="text.secondary">Select a card or an arrow to see its details</Typography>
            </div>
        );
    return (
        <div className="panel-body" id="panel-body" role="tabpanel" aria-labelledby={TAB_ID.details}>
            {shown.body}
        </div>
    );
}

/** What sits after the headings on Details: the item's link at the source and × to clear the selection. */
function Beside({ shown }: { shown: ReturnType<typeof useSelection> }) {
    const view = useGraph((s) => s.panelView);
    if (view !== "details" || shown === null) return <span className="panel-hd-fill" />;
    return (
        <>
            {shown.beside ?? <span className="panel-hd-fill" />}
            <IconButton size="small" aria-label="Clear the selection" onClick={shown.clear}>
                ×
            </IconButton>
        </>
    );
}

/**
 * The panel under 900px, below the graph (#103: always, now that it holds Changes too), folding to
 * its title bar (▾, the store's `panelOpen`).
 */
export function Panel() {
    const ready = useGraph((s) => s.analysis !== null);
    const open = useGraph((s) => s.panelOpen);
    const setOpen = useGraph((s) => s.setPanelOpen);
    const shown = useSelection();
    if (!ready) return null;
    return (
        <Paper
            component="aside"
            elevation={6}
            className="panel"
            data-open={open ? "" : undefined}
            aria-label="Side panel"
        >
            <header className="panel-hd">
                <ViewTabs heading={shown?.heading ?? "Details"} />
                <Beside shown={shown} />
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
            {open ? <ViewBody shown={shown} /> : null}
        </Paper>
    );
}

/**
 * The docked panel (#55), filling the side panel `Dock.tsx` sizes: the title bar's two views
 * (#103), then the details (with nothing selected a picture and a line saying how to fill it) or
 * the Changes list. Collapsed (#73), a strip of two buttons, one per view (#103): the ‹ and the word
 * "Details" turned to read bottom to top, a dot under it while something is selected, then
 * "Changes (n)" the same way; a click on either expands the panel on that view.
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
    const shown = useSelection();
    const showPanel = useGraph((s) => s.showPanel);
    const { count, errors, words } = useChangeCount();
    if (collapsed) {
        const expand = shown === null ? "Expand the details panel" : `Expand the details panel: ${shown.name}`;
        const changes = `Expand the panel on Changes (${count})${words === "" ? "" : `: ${words}`}`;
        const open = (view: PanelView) => () => {
            showPanel(view);
            onExpand();
        };
        return (
            <aside className="dock-panel dock-strip" aria-label="Side panel (collapsed)">
                <ButtonBase
                    className="dock-strip-btn"
                    aria-expanded={false}
                    aria-label={expand}
                    title={expand}
                    onClick={open("details")}
                >
                    <Glyph d={EXPAND} />
                    <span className="dock-strip-word">Details</span>
                    {shown === null ? null : <span className="dock-strip-dot" />}
                </ButtonBase>
                <ButtonBase
                    className="dock-strip-btn dock-strip-changes"
                    aria-expanded={false}
                    aria-label={changes}
                    title={changes}
                    onClick={open("changes")}
                >
                    <span className="dock-strip-word">
                        <ChangesWord count={count} errors={errors} />
                    </span>
                </ButtonBase>
            </aside>
        );
    }
    return (
        <aside className="dock-panel" aria-label="Side panel">
            <header className="panel-hd">
                <ViewTabs heading={shown?.heading ?? "Details"} />
                <Beside shown={shown} />
                <IconButton
                    size="small"
                    aria-expanded={true}
                    aria-label="Collapse the side panel"
                    title="Collapse the side panel"
                    onClick={onCollapse}
                >
                    <Glyph d={COLLAPSE} />
                </IconButton>
            </header>
            <ViewBody shown={shown} />
        </aside>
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

/**
 * The selected item, every part a heading with its value or controls under it (#82), in order: its
 * title, status, type, parent, each of the input's fields, labels, assignees, blocked by, blocks, the
 * waits it inherits, children, "Outside this graph" (its `external` links as text, #24) and its body.
 * Its link at the source sits in the panel's title bar.
 */
export function ItemDetails({ analysis, id }: { analysis: Analysis; id: string }) {
    const input = useGraph((s) => s.input);
    // The fields Manage fields turned off (#92): left out here as in the Filters menu.
    const hidden = useGraph((s) => s.hiddenFields);
    const { model } = analysis;
    const item = model.items.get(id);
    if (item === undefined || input === null) return null;
    const inherited = waitingOn(model, id).filter((w) => w.who !== id);
    const shown = (field: string, values: string[]) => (hidden.has(field) ? [] : values);
    const milestone = shown("milestone", names(input.meta.milestones, one(item.milestone)));
    const labels = shown("labels", names(input.meta.labels, item.labels));
    const people = shown("assignees", names(input.meta.people, item.assignees));
    const author = shown("author", names(input.meta.people, one(item.author)));
    const external = item.external ?? [];
    const outsideParent = external.find((x) => x.rel === "parent");
    return (
        <div className="details">
            <TitleEditor key={`title:${id}`} id={id} title={item.title} />
            <StatusEditor analysis={analysis} id={id} />
            <TypeEditor analysis={analysis} id={id} />
            <ParentEditor
                key={`parent:${id}`}
                analysis={analysis}
                id={id}
                outside={
                    outsideParent === undefined ? undefined : (
                        <>
                            <External link={outsideParent} />, outside this graph
                        </>
                    )
                }
            />
            {(input.meta.fields ?? [])
                .filter((f) => !hidden.has(fieldFacet(f.id)))
                .map((f) => (
                    <FieldEditor key={`field:${id}:${f.id}`} id={id} field={f} value={item.fields?.[f.id]} />
                ))}
            {milestone.length > 0 ? (
                <Part title="Milestone">
                    <Typography className="value">{milestone.join(", ")}</Typography>
                </Part>
            ) : null}
            {labels.length > 0 ? (
                <Part title="Labels">
                    <Typography className="value">{labels.join(", ")}</Typography>
                </Part>
            ) : null}
            {people.length > 0 ? (
                <Part title="Assignees">
                    <Typography className="value">{people.join(", ")}</Typography>
                </Part>
            ) : null}
            {author.length > 0 ? (
                <Part title="Author">
                    <Typography className="value">{author.join(", ")}</Typography>
                </Part>
            ) : null}
            <BlockersEditor key={`blockers:${id}`} analysis={analysis} id={id} />
            <BlocksEditor key={`blocks:${id}`} analysis={analysis} id={id} />
            {inherited.length > 0 ? (
                <Part title="Waits through its parents" count={inherited.length}>
                    <ul className="lines">
                        {inherited.map((w) => (
                            <li key={`${w.who}<${w.blocker}`}>
                                <ItemChip id={w.blocker} /> blocks <ItemChip id={w.who} />
                            </li>
                        ))}
                    </ul>
                </Part>
            ) : null}
            <ChildrenEditor key={`children:${id}`} analysis={analysis} id={id} />
            {external.length > 0 ? (
                <Part title="Outside this graph" count={external.length}>
                    <ul className="lines external">
                        {external.map((x) => (
                            <li key={`${x.rel}:${x.key}`}>
                                {RELATION[x.rel]} <External link={x} />
                            </li>
                        ))}
                    </ul>
                </Part>
            ) : null}
            <BodyEditor key={`body:${id}`} id={id} body={item.body ?? ""} />
        </div>
    );
}

/** An item's one value (its milestone, its author) as a list, empty for none. */
function one(v: string | null | undefined): string[] {
    return v === undefined || v === null ? [] : [v];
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
