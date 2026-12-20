// The panel: the selected item's details, or, with nothing selected, the overview (the items
// counted by status, the longest chain, cycles, checks). It floats at the right on a
// wide window and docks below the graph under 900px (style.css). Later steps add their own sections
// to ItemDetails (editing, #361) and to the overview. MUI's Paper, Tabs and buttons (#394).
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import Paper from "@mui/material/Paper";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import Typography from "@mui/material/Typography";
import type { ReactNode } from "react";
import type { ExternalLink } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import { ancestors, label, waitingOn } from "../core/model.ts";
import { Changes } from "./Changes.tsx";
import { categoryClass, ItemChip, StatusChip } from "./chips.tsx";
import { BlockersEditor, BodyEditor, ParentEditor, TitleEditor } from "./Editors.tsx";
import { fieldValues, names } from "./describe.ts";
import { useGraph, type SelectedArrow } from "./store.ts";

export function Panel() {
    const analysis = useGraph((s) => s.analysis);
    const selected = useGraph((s) => s.selected);
    const open = useGraph((s) => s.panelOpen);
    const setOpen = useGraph((s) => s.setPanelOpen);
    const select = useGraph((s) => s.select);
    const tab = useGraph((s) => s.panelTab);
    const setTab = useGraph((s) => s.setPanelTab);
    const count = useGraph((s) => s.edits.length);
    const arrow = useGraph((s) => s.arrow);
    const selectArrow = useGraph((s) => s.selectArrow);
    if (analysis === null) return null;
    const item = selected === null ? undefined : analysis.model.items.get(selected);
    const heading =
        tab === "changes"
            ? "Changes"
            : arrow !== null
              ? arrowHeading(analysis, arrow)
              : item === undefined
                ? "Overview"
                : `${label(analysis.model, item.id)} ${item.title}`;
    return (
        <Paper
            component="aside"
            elevation={6}
            className="panel"
            data-open={open ? "" : undefined}
            aria-labelledby="panel-title"
        >
            <header className="panel-hd">
                <Typography variant="subtitle1" component="h2" id="panel-title" title={heading} noWrap>
                    {heading}
                </Typography>
                {(item !== undefined || arrow !== null) && tab === "item" ? (
                    <IconButton
                        size="small"
                        aria-label="Clear the selection"
                        onClick={() => (arrow !== null ? selectArrow(null) : select(null))}
                    >
                        ×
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
                    <Tabs
                        value={tab}
                        onChange={(_, v: "item" | "changes") => setTab(v)}
                        aria-label="The panel"
                        className="ptabs"
                    >
                        <Tab
                            value="item"
                            label={
                                arrow !== null
                                    ? arrow.links.length === 1
                                        ? "Link"
                                        : "Links"
                                    : item === undefined
                                      ? "Overview"
                                      : label(analysis.model, item.id)
                            }
                        />
                        <Tab value="changes" label={`Changes (${count})`} />
                    </Tabs>
                    {tab === "changes" ? (
                        <Changes />
                    ) : arrow !== null ? (
                        <ArrowDetails analysis={analysis} arrow={arrow} />
                    ) : item === undefined ? (
                        <Overview analysis={analysis} />
                    ) : (
                        <ItemDetails analysis={analysis} id={item.id} />
                    )}
                </div>
            ) : null}
        </Paper>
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
 * end is drawn on a closed box, which box; and, for one link between its own two cards, Remove and
 * how to move an end.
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
                    <Typography className="muted">
                        Drag either end of the arrow to another card to move it; Delete removes it.
                    </Typography>
                </>
            ) : arrow.removed ? null : (
                <Typography className="muted">
                    {arrow.links.length > 1
                        ? "To change one, select the item it blocks and use its Blocked by."
                        : `To change it, select ${label(model, arrow.links[0]?.item ?? "")} and use its Blocked by.`}
                </Typography>
            )}
        </div>
    );
}

/** The selected item: its status, type, fields, where it sits, its links, its waits and its children. */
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
            {item.url === undefined ? null : (
                <Typography className="source-link">
                    <Link href={item.url} target="_blank" rel="noreferrer">
                        Open {label(model, id)} at the source ↗
                    </Link>
                </Typography>
            )}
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

/**
 * With nothing selected: the items counted by status (each status as the plain label it is, in its
 * defined order, #8), then each analysis, its items as chips that jump.
 */
function Overview({ analysis }: { analysis: Analysis }) {
    const counts = new Map<string, number>();
    for (const item of analysis.model.items.values()) counts.set(item.status, (counts.get(item.status) ?? 0) + 1);
    return (
        <div className="overview">
            <p className="state-counts">
                {analysis.model.input.meta.statuses
                    .filter((s) => counts.has(s.id))
                    .map((s) => (
                        <span key={s.id} className={`chip ${categoryClass(s.category)}`}>
                            {s.name} {counts.get(s.id)}
                        </span>
                    ))}
            </p>
            <Section title="Longest chain" count={analysis.critical.length}>
                <Chips ids={analysis.critical.path} />
            </Section>
            <Section title="Cycles" count={analysis.cycles.length}>
                {analysis.cycles.length === 0 ? (
                    <Typography className="none">None</Typography>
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
                    <Typography className="none">None</Typography>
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
