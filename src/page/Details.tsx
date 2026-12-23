// What the side panel shows of a selection, read only (#141): an item's parts, each a heading with
// its value under it (`Part`, #82), the relations as lines that jump to the item; or an arrow's links.
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import type { ReactNode } from "react";
import Markdown from "react-markdown";
import type { ExternalLink, Field, FieldValue } from "../../schema/input.ts";
import type { Analysis } from "../core/analyse.ts";
import { label, waitingOn } from "../core/model.ts";
import { ItemChip, ItemLine, OptionName, useOptionSwatches } from "./chips.tsx";
import { names } from "./describe.ts";
import { fieldFacet } from "./filters.ts";
import { useGraph, type SelectedArrow } from "./store.ts";

/** One part of the item's details (#82): a small heading (with a count), then its value below. */
function Part({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
    return (
        <section className="psec" aria-label={title}>
            <Typography variant="subtitle2" component="h3" className="psec-h">
                {title}
                {count === undefined ? null : <span className="n"> ({count})</span>}
            </Typography>
            {children}
        </section>
    );
}

/** Markdown as React elements: raw HTML in it is dropped, never rendered. */
function Body({ text }: { text: string }) {
    return (
        <div className="md">
            <Markdown skipHtml>{text}</Markdown>
        </div>
    );
}

/**
 * The picked ones of a facet's options (Status, Type, a select field), in the options' order, each
 * after its colour's swatch where the facet has colours (#120); one the input doesn't list, by its id.
 */
function Options({
    facet,
    options,
    picked,
}: {
    facet: string;
    options: readonly { readonly id: string; readonly name: string }[];
    picked: readonly string[];
}) {
    const colours = useOptionSwatches(facet);
    if (picked.length === 0) return <Typography className="none">None</Typography>;
    const known = options.filter((o) => picked.includes(o.id));
    const unknown = picked.filter((id) => !options.some((o) => o.id === id)).map((id) => ({ id, name: id }));
    return (
        <Typography component="div" className="value opt-names">
            {[...known, ...unknown].map((o) => (
                <OptionName key={o.id} swatch={colours?.get(o.id)} name={o.name} />
            ))}
        </Typography>
    );
}

/** One field's value: its options, or its date, number or text as the input has it; "None" for none. */
function Value({ field, value }: { field: Field; value: FieldValue | undefined }) {
    if (field.kind === "single" || field.kind === "multi") {
        const picked = value === undefined ? [] : Array.isArray(value) ? value : [String(value)];
        return <Options facet={fieldFacet(field.id)} options={field.options ?? []} picked={picked} />;
    }
    const text = value === undefined ? "" : String(value);
    return text === "" ? (
        <Typography className="none">None</Typography>
    ) : (
        <Typography className="value">{text}</Typography>
    );
}

/** Items as lines (#120): each its key and title, a click jumping to it, then its status's small chip. */
function Lines({ analysis, ids }: { analysis: Analysis; ids: readonly string[] }) {
    return (
        <ul className="chips rel-list">
            {ids.map((id) => (
                <li key={id}>
                    <ItemLine analysis={analysis} id={id} />
                </li>
            ))}
        </ul>
    );
}

/** Blocked by, Blocks and Children alike (#82): the count and a line per item, or "None". */
function Relation({ analysis, title, ids }: { analysis: Analysis; title: string; ids: readonly string[] }) {
    return (
        <Part title={title} count={ids.length}>
            {ids.length === 0 ? (
                <Typography className="none">None</Typography>
            ) : (
                <Lines analysis={analysis} ids={ids} />
            )}
        </Part>
    );
}

/**
 * A selected arrow (#31): each link it stands for as "#a blocks #b", each end a chip that brings the
 * card it's drawn on into view without selecting it, so the other end is a click away too; where an
 * end is drawn on a closed box, which box.
 */
export function ArrowDetails({ analysis, arrow }: { analysis: Analysis; arrow: SelectedArrow }) {
    const reveal = useGraph((s) => s.reveal);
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
        </div>
    );
}

/**
 * The selected item, every part a heading with its value under it (#82), read only (#141), in order:
 * its title, status, type, parent, each of the input's fields, milestone, labels, assignees, author,
 * blocked by, blocks, the waits it inherits, children, "Outside this graph" (its `external` links as text, #24) and its body.
 * Its link at the source opens them, above the title (#120).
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
    const types = input.meta.types ?? [];
    const outsideParent = external.find((x) => x.rel === "parent");
    return (
        <div className="details">
            {/* The link at the source opens the details, above Title, scrolling with them (#120; in
                the title bar from #82, the details' first line in #57). */}
            {item.url === undefined ? null : (
                <Link className="source-link" href={item.url} target="_blank" rel="noreferrer" noWrap>
                    Open {label(model, id)} at the source ↗
                </Link>
            )}
            <Part title="Title">
                <Typography className="title-text">{item.title}</Typography>
            </Part>
            <Part title="Status">
                <Options facet="status" options={input.meta.statuses} picked={[item.status]} />
            </Part>
            {types.length === 0 && (item.type ?? null) === null ? null : (
                <Part title="Type">
                    <Options facet="type" options={types} picked={one(item.type)} />
                </Part>
            )}
            <Part title="Parent">
                {item.parent !== null && item.parent !== undefined ? (
                    <Lines analysis={analysis} ids={[item.parent]} />
                ) : outsideParent === undefined ? (
                    <Typography className="none">None (top level)</Typography>
                ) : (
                    <Typography className="none">
                        <External link={outsideParent} />, outside this graph
                    </Typography>
                )}
            </Part>
            {(input.meta.fields ?? [])
                .filter((f) => !hidden.has(fieldFacet(f.id)))
                .map((f) => (
                    <Part key={f.id} title={f.name}>
                        <Value field={f} value={item.fields?.[f.id]} />
                    </Part>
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
            <Relation analysis={analysis} title="Blocked by" ids={item.blockedBy} />
            <Relation analysis={analysis} title="Blocks" ids={model.blocks.get(id) ?? []} />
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
            <Relation analysis={analysis} title="Children" ids={model.children.get(id) ?? []} />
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
            <Part title="Body">
                {(item.body ?? "").trim() === "" ? (
                    <Typography className="none">Empty</Typography>
                ) : (
                    <Body text={item.body ?? ""} />
                )}
            </Part>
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
