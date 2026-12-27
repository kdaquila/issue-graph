// Loading what the page's address names (#140). A repository's saved snapshot shows at once and a
// fresh one takes its place when the server has it; `/` is the home page, or a developer's one file.
// Once per page load, a page the browser's Back brings back whole counted as one, and on Try again:
// no timer, and nothing on coming back to the tab.
import { useCallback, useEffect, useRef } from "react";
import { projectAt } from "../server/project.ts";
import { loadInput, loadSaved, reasonOf, refresh } from "./load.ts";
import { useGraph } from "./store.ts";

/** Runs `again` when the browser shows this page again as it was left (its back/forward cache): no effect runs then. */
export function useRestored(again: () => void): void {
    useEffect(() => {
        const onShow = (e: PageTransitionEvent) => {
            if (e.persisted) again();
        };
        addEventListener("pageshow", onShow);
        return () => removeEventListener("pageshow", onShow);
    }, [again]);
}

/** Loads the address into the store; returns what Try again runs. */
export function useLoad(fetcher: typeof fetch, path: string): () => void {
    const setLoaded = useGraph((s) => s.setLoaded);
    const setFreshness = useGraph((s) => s.setFreshness);
    const setProgress = useGraph((s) => s.setProgress);
    const refreshed = useGraph((s) => s.refreshed);
    // The latest run: an earlier one's answers are dropped.
    const run = useRef(0);
    /** The `asOf` of the repository's snapshot on screen, or null without one. */
    const shown = useRef<string | null>(null);

    const stop = useCallback(() => {
        run.current++;
    }, []);
    const load = useCallback(async () => {
        const mine = ++run.current;
        const live = () => run.current === mine;
        const project = projectAt(path);
        if (project === null) {
            if (path !== "/") {
                setLoaded({ state: "home", lost: true });
                return;
            }
            const got = await loadInput(fetcher).catch((e: unknown) => ({
                state: "refused" as const,
                problems: [{ path: "$", message: `Couldn't load: ${reasonOf(e)}` }],
            }));
            if (live()) setLoaded(got);
            return;
        }
        try {
            // Try again under a graph keeps it, and its view: only the refresh runs again.
            if (shown.current !== null) setFreshness({ state: "refreshing" });
            else {
                const saved = await loadSaved(fetcher, project);
                if (!live()) return;
                if (saved === null) setLoaded({ state: "reading" });
                else setLoaded({ state: "ready", input: saved }, { state: "refreshing" });
                shown.current = saved?.source.asOf ?? null;
            }
            const fresh = await refresh(fetcher, project, (at) => {
                if (live()) setProgress(at);
            });
            if (!live()) return;
            // The same snapshot again, under 30 seconds old: what's on screen is it.
            if (fresh.source.asOf === shown.current) setFreshness({ state: "current" });
            else refreshed(fresh);
            shown.current = fresh.source.asOf;
        } catch (e) {
            if (!live()) return;
            const reason = reasonOf(e);
            if (shown.current === null) setLoaded({ state: "failed", reason });
            else setFreshness({ state: "failed", reason });
        }
    }, [fetcher, path, setLoaded, setFreshness, setProgress, refreshed]);

    useEffect(() => {
        shown.current = null;
        void load();
        // Leaving cuts off a request under way: its failure is no news to a page that may be restored.
        addEventListener("pagehide", stop);
        return () => {
            removeEventListener("pagehide", stop);
            stop();
        };
    }, [load, stop]);
    useRestored(load);

    return useCallback(() => void load(), [load]);
}
