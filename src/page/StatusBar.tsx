// The status bar (#94): a thin bar along the bottom of the graph's pane, not under the Details panel,
// as File Explorer has its "N items" bar; the filters' match count at its left, and at its right end
// the source and its age (#103, from the header row it replaced): "<name>, from the local server, as
// of 22 h ago", warning when the snapshot is over a day old, or a session plan's title, links and
// last update. It sits below the canvas rather than over it, so neither the graph nor its controls
// are ever under it, and the canvas is that much shorter.
import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import { useEffect, useState } from "react";
import { planInfo } from "../plan/plan.ts";
import { age, PLAN_STALE_MS } from "./describe.ts";
import { MatchCount } from "./Filters.tsx";
import { useGraph } from "./store.ts";

export function StatusBar({ now }: { now: () => number }) {
    const ready = useGraph((s) => s.analysis !== null);
    if (!ready) return null;
    return (
        <Box className="status-bar" role="status" aria-label="Status">
            <MatchCount />
            <SourceLine now={now} />
        </Box>
    );
}

/**
 * Where the graph came from and how old it is, at the status bar's right end (#103). Left out of the
 * bar's live region (`aria-live="off"`): a plan's age ticks every 30 s, and only the count is news.
 */
export function SourceLine({ now }: { now: () => number }) {
    const input = useGraph((s) => s.input);
    const origin = useGraph((s) => s.origin);
    const plan = input === null ? null : planInfo(input);
    // A plan's age is shown live, so it ticks while nothing changes.
    const [, tick] = useState(0);
    useEffect(() => {
        if (plan === null) return;
        const timer = setInterval(() => tick((n) => n + 1), 30_000);
        return () => clearInterval(timer);
    }, [plan]);
    if (input === null) return null;
    const a = age(input.source.asOf, now(), plan === null ? undefined : PLAN_STALE_MS);
    const from =
        origin.kind === "server" || origin.kind === "plan"
            ? "the local server"
            : origin.kind === "file"
              ? origin.name
              : "pasted text";
    const when = (
        <time dateTime={input.source.asOf} title={input.source.asOf}>
            {a.text}
        </time>
    );
    return plan !== null ? (
        <Typography component="span" className="source plan-head" aria-live="off">
            <span className="source-text">
                Plan: <strong>{plan.title}</strong>
                {plan.links.map((l) => (
                    <Link
                        key={l.rel}
                        className="plan-link"
                        href={l.url}
                        target="_blank"
                        rel="noreferrer"
                        title={l.rel === "pr" ? "The pull request" : "The issue it serves"}
                    >
                        {l.label}
                    </Link>
                ))}{" "}
                · updated {when}
            </span>
            {a.stale ? (
                <span className="stale" role="note">
                    ⚠ no change for over {Math.round(PLAN_STALE_MS / 60000)} min: is the session still working?
                </span>
            ) : null}
        </Typography>
    ) : (
        <Typography component="span" className="source" aria-live="off">
            <span className="source-text">
                <strong>{input.source.name ?? input.source.kind ?? "Input"}</strong>, from {from}, as of {when}
            </span>
            {a.stale ? (
                <span className="stale" role="note">
                    ⚠ more than a day old: fetch a fresh snapshot
                </span>
            ) : null}
        </Typography>
    );
}
