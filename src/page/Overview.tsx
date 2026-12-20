// The panel's overview, with nothing selected (#32): Status counts (one row per status the items
// have, in the statuses' order), then the longest chain, cycles and checks, every item a chip that
// jumps. Each section folds away from its header, a button (Enter or Space toggles it,
// `aria-expanded` says which); what's folded is the panel slice's (panel-slice.ts), kept for every
// source. The fold is MUI's Collapse under a ButtonBase header.
import ButtonBase from "@mui/material/ButtonBase";
import Collapse from "@mui/material/Collapse";
import Typography from "@mui/material/Typography";
import type { ReactNode } from "react";
import type { Analysis } from "../core/analyse.ts";
import { categoryClass, ItemChip } from "./chips.tsx";
import type { OverviewSection } from "./panel-slice.ts";
import { coloringOf, useGraph } from "./store.ts";

/** A section that folds away: its header toggles it, and says how many it holds. */
function Fold({
    id,
    title,
    count,
    children,
}: {
    id: OverviewSection;
    title: string;
    count: number;
    children: ReactNode;
}) {
    const open = useGraph((s) => !s.foldedSections.has(id));
    const toggle = useGraph((s) => s.toggleSection);
    const body = `psec-${id}`;
    return (
        <section className="psec fold" data-section={id}>
            <Typography variant="subtitle2" component="h3" className="psec-h">
                <ButtonBase className="fold-h" aria-expanded={open} aria-controls={body} onClick={() => toggle(id)}>
                    <span className="fold-mark" aria-hidden="true">
                        {open ? "▾" : "▸"}
                    </span>
                    {title}
                    <span className="n"> ({count})</span>
                </ButtonBase>
            </Typography>
            <div id={body}>
                <Collapse in={open} unmountOnExit>
                    {children}
                </Collapse>
            </div>
        </section>
    );
}

function None() {
    return <Typography className="none">None</Typography>;
}

export function Overview({ analysis }: { analysis: Analysis }) {
    const counts = new Map<string, number>();
    for (const item of analysis.model.items.values()) counts.set(item.status, (counts.get(item.status) ?? 0) + 1);
    // Statuses no item has are left out: the rows say what the data holds.
    const statuses = analysis.model.input.meta.statuses.filter((s) => counts.has(s.id));
    // Coloured by status (#39), each swatch is Color by's colour, so the counts read as a legend too.
    const coloring = useGraph(coloringOf);
    const byStatus = coloring?.facet.id === "status" ? new Map(coloring.legend.map((sw) => [sw.id, sw.color])) : null;
    return (
        <div className="overview">
            <Fold id="status" title="Status counts" count={analysis.model.items.size}>
                <ul className="status-counts">
                    {statuses.map((s) => (
                        <li key={s.id} data-status={s.id}>
                            <span
                                className={`swatch ${categoryClass(s.category)}`}
                                style={byStatus === null ? undefined : { background: byStatus.get(s.id) }}
                                aria-hidden="true"
                            />
                            <span className="sname">{s.name}</span>
                            <span className="n">{counts.get(s.id)}</span>
                        </li>
                    ))}
                </ul>
            </Fold>
            <Fold id="critical" title="Longest chain" count={analysis.critical.length}>
                {analysis.critical.path.length === 0 ? (
                    <None />
                ) : (
                    <ul className="chips">
                        {analysis.critical.path.map((id) => (
                            <li key={id}>
                                <ItemChip id={id} withTitle />
                            </li>
                        ))}
                    </ul>
                )}
            </Fold>
            <Fold id="cycles" title="Cycles" count={analysis.cycles.length}>
                {analysis.cycles.length === 0 ? (
                    <None />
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
            </Fold>
            <Fold id="checks" title="Checks" count={analysis.checks.length}>
                {analysis.checks.length === 0 ? (
                    <None />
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
            </Fold>
        </div>
    );
}
