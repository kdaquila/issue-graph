// The status bar (#94): a thin bar along the bottom of the graph's pane, not under the Details panel,
// as File Explorer has its "N items" bar; the filters' match count at its left, and at its right end
// how old the graph is (#103, #140): "As of 3 h ago, refreshing…", without the source's name, which
// the address bar shows (#115), and how many issues are read so far (#163), warning when it's over a day old.
// It sits below the canvas rather than over it, so neither the graph nor its controls
// are ever under it, and the canvas is that much shorter.
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { useEffect, useState, type MouseEvent } from "react";
import { age } from "./describe.ts";
import { MatchCount } from "./Filters.tsx";
import { countOf } from "./RefreshLine.tsx";
import { useAnalysis, useFreshness, useReading } from "./snapshot.ts";

export function StatusBar({ now }: { now: () => number }) {
    const ready = useAnalysis() !== null;
    if (!ready) return null;
    return (
        <Box className="status-bar" role="status" aria-label="Status" tabIndex={-1}>
            <MatchCount />
            <Updated />
            <SourceLine now={now} />
        </Box>
    );
}

/** How long "Updated" stays. */
export const UPDATED_MS = 4000;

/** Says for a moment that a fresh graph has taken the old one's place (#163). In the live region: it's news. */
function Updated() {
    const { state } = useFreshness();
    const reading = useReading();
    const swapped = state === "current" && reading?.updated === true ? reading.run : null;
    // The reading whose swap it has been said for, until another.
    const [said, setSaid] = useState<number | null>(null);
    useEffect(() => {
        const timer = setTimeout(() => setSaid(swapped), UPDATED_MS);
        return () => clearTimeout(timer);
    }, [swapped]);
    if (swapped === null || said === swapped) return null;
    return <span className="updated">Updated</span>;
}

/** How often the age is worded again: the words only, nothing is fetched. */
const TICK_MS = 30_000;

/**
 * How old the graph is, at the status bar's right end (#103), and whether a newer one is on its way
 * (#140). Left out of the bar's live region (`aria-live="off"`): only the count is news.
 */
export function SourceLine({ now }: { now: () => number }) {
    const input = useAnalysis()?.model.input ?? null;
    const { state } = useFreshness();
    const progress = useReading()?.progress ?? null;
    // A page left open mustn't go on saying "just now".
    const [, tick] = useState(0);
    useEffect(() => {
        const timer = setInterval(() => tick((n) => n + 1), TICK_MS);
        return () => clearInterval(timer);
    }, []);
    if (input === null) return null;
    const a = age(input.source.asOf, now());
    return (
        <Typography component="span" className="source" aria-live="off">
            <span className="source-text">
                {state === "file" ? "From a file, as of " : "As of "}
                <time dateTime={input.source.asOf} title={input.source.asOf}>
                    {a.text}
                </time>
                {state === "refreshing" ? `, refreshing${progress === null ? "" : `, ${countOf(progress)}`}…` : null}
            </span>
            {/* A refresh under way or just failed says more than the age does. */}
            {a.stale && (state === "file" || state === "current") ? (
                <span className="stale" role="note">
                    ⚠ more than a day old{state === "current" ? ": press Refresh" : ""}
                </span>
            ) : null}
        </Typography>
    );
}

/**
 * Why the graph on screen couldn't be refreshed (#140), with a way to try again. Between the canvas
 * and the status bar: the canvas is shorter by it at the foot, so nothing drawn moves. Trying again
 * takes it away, its button with it, so the focus goes to the status bar below, which says
 * "refreshing…".
 */
export function RefreshFailed({ retry }: { retry: () => void }) {
    const freshness = useFreshness();
    if (freshness.state !== "failed") return null;
    const again = (e: MouseEvent<HTMLElement>) => {
        e.currentTarget.closest(".refresh-failed")?.parentElement?.querySelector<HTMLElement>(".status-bar")?.focus();
        retry();
    };
    return (
        <Alert severity="warning" className="refresh-failed" action={<Button onClick={again}>Try again</Button>}>
            Not refreshed: this is the graph as it was. {freshness.reason}
        </Alert>
    );
}
