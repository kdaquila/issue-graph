// The status bar (#94): a thin bar along the bottom of the graph's pane, not under the Details panel,
// as File Explorer has its "N items" bar; the filters' match count at its left, and at its right end
// the source and its age (#103, from the header row it replaced): "From the local server, as of 22 h
// ago", without the source's name, which the address bar shows (#115), warning when the snapshot is over a day old.
// It sits below the canvas rather than over it, so neither the graph nor its controls
// are ever under it, and the canvas is that much shorter.
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { age } from "./describe.ts";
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
 * bar's live region (`aria-live="off"`): only the count is news.
 */
export function SourceLine({ now }: { now: () => number }) {
    const input = useGraph((s) => s.input);
    const origin = useGraph((s) => s.origin);
    if (input === null) return null;
    const a = age(input.source.asOf, now());
    const from = origin.kind === "server" ? "the local server" : origin.kind === "file" ? origin.name : "pasted text";
    const when = (
        <time dateTime={input.source.asOf} title={input.source.asOf}>
            {a.text}
        </time>
    );
    return (
        <Typography component="span" className="source" aria-live="off">
            <span className="source-text">
                From {from}, as of {when}
            </span>
            {a.stale ? (
                <span className="stale" role="note">
                    ⚠ more than a day old: fetch a fresh snapshot
                </span>
            ) : null}
        </Typography>
    );
}
