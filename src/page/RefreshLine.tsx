// A refresh's progress, on the bar's bottom edge (#163): a line that waits at its start until the
// server knows how many issues there are, then fills as they're read, never going back, and once the
// fresh graph is in, completes and fades. It lies over the bar's rule, so nothing moves as it comes
// and goes.
import LinearProgress from "@mui/material/LinearProgress";
import { useEffect, useState } from "react";
import type { Progress } from "../server/source.ts";
import { useFreshness, useReading } from "./snapshot.ts";

/** A refresh over sooner than this shows no line: it would only flash. */
export const SHOW_AFTER_MS = 300;
/** How long it takes to complete and fade, as style.css has it. */
export const FADE_MS = 700;

/** "150 of 365 issues". */
export const countOf = ({ read, total }: Progress) => `${read} of ${total} issue${total === 1 ? "" : "s"}`;

/** The least of a bar that's drawn, in percent: it's there before the first count, and only ever grows. */
const START = 4;

/** What a `LinearProgress` takes to show how far a reading has got, or that it isn't known yet. */
export const barOf = (progress: Progress | null) => {
    const read = progress === null ? undefined : (100 * progress.read) / progress.total;
    return {
        variant: "determinate",
        value: Math.max(START, read ?? 0),
        // What's known, not the start that's drawn for it.
        "aria-valuenow": read === undefined ? undefined : Math.round(read),
        "aria-valuetext": progress === null ? undefined : countOf(progress),
        "data-waiting": read === undefined ? "" : undefined,
    } as const;
};

export function RefreshLine() {
    const { state } = useFreshness();
    const reading = useReading();
    const progress = reading?.progress ?? null;
    const [shown, setShown] = useState(false);
    useEffect(() => {
        // A failure takes it away at once: the alert says the rest.
        const wait = state === "refreshing" ? SHOW_AFTER_MS : state === "current" ? FADE_MS : 0;
        const timer = setTimeout(() => setShown(state === "refreshing"), wait);
        return () => clearTimeout(timer);
    }, [state]);
    if (!shown || (state !== "refreshing" && state !== "current")) return null;
    return (
        // Each reading its own line: one asked for as the last fades starts again, not back from full.
        <div className="refresh-line" key={reading?.run}>
            {state === "refreshing" ? (
                <LinearProgress aria-label="Refreshing" {...barOf(progress)} />
            ) : (
                <LinearProgress className="done" aria-hidden variant="determinate" value={100} />
            )}
        </div>
    );
}
